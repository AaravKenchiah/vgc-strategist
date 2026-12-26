"""Prospective, local-only matchup audit. Never writes a serving artifact."""
import argparse
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import re
import zipfile

from src.bo1_model import fit_model
from src.collect_replays import TITLES
from src.compare_models import FEATURE_NAMES, MODEL_CONFIG, Sample, metrics, paired_brier_interval, vector
from src.matchup_model import RESEARCH_FEATURE_NAMES, augment_samples, load_catalog, coverage
from src.replay_parser import ROOT, ParseError, parse_replay
from src.turn_lake import KEYS, python_derived, source_rows

# Immutable protocol dates: choose the future window before seeing its outcomes.
START = date(2026, 12, 27)
END = date(2027, 1, 11)  # exclusive UTC day; do not inspect losses during collection
MIN_GROUPS = 25
PROTOCOL = "matchup-prospective-md-v1"
HISTORICAL = (
    "data/raw/reg_md.json", "data/raw/reg_md_bo1_older.json", "data/raw/reg_md_bo1.json",
    "data/processed/expansions/winter-break/checkpoint.zip",
)
SEAL_PATH = ROOT / "data/processed/fresh-md-v1-seal.json"
REPORT_PATH = ROOT / "data/processed/fresh-md-v1-report.json"
# Pin every module affecting the model features and static catalog.
CODE = (
    "src/fresh_holdout.py", "src/matchup_model.py", "src/bo1_model.py", "src/compare_models.py",
    "src/turn_lake.py", "src/replay_parser.py", "src/replay_review.py", "src/review_model.py",
    "mechanics/champions.cjs", "mechanics/matchup_catalog.cjs", "mechanics/package-lock.json",
)
SERIES_HINT = re.compile(r'game-bestof3-[a-z0-9-]+')


def hash_bytes(data):
    return hashlib.sha256(data).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False,
                      separators=(",", ":")).encode()


def read_json(data):
    def unique(pairs):
        obj = {}
        for k, v in pairs:
            if k in obj:
                raise ValueError("duplicate JSON keys")
            obj[k] = v
        return obj
    return json.loads(data, object_pairs_hook=unique)


def validate_checkpoint(raw, manifest):
    if not isinstance(raw, dict) or not isinstance(manifest, dict) or set(raw) != set(manifest):
        raise ValueError("checkpoint/manifest key mismatch")
    for battle_id, record in raw.items():
        if not isinstance(battle_id,str) or not battle_id or not isinstance(record,list) or len(record)!=2:
            raise ValueError("malformed checkpoint record")
        t, log = record
        entry = manifest[battle_id]
        if (type(t) not in (int,float) or not math.isfinite(t) or not isinstance(log,str)
                or not isinstance(entry,dict) or entry.get("uploadtime") != t
                or entry.get("sha256") != hash_bytes(log.encode())):
            raise ValueError("checkpoint/manifest digest or timestamp mismatch")
        stamp(record)  # verify timestamp before using cutoff


def load_source(path):
    path = Path(path)
    if path.suffix == ".zip":
        payload = path.read_bytes()
        from io import BytesIO
        with zipfile.ZipFile(BytesIO(payload)) as z:
            if len(z.namelist()) != 2 or set(z.namelist()) != {"reg_md.json", "reg_md_manifest.json"}:
                raise ValueError("unexpected checkpoint archive entries")
            raw,manifest = (read_json(z.read(n)) for n in ("reg_md.json","reg_md_manifest.json"))
        digests = [hash_bytes(payload)]
    else:
        payload = path.read_bytes()
        sidecar = path.with_name(path.stem+"_manifest.json").read_bytes()
        raw,manifest = read_json(payload),read_json(sidecar)
        digests = [hash_bytes(payload),hash_bytes(sidecar)]
    validate_checkpoint(raw,manifest)
    return raw,digests


def load_sources(paths):
    raw, digests = {}, []
    for path in paths:
        records, source_digests = load_source(path)
        digests.append(source_digests)
        for key,value in records.items():
            if key in raw and raw[key] != value:
                raise ValueError("conflicting replay ID across checkpoints")
            raw[key] = value
    return raw,digests


def stamp(record):
    return datetime.fromtimestamp(record[0],timezone.utc).date()


def fingerprint(log):
    # Normalized lines, ignore timestamp and chat-only events; still conservative,
    # not a guarantee against all edited logs or renamed participants.
    drop = {"t:", "c", "c:", "chat", "j", "J", "l", "L", "n", "N"}
    lines = [line.rstrip() for line in log.splitlines() if line.strip() and not line.startswith("|uhtml|bestof|") and
             not (line.startswith("|") and line.split("|",2)[1] in drop)]
    return hash_bytes("\n".join(lines).encode())


def series_hints(log):
    # Include malformed/conflicting BO3 markers rather than allowing their valid
    # siblings into a different partition. Only extract from bestof protocol data.
    return {h for line in log.splitlines() if line.startswith("|uhtml|bestof|")
            for h in SERIES_HINT.findall(line)}


def seen_index(raw):
    return {"battle_ids": sorted(raw),
            "fingerprints": sorted({fingerprint(record[1]) for record in raw.values()}),
            "series_ids": sorted({h for r in raw.values() for h in series_hints(r[1])})}


def fresh_games(raw, seen, start=START, end=END):
    """Audit before feature construction; any known/out-of-window sibling excludes group."""
    ids, logs, series = (set(seen[k]) for k in ("battle_ids","fingerprints","series_ids"))
    excluded_series = set(series)
    reasons = {}
    groups = defaultdict(list)
    duplicate_logs = defaultdict(list)
    candidates = []
    for battle, record in sorted(raw.items()):
        day, log = stamp(record), record[1]
        digest, hints = fingerprint(log), series_hints(log)
        duplicate_logs[digest].append(battle)
        reason = None
        if battle in ids or digest in logs or hints & series:
            reason = "historical_overlap"
        elif day < start or day >= end:
            reason = "outside_frozen_window"
        try:
            game = parse_replay(battle,record,"private prospective checkpoint")
            domain = next((d for d,title in TITLES.items() if title == game.format),None)
            if (domain is None or game.result != "win" or
                  bool(game.series_id) != (domain == "bo3") or
                  (domain == "bo3" and hints != {game.series_id}) or
                  (domain == "bo1" and hints)):
                raise ParseError("not accepted completed M-D domain")
            if game.series_id:
                groups[(game.series_id,game.series_game_no)].append(battle)
            candidates.append((battle,domain,game,hints))
        except ParseError:
            reason = reason or "parser_or_domain_rejected"
        if reason:
            reasons[battle] = reason
            excluded_series.update(hints)
    # Do not pick one of ambiguous records; quarantine the complete affected series.
    for battles in [*duplicate_logs.values(),*groups.values()]:
        if len(battles)>1:
            for battle in battles:
                reasons.setdefault(battle,"duplicate_or_ambiguous")
                excluded_series.update(series_hints(raw[battle][1]))
    eligible = {"bo1":[],"bo3":[]}
    for battle,domain,game,hints in candidates:
        if hints & excluded_series:
            reasons.setdefault(battle,"excluded_series_sibling")
        if battle not in reasons:
            eligible[domain].append(game)
    return eligible,dict(Counter(reasons.values()))


def paired_rows(raw, games, domain, split):
    rows, labels, quality = source_rows(raw,games)
    features = [{**r, **python_derived(r), "split": split} for r in rows]
    f = {tuple(r[k] for k in KEYS):r for r in features}
    l = {tuple(r[k] for k in KEYS):r for r in labels}
    if len(f)!=len(features) or len(l)!=len(labels) or set(f)!=set(l):
        raise ValueError("duplicate or unmatched physical turn")
    paired = []
    outcomes = {}
    for (battle,side,turn),r in sorted(f.items()):
        other = (battle, "p2" if side=="p1" else "p1",turn)
        if other not in f or any(r[k]!=f[other][k] for k in ("series_id","regulation","ladder","upload_day")):
            raise ValueError("unpaired or inconsistent perspective")
        y,o = l[battle,side,turn]["outcome"],l[other]["outcome"]
        if (y,o) not in (("win","loss"),("loss","win")) or r["ladder"] != domain:
            raise ValueError("incorrect domain or outcomes")
        if side!="p1":
            continue
        key = (r["series_id"],r["upload_day"],y)
        if outcomes.setdefault(battle,key)!=key:
            raise ValueError("game metadata changed")
        va,vb = vector(r),vector(f[other])
        for name,a,b in zip(FEATURE_NAMES,va,vb,strict=True):
            if abs(a-b if name.startswith(("weather:","field:")) else a+b)>1e-12:
                raise ValueError("inconsistent mirrored feature")
        paired.append(Sample(r["series_id"] if domain=="bo3" else battle,battle,turn,va,vb,int(y=="win")))
    return features,paired,quality


def counts(rows):
    return {"turns":len(rows),"games":len({r.battle for r in rows}),"groups":len({r.series for r in rows})}


def parameters(model):
    scaler,estimator = model
    return {"mean":scaler.mean_.tolist(),"scale":scaler.scale_.tolist(),
            "coefficients":estimator.coef_[0].tolist()}


def probability(model, row):
    def logistic(v):
        z = math.fsum((x-m)*c/s for x,m,s,c in zip(v,model["mean"],model["scale"],model["coefficients"],strict=True))
        return 1/(1+math.exp(-z)) if z>=0 else math.exp(z)/(1+math.exp(z))
    return 0.5+(logistic(row.own)-logistic(row.other))/2


def code_digests():
    return {name:hash_bytes((ROOT/name).read_bytes()) for name in CODE}


def seal(history, digests, exclusion_only=None, *, now=None):
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None or now.astimezone(timezone.utc).date() >= START:
        raise ValueError("Historical freeze must occur before the test window opens")
    exclusion_only = exclusion_only or {}
    if any(stamp(r)>=START for r in exclusion_only.values()):
        raise ValueError("exclusion history contains future records")
    if not history or any(stamp(r)>=START for r in history.values()):
        raise ValueError("historical freeze requires exclusively pre-window records")
    # Prior records are training material, including all previously explored holdouts.
    games, excluded = fresh_games(history,seen_index({}),date.min,START)
    models = {}
    for domain,g in games.items():
        features,rows,quality = paired_rows(history,g,domain,"train")
        if counts(rows)["groups"] < MIN_GROUPS:
            raise ValueError(f"insufficient historical groups for {domain}")
        catalog = load_catalog(features)
        candidate = augment_samples({"train":rows},features,catalog)["train"]
        models[domain] = {"baseline":parameters(fit_model(rows)),
                          "candidate":parameters(fit_model(candidate)),
                          "training":counts(rows),"review_quality":quality}
    result = {"protocol":PROTOCOL,"start_utc":START.isoformat(),"end_exclusive_utc":END.isoformat(),
              "min_groups_per_domain":MIN_GROUPS,"history_input_sha256":digests,
              "frozen_at_utc":now.astimezone(timezone.utc).isoformat(),
              "code_sha256":code_digests(),"features":list(RESEARCH_FEATURE_NAMES),
              "configuration":MODEL_CONFIG["extended_logistic"],"historical_exclusions":excluded,
              "historical_seen":{k:sorted(set(v)|set(seen_index(exclusion_only)[k]))
                                 for k,v in seen_index(history).items()},"models":models}
    return {"payload":result,"sha256":hash_bytes(canonical(result))}


def validate_seal(document):
    p = document["payload"]
    if (document["sha256"]!=hash_bytes(canonical(p)) or p["protocol"]!=PROTOCOL
            or p["start_utc"]!=START.isoformat() or p["end_exclusive_utc"]!=END.isoformat()
            or p["min_groups_per_domain"]!=MIN_GROUPS or p["code_sha256"]!=code_digests()
            or datetime.fromisoformat(p["frozen_at_utc"]).astimezone(timezone.utc).date() >= START
            or p["features"]!=list(RESEARCH_FEATURE_NAMES)
            or p["configuration"]!=MODEL_CONFIG["extended_logistic"]):
        raise ValueError("sealed protocol changed or mismatched")
    return p


def phase_metrics(rows,predictions):
    result = {"all_turns":{"counts":counts(rows),**metrics(rows,predictions)}}
    for label, accepts in (("opening_turns_1_3",lambda t:t<=3),
                           ("middle_turns_4_6",lambda t:4<=t<=6),
                           ("late_turns_7_plus",lambda t:t>=7)):
        subset = [(r,p) for r,p in zip(rows,predictions,strict=True) if accepts(r.turn)]
        if subset:
            r,p = zip(*subset)
            result[label] = {"counts":counts(r),**metrics(r,p)}
        else:
            result[label] = {"counts":counts([]),"status":"no observed turns"}
    return result


def evaluate(raw, history, *, today=None):
    games,exclusions = fresh_games(raw,history["historical_seen"])
    if not any(games.values()):
        raise ValueError(f"No unseen accepted games in frozen future window; no evaluation. Exclusions: {exclusions}")
    if (today or datetime.now(timezone.utc).date())<END:
        raise ValueError("Frozen test window is still open; do not inspect evaluation metrics yet")
    report = {"protocol":PROTOCOL,"deployed":False,"exclusions":exclusions,"domains":{}}
    for domain,g in games.items():
        features,rows,quality = paired_rows(raw,g,domain,"holdout")
        totals = counts(rows)
        if totals["groups"]<MIN_GROUPS:
            raise ValueError(f"Insufficient unseen accepted {domain} groups: {totals}; no evaluation")
        catalog = load_catalog(features)
        candidate = augment_samples({"holdout":rows},features,catalog)["holdout"]
        models = history["models"][domain]
        p = [probability(models["baseline"],r) for r in rows]
        q = [probability(models["candidate"],r) for r in candidate]
        report["domains"][domain] = {"counts":totals,"review_quality":quality,
            "coverage":coverage(features,{"holdout":rows},catalog)["holdout"],
            "baseline":phase_metrics(rows,p),"matchup_candidate":phase_metrics(rows,q),
            "brier_difference_vs_baseline":paired_brier_interval(rows,p,q)}
    return report


def write_once(path,value):
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open("x",encoding="utf-8") as f:
        json.dump(value,f,indent=2,allow_nan=False)
        f.write("\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command",required=True)
    freeze = commands.add_parser("freeze",help="freeze prior models before prospective collection")
    freeze.add_argument("--additional-history",action="append",type=Path,default=[])
    evaluate_cmd = commands.add_parser("evaluate",help="evaluate once after the frozen test window")
    evaluate_cmd.add_argument("--source",type=Path,action="append",required=True)
    args = parser.parse_args()
    try:
        if args.command=="freeze":
            if SEAL_PATH.exists():
                raise ValueError("freeze already exists; do not overwrite or reseal after seeing holdout")
            raw,digests = load_sources([*(ROOT/p for p in HISTORICAL),*args.additional_history])
            # Scan earlier local pipeline checkpoints, including their rejected
            # records, for additional historical exclusion IDs. Never train on
            # unverified records. Fail closed on malformed raw data.
            exclusion_only = {}
            for path in sorted((ROOT/"data/processed/pipeline-runs").glob("*/raw/reg_md.json")):
                payload = path.read_bytes()
                extra = read_json(payload)
                if not isinstance(extra,dict) or any(not isinstance(r,list) or len(r)!=2
                    or not isinstance(r[1],str) or type(r[0]) not in (int,float)
                    for r in extra.values()):
                    raise ValueError("malformed historical exclusion checkpoint")
                for key,value in extra.items():
                    if key in raw and raw[key]!=value or key in exclusion_only and exclusion_only[key]!=value:
                        raise ValueError("conflicting historical exclusion record")
                    exclusion_only[key]=value
                digests.append([hash_bytes(payload)])
            document=seal(raw,digests,exclusion_only)
            write_once(SEAL_PATH,document)
            print(json.dumps({"protocol":PROTOCOL,"sha256":document["sha256"],
                "models":{d:m["training"] for d,m in document["payload"]["models"].items()}},indent=2))
        else:
            if REPORT_PATH.exists():
                raise ValueError("prospective window already evaluated; do not re-evaluate")
            doc=read_json(SEAL_PATH.read_bytes()); history=validate_seal(doc)
            raw,digests=load_sources(args.source)
            report=evaluate(raw,history)
            write_once(REPORT_PATH,{**report,"seal_sha256":doc["sha256"],"test_input_sha256":digests})
            print(json.dumps({"protocol":PROTOCOL,"domains":{d:m["counts"] for d,m in report["domains"].items()}},indent=2))
    except (ValueError, OSError, OverflowError) as exc:
        parser.exit(2,f"Prospective audit stopped: {exc}\n")


if __name__ == "__main__":
    main()
