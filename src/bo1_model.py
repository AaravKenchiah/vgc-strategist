"""Separate M-D BO1 chronological game-grouped model and private Parquet checkpoint."""
import argparse
from collections import Counter
from datetime import date
import hashlib
import json
from pathlib import Path
import tempfile

from src.collect_replays import load_checkpoint, TITLES
from src.compare_models import (FEATURE_NAMES, MODEL_CONFIG, Sample, augmented_arrays,
                                predict, summarize, paired_brier_interval, vector)
from src.replay_parser import ROOT, parse_dataset
from src.turn_lake import VERSION, python_derived, source_rows

# A small exploratory deployment gate, not a claim of calibration/generalization.
MIN_TRAIN_GAMES = 50
MIN_HOLDOUT_GAMES = 25


def build_rows(raw, cutoff):
    """Deduplicate through the parser; only completed M-D BO1 games are eligible."""
    games, quality = parse_dataset(raw, "private BO1 checkpoint")
    games = [g for g in games if g.format == TITLES["bo1"] and not g.series_id
             and g.result == "win"]
    rows, outcomes, review_quality = source_rows(raw, games)
    features, labels = [], []
    for r, y in zip(rows, outcomes, strict=True):
        key = {k:r[k] for k in ("battle_id", "side", "turn", "upload_day")}
        if any(y[k] != v for k,v in key.items()):
            raise ValueError("feature/label alignment failed")
        key["split"] = "train" if date.fromisoformat(r["upload_day"]) < cutoff else "holdout"
        features.append({**key, "values":list(vector({**r, **python_derived(r)}))})
        labels.append({**key, "outcome":y["outcome"]})
    return features, labels, {"parser_quality":quality, "eligible_games":len(games),
                              "review_quality":review_quality}


def paired_samples(features, labels, cutoff):
    """One physical turn per sample; battle, never turn or player, is the group."""
    keys = ("battle_id", "side", "turn")
    def index(rows, value_field):
        expected = set(keys) | {"upload_day", "split", value_field}
        result = {}
        for r in rows:
            if set(r) != expected or r["side"] not in ("p1", "p2"):
                raise ValueError("invalid BO1 record")
            k = tuple(r[c] for c in keys)
            if k in result:
                raise ValueError("duplicate BO1 turn key")
            split = "train" if date.fromisoformat(r["upload_day"]) < cutoff else "holdout"
            if r["split"] != split:
                raise ValueError("incorrect temporal split")
            result[k] = r
        return result
    f,l = index(features,"values"),index(labels,"outcome")
    if set(f) != set(l):
        raise ValueError("feature/label key mismatch")
    result = {"train":[], "holdout":[]}
    metadata = {}
    for k,r in sorted(f.items()):
        y = l[k]
        if any(y[c] != r[c] for c in ("upload_day","split")):
            raise ValueError("feature/label metadata mismatch")
        opposite = (r["battle_id"], "p2" if r["side"]=="p1" else "p1", r["turn"])
        if opposite not in f or any(f[opposite][c] != r[c] for c in ("upload_day","split")):
            raise ValueError("unpaired or inconsistent perspective")
        if r["side"] != "p1":
            continue
        if (y["outcome"],l[opposite]["outcome"]) not in (("win","loss"),("loss","win")):
            raise ValueError("invalid complementary outcome")
        pair = (r["upload_day"],r["split"],y["outcome"])
        if metadata.setdefault(r["battle_id"], pair) != pair:
            raise ValueError("inconsistent BO1 game metadata")
        own,other = tuple(r["values"]),tuple(f[opposite]["values"])
        if len(own)!=len(FEATURE_NAMES) or len(other)!=len(FEATURE_NAMES):
            raise ValueError("invalid vector")
        import math
        for name,a,b in zip(FEATURE_NAMES,own,other,strict=True):
            if not math.isfinite(a) or not math.isfinite(b):
                raise ValueError("nonfinite vector")
            delta = a-b if name.startswith(("weather:","field:")) else a+b
            if abs(delta)>1e-12:
                raise ValueError("asymmetric BO1 features")
        result[r["split"]].append(Sample(r["battle_id"],r["battle_id"],r["turn"],own,other,int(y["outcome"]=="win")))
    if not all(result.values()) or {s.battle for s in result["train"]} & {s.battle for s in result["holdout"]}:
        raise ValueError("empty or overlapping BO1 partitions")
    return result


def fit_model(train):
    from sklearn.preprocessing import StandardScaler
    from sklearn.linear_model import LogisticRegression
    X,y,w=augmented_arrays(train)
    scaler=StandardScaler().fit(X,sample_weight=w)
    estimator=LogisticRegression(**MODEL_CONFIG["extended_logistic"]).fit(scaler.transform(X),y,sample_weight=w)
    return scaler,estimator


def write_tables(directory, features, labels, cutoff):
    import pyarrow as pa
    import pyarrow.parquet as pq
    metadata=[("battle_id",pa.string()),("side",pa.string()),("turn",pa.int32()),
              ("upload_day",pa.string()),("split",pa.string())]
    for name, rows, schema in [
        ("features",features,pa.schema(metadata+[("values",pa.list_(pa.float64(),len(FEATURE_NAMES)))])),
        ("labels",labels,pa.schema(metadata+[("outcome",pa.string())]))]:
        table=pa.Table.from_pylist(rows,schema=schema)
        pq.write_table(table,directory/(name+".parquet"))
        if pq.read_table(directory/(name+".parquet")).to_pylist()!=rows:
            raise ValueError("BO1 Parquet round-trip mismatch")
    return paired_samples(pq.read_table(directory/"features.parquet").to_pylist(),
                          pq.read_table(directory/"labels.parquet").to_pylist(),cutoff)


def run(raw, cutoff, output):
    from src.review_inference import validate_model, probability
    if output.exists():
        raise ValueError("fresh output required")
    features,labels,quality=build_rows(raw,cutoff)
    output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent,prefix=".bo1-stage-") as tmp:
        stage=Path(tmp)/"bo1";stage.mkdir()
        data=write_tables(stage,features,labels,cutoff)
        counts={k:{"games":len({s.battle for s in v}),"turns":len(v)} for k,v in data.items()}
        if counts["train"]["games"]<MIN_TRAIN_GAMES or counts["holdout"]["games"]<MIN_HOLDOUT_GAMES:
            raise ValueError(f"insufficient games for BO1 pilot: {counts}")
        model=fit_model(data["train"])
        p=predict("extended_logistic",model,data["holdout"])
        baseline=summarize(data["holdout"],[.5]*len(p))
        candidate=summarize(data["holdout"],p)
        interval=paired_brier_interval(data["holdout"],[.5]*len(p),p)
        interval["games"]=interval.pop("series")
        for result in (baseline,candidate):
            for band in result["by_turn"].values():
                band["games"]=band.pop("series")
        # Require improved probability loss versus chance, plus grouped uncertainty
        # consistent with improvement. No tuning based on this holdout.
        eligible=(candidate["brier"]<baseline["brier"] and candidate["log_loss"]<baseline["log_loss"]
                  and interval["percentile_95"][1]<0)
        scaler,estimator=model
        parameters={"mean":scaler.mean_.tolist(),"scale":scaler.scale_.tolist(),
                    "coefficients":estimator.coef_[0].tolist()}
        artifact_digest=hashlib.sha256(json.dumps(parameters,sort_keys=True).encode()).hexdigest()
        lake_digest=hashlib.sha256(b"".join(hashlib.sha256((stage/n).read_bytes()).digest()
                                         for n in ("features.parquet","labels.parquet"))).hexdigest()
        report={"domain":"bo1","cutoff_utc":cutoff.isoformat(),"quality":quality,"partitions":counts,
                "feature_names":list(FEATURE_NAMES),"metrics":{"coin_flip":baseline,"extended_logistic":candidate},
                "brier_difference_vs_chance":interval,"display_eligible":eligible,
                "limitations":"Exploratory game-grouped temporal holdout; repeated players/teams possible. Upload sample not representative; no independent final test or causal grading."}
        (stage/"report.json").write_text(json.dumps(report,indent=2)+"\n")
        portable=validate_model({"version":1,"model":"extended_logistic","turn_schema":VERSION,
                                 "domain":"bo1","feature_names":list(FEATURE_NAMES),**parameters,
                                 "lake_sha256":lake_digest,"artifact_sha256":artifact_digest})
        error=max(abs(probability(portable,s.own,s.other)-float(q)) for s,q in zip(data["holdout"],p,strict=True))
        if error>1e-12:
            raise ValueError("portable BO1 prediction parity mismatch")
        if eligible:
            (stage/"review-model-bo1-v1.json").write_text(json.dumps(portable,indent=2)+"\n")
        stage.rename(output)
    return report


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--source",type=Path,action="append",required=True)
    cli.add_argument("--cutoff",type=date.fromisoformat,required=True)
    cli.add_argument("--output",type=Path,required=True)
    a=cli.parse_args()
    output=a.output.resolve()
    if not output.is_relative_to(ROOT/"data/processed"):
        cli.error("private output under data/processed required")
    raw={}
    for p in a.source:
        records,_=load_checkpoint(p,p.with_name(p.stem+"_manifest.json"))
        for k,v in records.items():
            if k in raw and raw[k]!=v:
                raise ValueError("conflicting replay checkpoint")
            raw[k]=v
    result=run(raw,a.cutoff,output)
    print(json.dumps({k:result[k] for k in ("quality","partitions","display_eligible","metrics","brier_difference_vs_chance")},indent=2))


if __name__=="__main__":
    main()
