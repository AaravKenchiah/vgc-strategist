"""Research-only pre-turn matchup feature ablation on chronological M-D holdouts.

This does not change deployed probability artifacts, feature/label lake schemas,
or the live mechanics adapter. Features are approximate static proxies, not
damage calculations, causal effects or counterfactual decisions.
"""
import argparse
from collections import Counter
from dataclasses import replace
from datetime import date, datetime
import hashlib
import json
import math
from pathlib import Path
import subprocess

from src.bo1_model import fit_model, paired_samples
from src.collect_replays import load_checkpoint, TITLES
from src.compare_models import (
    FEATURE_NAMES, MODEL_CONFIG, paired_brier_interval, predict, samples, summarize, vector,
)
from src.replay_parser import ROOT, parse_dataset
from src.turn_lake import KEYS, VERSION, check_tables, python_derived, source_rows

# Fixed before evaluating: all highly interpretable, signed directional contrasts.
# Preview pressure refers to the entire public six, not a guess at the selected four.
MATCHUP_FEATURE_NAMES = (
    "active_stab_log_pressure_difference",
    "active_stab_super_effective_fraction_difference",
    "active_hp_weighted_stab_pressure_difference",
    "active_speed_nonoverlap_advantage",
    "active_speed_midpoint_advantage",
    "active_base_atk_difference",
    "active_base_def_difference",
    "active_base_spa_difference",
    "active_base_spd_difference",
    "preview_stab_log_pressure_difference",
    "active_dex_coverage_difference",  # opponent unknown count minus own unknown count
)
RESEARCH_FEATURE_NAMES = (*FEATURE_NAMES, *MATCHUP_FEATURE_NAMES)
COLLECTIONS = ("own_active", "opponent_active", "own_preview", "opponent_preview")


def load_catalog(rows):
    """Resolve static metadata once locally; no network, no imported set assumptions."""
    names = sorted({m["species"] for r in rows for key in COLLECTIONS for m in r[key]})
    process = subprocess.run(
        ["node", str(ROOT / "mechanics/matchup_catalog.cjs")],
        input=json.dumps(names), text=True, capture_output=True, check=True,
        timeout=30, cwd=ROOT,
    )
    catalog = json.loads(process.stdout)
    if catalog.get("schema") != 1 or catalog.get("generation") != 0:
        raise ValueError("unexpected Champions catalog schema")
    if not set(catalog["species"]) <= set(names):
        raise ValueError("unexpected species catalog")
    return catalog


def mean(values):
    return math.fsum(values) / len(values) if values else 0.0


def stab_multiplier(attacker, defender, catalog):
    """Best innate STAB types, not proof of move possession, BP or damage."""
    return max(math.prod(catalog["effectiveness"][a][d] for d in defender["types"])
               for a in attacker["types"])


def pressure(multiplier):
    # Finite monotone encoding, with immune treated as -3 (not log(0)).
    return math.log2(multiplier) if multiplier > 0 else -3.0


def speed_range(mon, dex, row, prefix):
    stage = mon["boosts"].get("spe")
    if stage is None or not isinstance(stage, int) or not -6 <= stage <= 6:
        return None
    numerator, denominator = (2 + stage, 2) if stage >= 0 else (2, 2 - stage)
    result = []
    for key in ("speed_min", "speed_max"):
        speed = dex[key] * numerator // denominator
        if "Tailwind" in row[prefix + "_side_effects"]:
            speed *= 2
        if mon["status"] == "par":
            speed //= 2
        result.append(max(1, speed))
    return tuple(result)


def matchup_vector(row, catalog):
    """Only public begin-of-turn fields; ignore selected actions, IDs, and labels."""
    lookup = catalog["species"]
    own_active = [m for m in row["own_active"] if not m["fainted"]]
    opp_active = [m for m in row["opponent_active"] if not m["fainted"]]
    own = [(m, lookup[m["species"]]) for m in own_active if m["species"] in lookup]
    opp = [(m, lookup[m["species"]]) for m in opp_active if m["species"] in lookup]
    log_pressure, super_effective, weighted_pressure = [], [], []
    range_advantage, midpoint_advantage = [], []
    trick_sign = -1 if "Trick Room" in row["field_effects"] else 1
    for a, ad in own:
        for b, bd in opp:
            ab, ba = stab_multiplier(ad, bd, catalog), stab_multiplier(bd, ad, catalog)
            log_pressure.append(pressure(ab) - pressure(ba))
            super_effective.append(int(ab > 1) - int(ba > 1))
            if a["hp_fraction"] is not None and b["hp_fraction"] is not None:
                weighted_pressure.append(a["hp_fraction"] * pressure(ab) - b["hp_fraction"] * pressure(ba))
            sa, sb = speed_range(a, ad, row, "own"), speed_range(b, bd, row, "opponent")
            if sa is not None and sb is not None:
                disjoint = int(sa[0] > sb[1]) - int(sb[0] > sa[1])
                range_advantage.append(trick_sign * disjoint)
                midpoint_advantage.append(trick_sign * (sum(sa)-sum(sb))/200)
    preview = []
    for a in row["own_preview"]:
        for b in row["opponent_preview"]:
            ad, bd = lookup.get(a["species"]), lookup.get(b["species"])
            if ad is not None and bd is not None:
                preview.append(pressure(stab_multiplier(ad, bd, catalog))
                               - pressure(stab_multiplier(bd, ad, catalog)))
    values = (
        mean(log_pressure), mean(super_effective), mean(weighted_pressure),
        mean(range_advantage), mean(midpoint_advantage),
        *((mean([d["base_stats"][s] for _, d in own])-mean([d["base_stats"][s] for _, d in opp]))/100
          if own and opp else 0.0 for s in ("atk", "def", "spa", "spd")),
        mean(preview), float(len(own)-len(opp)) - (len(own_active)-len(opp_active)),
    )
    if len(values) != len(MATCHUP_FEATURE_NAMES) or not all(math.isfinite(v) for v in values):
        raise ValueError("invalid matchup feature vector")
    return values


def augment_samples(partitions, features, catalog):
    """Preserve the exact validated baseline split, labels, weighting and ordering."""
    lookup = {tuple(r[k] for k in KEYS): r for r in features}
    if len(lookup) != len(features):
        raise ValueError("duplicate feature keys")
    out = {}
    for split, rows in partitions.items():
        out[split] = []
        for row in rows:
            a, b = (lookup[row.battle, side, row.turn] for side in ("p1", "p2"))
            if a["split"] != split or b["split"] != split:
                raise ValueError("partition changed in augmentation")
            own, other = (matchup_vector(r, catalog) for r in (a, b))
            if any(abs(x+y)>1e-12 for x,y in zip(own,other,strict=True)):
                raise ValueError("asymmetric matchup feature")
            out[split].append(replace(row,own=row.own+own,other=row.other+other))
    return out


def coverage(features, partitions, catalog):
    """Aggregate known-dex rates over active slots/pairs; exclude unmodeled rows."""
    lookup = {tuple(r[k] for k in KEYS): r for r in features}
    known = catalog["species"]
    report = {}
    for split, rows in partitions.items():
        counts = Counter()
        for row in rows:
            r = lookup[row.battle, "p1", row.turn]
            a,b = ([m for m in r[p+"_active"] if not m["fainted"]] for p in ("own","opponent"))
            ka,kb = ([m for m in side if m["species"] in known] for side in (a,b))
            counts.update(active_slots=len(a)+len(b), known_active_slots=len(ka)+len(kb),
                          active_pairs=len(a)*len(b), known_active_pairs=len(ka)*len(kb))
        report[split] = dict(counts)
    return report


def benchmark(partitions, features, catalog):
    augmented = augment_samples(partitions, features, catalog)
    baseline = fit_model(partitions["train"])
    candidate = fit_model(augmented["train"])
    holdout = partitions["holdout"]
    p = predict("extended_logistic", baseline, holdout)
    q = predict("extended_logistic", candidate, augmented["holdout"])
    return {
        "partitions":{k:{"turns":len(v), "games":len({r.battle for r in v}),
                         "groups":len({r.series for r in v})} for k,v in partitions.items()},
        "coverage":coverage(features, partitions, catalog),
        "metrics":{"baseline":summarize(holdout,p), "matchup_candidate":summarize(holdout,q)},
        "brier_difference_vs_baseline":paired_brier_interval(holdout,p,q),
    }


def file_digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_bo3(path):
    import pyarrow.dataset as ds
    manifest = path/"manifest.json"
    meta = json.loads(manifest.read_text())
    if meta["schema_version"] != VERSION:
        raise ValueError("incompatible turn lake")
    files = [manifest, *sorted(path.rglob("*.parquet"))]
    before = [file_digest(p) for p in files]
    features,labels = [ds.dataset(path/name,format="parquet",partitioning="hive",
                                  exclude_invalid_files=True).to_table().to_pylist() for name in ("features","labels")]
    if before != [file_digest(p) for p in files]:
        raise ValueError("lake changed during read")
    if len(features)!=meta["turn_side_rows"] or len(labels)!=meta["label_rows"] or check_tables(features,labels)!=meta["split_rows"]:
        raise ValueError("lake manifest does not reconcile")
    cutoff = datetime.fromisoformat(meta["cutoff_utc"]).date()
    check_time_boundary(features, cutoff)
    return features, samples(features,labels), cutoff, hashlib.sha256("".join(before).encode()).hexdigest()


def check_time_boundary(features, cutoff):
    for r in features:
        day = date.fromisoformat(r["upload_day"])
        if (r["split"]=="train" and day>=cutoff) or (r["split"]=="holdout" and day<cutoff):
            raise ValueError("nonchronological partition")


def load_bo1(paths, cutoff):
    raw = {}
    digests = []
    for path in paths:
        manifest = path.with_name(path.stem+"_manifest.json")
        before = [file_digest(p) for p in (path,manifest)]
        records,_ = load_checkpoint(path, manifest)
        if before != [file_digest(p) for p in (path,manifest)]:
            raise ValueError("checkpoint changed during read")
        digests.extend(before)
        for key, value in records.items():
            if key in raw and raw[key]!=value:
                raise ValueError("conflicting replay records")
            raw[key] = value
    games,quality = parse_dataset(raw, "private BO1 checkpoint")
    games = [g for g in games if g.format==TITLES["bo1"] and not g.series_id and g.result=="win"]
    rows, outcomes, review_quality = source_rows(raw,games)
    features, baseline_features, labels = [], [], []
    for row,y in zip(rows,outcomes,strict=True):
        key = {k:row[k] for k in (*KEYS,"upload_day")}
        if any(y[k]!=v for k,v in key.items()):
            raise ValueError("feature/label alignment failed")
        key["split"] = "train" if date.fromisoformat(row["upload_day"])<cutoff else "holdout"
        full = {**row, **python_derived(row), "split":key["split"]}
        features.append(full)
        baseline_features.append({**key,"values":list(vector(full))})
        labels.append({**key,"outcome":y["outcome"]})
    check_time_boundary(features,cutoff)
    data = paired_samples(baseline_features,labels,cutoff)
    return features, data, cutoff, hashlib.sha256("".join(digests).encode()).hexdigest()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--bo3-lake", type=Path)
    p.add_argument("--bo1-source", type=Path, action="append")
    p.add_argument("--bo1-cutoff", type=date.fromisoformat)
    p.add_argument("--output", type=Path, required=True)
    a = p.parse_args()
    if not (a.bo3_lake or a.bo1_source) or (a.bo1_source and not a.bo1_cutoff):
        p.error("supply a BO3 lake or BO1 sources with an explicit cutoff (or both)")
    output = a.output.resolve()
    if output.exists() or not output.is_relative_to(ROOT/"data/processed") or output.suffix!=".json":
        p.error("fresh aggregate output JSON under data/processed required")
    domains = {}
    if a.bo3_lake:
        domains["bo3"] = load_bo3(a.bo3_lake)
    if a.bo1_source:
        domains["bo1"] = load_bo1(a.bo1_source,a.bo1_cutoff)
    catalog = load_catalog([r for rows,_,_,_ in domains.values() for r in rows])
    import numpy
    import sklearn
    report = {
        "contract":"matchup-research-v1", "deployed":False,
        "fixed_config":MODEL_CONFIG["extended_logistic"],
        "versions":{"numpy":numpy.__version__,"sklearn":sklearn.__version__},
        "catalog_sha256":hashlib.sha256(json.dumps(catalog,sort_keys=True).encode()).hexdigest(),
        "weighting":"One physical turn, equal total group weight (series for BO3, games for BO1); mirrored training orientations; train-only scaling.",
        "features":list(RESEARCH_FEATURE_NAMES),
        "limitations":"Static type/STAB and conditional speed proxies, not damage calculations or legal moves. "
        "No hidden stats, ability/item effects, reserve selection or current-turn outcomes are inferred. "
        "Previously explored chronological holdouts; no independent final test or causal move grading.",
        "domains":{},
    }
    for domain,(features,partitions,cutoff,digest) in domains.items():
        report["domains"][domain] = {"cutoff":cutoff.isoformat(),"input_sha256":digest,
                                     **benchmark(partitions,features,catalog)}
    output.parent.mkdir(parents=True,exist_ok=True)
    # Exclusive create: no overwriting prior research or writing a serving model.
    with output.open("x",encoding="utf-8") as f:
        json.dump(report,f,indent=2)
        f.write("\n")
    print(json.dumps({domain:{"partitions":r["partitions"],"coverage":r["coverage"],
          "metrics":{name:{k:round(v,5) for k,v in m.items() if isinstance(v,(int,float))}
                     for name,m in r["metrics"].items()},
          "difference":r["brier_difference_vs_baseline"]}
          for domain,r in report["domains"].items()},indent=2))


if __name__=="__main__":
    main()
