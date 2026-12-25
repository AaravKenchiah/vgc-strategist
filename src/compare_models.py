"""Fixed-config, series-weighted turn-lake winner probability benchmark."""
import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass
import hashlib
import json
import math
from pathlib import Path
import tempfile

from src.replay_parser import ROOT
from src.replay_review import FIELD_EFFECTS, SIDE_EFFECTS, WEATHERS
from src.review_model import fit as original_fit, probability as original_probability
from src.turn_lake import DERIVED, KEYS, VERSION, check_tables

SEED = 2026
WEATHER_NAMES = tuple(sorted(WEATHERS))
FIELD_NAMES = tuple(sorted(FIELD_EFFECTS))
SIDE_NAMES = tuple(sorted(SIDE_EFFECTS))
BASE_COLUMNS = DERIVED[:5]
FEATURE_NAMES = (*DERIVED, "mega_observed_difference",
                 "revealed_item_count_difference", "revealed_ability_count_difference",
                 "distinct_prior_move_count_difference", "preview_disclosure_difference",
                 *(f"weather:{w}" for w in WEATHER_NAMES),
                 *(f"field:{f}" for f in FIELD_NAMES),
                 *(f"side_difference:{s}" for s in SIDE_NAMES))
MODEL_CONFIG = {
    "extended_logistic": {"C": 0.5, "fit_intercept": False, "max_iter": 1000},
    "random_forest": {"n_estimators": 300, "max_depth": 5, "min_samples_leaf": 30,
                      "max_features": 0.7, "random_state": SEED, "n_jobs": 2},
    "xgboost": {"n_estimators": 150, "max_depth": 3, "learning_rate": 0.05,
                "min_child_weight": 10, "reg_lambda": 10, "subsample": 0.85,
                "colsample_bytree": 0.85, "random_state": SEED, "n_jobs": 2,
                "tree_method": "hist", "objective": "binary:logistic", "eval_metric": "logloss"},
}


@dataclass(frozen=True)
class Sample:
    series: str
    battle: str
    turn: int
    own: tuple
    other: tuple
    outcome: int


def vector(row):
    """Fixed pre-turn allowlist; no IDs, dates, outcome, selected moves or future events."""
    difference = lambda suffix: len(row["own_" + suffix]) - len(row["opponent_" + suffix])
    values = tuple(float(row[k]) for k in DERIVED) + (
        float(row["own_mega_observed"]) - float(row["opponent_mega_observed"]),
        difference("revealed_items"), difference("revealed_abilities"), difference("prior_moves"),
        sum(m["disclosed"] for m in row["own_preview"]) - sum(m["disclosed"] for m in row["opponent_preview"]),
        *(int(row["weather"] == w) for w in WEATHER_NAMES),
        *(int(f in row["field_effects"]) for f in FIELD_NAMES),
        *(int(s in row["own_side_effects"])-int(s in row["opponent_side_effects"]) for s in SIDE_NAMES),
    )
    if len(values) != len(FEATURE_NAMES) or not all(math.isfinite(v) for v in values):
        raise ValueError("invalid model features")
    return values


def samples(features, labels):
    check_tables(features, labels)
    f = {tuple(r[k] for k in KEYS): r for r in features}
    l = {tuple(r[k] for k in KEYS): r for r in labels}
    result = {"train": [], "holdout": []}
    game_meta = {}
    for k,r in sorted(f.items()):
        if r["side"] != "p1" or r["split"] not in result:
            continue
        other = (r["battle_id"], "p2", r["turn"])
        y, opposite = l[k]["outcome"], l[other]["outcome"]
        if (y,opposite) not in (("win","loss"),("loss","win"),("tie","tie")):
            raise ValueError("inconsistent outcome perspectives")
        game_value = (r["split"],r["series_id"],y)
        if game_meta.setdefault(r["battle_id"],game_value) != game_value:
            raise ValueError("inconsistent game outcome or partition")
        if y == "tie":
            continue
        if any(r[c] != f[other][c] for c in ("split","series_id","regulation","ladder","upload_day")):
            raise ValueError("inconsistent perspective metadata")
        own, opposite_vector = vector(r), vector(f[other])
        for name,a,b in zip(FEATURE_NAMES,own,opposite_vector,strict=True):
            delta = a-b if name.startswith(("weather:","field:")) else a+b
            if abs(delta)>1e-12:
                raise ValueError("inconsistent paired feature context")
        result[r["split"]].append(Sample(r["series_id"],r["battle_id"],r["turn"],
                                          own,opposite_vector,int(y=="win")))
    if not all(result.values()) or {r.series for r in result["train"]} & {r.series for r in result["holdout"]}:
        raise ValueError("empty or overlapping series partitions")
    return result


def base_rows(rows):
    return [(r.series,r.battle,tuple(v/s for v,s in zip(r.own[:5],(4,2,2,2,2),strict=True)),r.outcome) for r in rows]


def group_weights(rows):
    counts = Counter(r.series for r in rows)
    return [1 / counts[r.series] for r in rows]


def augmented_arrays(rows):
    import numpy as np
    # Each physical turn has equal combined weight regardless of orientation.
    # Rescale total weight to number of training samples for regularized estimators.
    weights = np.asarray(group_weights(rows))
    weights *= len(rows) / weights.sum()
    X = np.asarray([r.own for r in rows] + [r.other for r in rows], dtype=float)
    y = np.asarray([r.outcome for r in rows] + [1-r.outcome for r in rows])
    return X, y, np.concatenate((weights,weights))


def train_candidates(train):
    from sklearn.preprocessing import StandardScaler
    from sklearn.linear_model import LogisticRegression
    from sklearn.ensemble import RandomForestClassifier
    from xgboost import XGBClassifier
    X,y,w = augmented_arrays(train)
    scaler = StandardScaler().fit(X,sample_weight=w)
    scaled = scaler.transform(X)
    return {
        "original_logistic": original_fit(base_rows(train), range(5)),
        "extended_logistic": (scaler, LogisticRegression(**MODEL_CONFIG["extended_logistic"]).fit(scaled,y,sample_weight=w)),
        "random_forest": RandomForestClassifier(**MODEL_CONFIG["random_forest"]).fit(X,y,sample_weight=w),
        "xgboost": XGBClassifier(**MODEL_CONFIG["xgboost"]).fit(X,y,sample_weight=w),
    }


def predict(model_name, model, rows):
    import numpy as np
    if model_name == "original_logistic":
        return np.asarray([original_probability(model,r[2]) for r in base_rows(rows)])
    X = np.asarray([r.own for r in rows] + [r.other for r in rows],dtype=float)
    if model_name == "extended_logistic":
        scaler, model = model
        X = scaler.transform(X)
    p = model.predict_proba(X)[:,1]
    n = len(rows)
    # Complementary presentation: rotating the reviewed player reverses probability.
    return 0.5 + (p[:n] - p[n:]) / 2


def metrics(rows, probabilities):
    if len(rows) != len(probabilities) or not rows:
        raise ValueError("invalid prediction lengths")
    w = group_weights(rows)
    total = sum(w)
    sums = defaultdict(float)
    bins = [[0.0,0.0,0.0,0] for _ in range(5)]
    for row,p,weight in zip(rows,probabilities,w,strict=True):
        p = float(p)
        if not math.isfinite(p) or not 0 <= p <= 1:
            raise ValueError("invalid probability")
        y = row.outcome
        q = min(1-1e-15,max(1e-15,p))
        sums["accuracy"] += weight*(0.5 if p==0.5 else float((p>0.5)==bool(y)))
        sums["brier"] += weight*(p-y)**2
        sums["log_loss"] += weight*(-y*math.log(q)-(1-y)*math.log(1-q))
        b = bins[min(4,int(p*5))]
        b[0] += weight
        b[1] += weight*p
        b[2] += weight*y
        b[3] += 1
    reliability = [{"range":[i/5,(i+1)/5],"turns":b[3],"weight_fraction":b[0]/total,
                    "mean_prediction":b[1]/b[0] if b[0] else None,
                    "observed_win_rate":b[2]/b[0] if b[0] else None}
                   for i,b in enumerate(bins)]
    ece = sum(b["weight_fraction"]*abs(b["mean_prediction"]-b["observed_win_rate"])
              for b in reliability if b["turns"])
    return {**{k:v/total for k,v in sums.items()},"ece_5_bins":ece,"reliability":reliability}


def summarize(rows, predictions):
    bands = {"turns_1_3":lambda t:t<=3,"turns_4_6":lambda t:4<=t<=6,"turns_7_plus":lambda t:t>=7}
    result = metrics(rows,predictions)
    result["by_turn"] = {}
    for name,condition in bands.items():
        subset = [(r,p) for r,p in zip(rows,predictions,strict=True) if condition(r.turn)]
        if subset:
            r,p = zip(*subset)
            result["by_turn"][name] = {"turns":len(r), "series":len({x.series for x in r}),
                                       **{k:v for k,v in metrics(r,p).items() if k!="reliability"}}
    return result


def paired_brier_interval(rows, baseline, candidate):
    import numpy as np
    series = defaultdict(list)
    for r,b,c in zip(rows,baseline,candidate,strict=True):
        series[r.series].append((float(c)-r.outcome)**2-(float(b)-r.outcome)**2)
    deltas=np.asarray([sum(v)/len(v) for v in series.values()])
    rng=np.random.default_rng(SEED)
    resamples=rng.choice(deltas,size=(2000,len(deltas)),replace=True).mean(axis=1)
    return {"mean_difference":float(deltas.mean()), "percentile_95":[float(x) for x in np.quantile(resamples,[0.025,0.975])],
            "series":len(deltas), "replicates":2000}


def evaluate(data):
    train, holdout = data["train"],data["holdout"]
    models = train_candidates(train)
    result = {"coin_flip":summarize(holdout,[0.5]*len(holdout))}
    predictions = {name:predict(name,model,holdout) for name,model in models.items()}
    for name,values in predictions.items():
        result[name] = summarize(holdout,values)
        if name != "original_logistic":
            result[name]["brier_difference_vs_original"] = paired_brier_interval(holdout,predictions["original_logistic"],values)
    return {"partitions":{k:{"turns":len(v),"games":len({r.battle for r in v}),
                             "series":len({r.series for r in v})} for k,v in data.items()},
            "feature_names":list(FEATURE_NAMES),"fixed_config":MODEL_CONFIG,
            "metrics":result,
            "limitations":"Previously explored chronological holdout. No holdout tuning, no independent final test; historical winner prediction, not causal move grading."},models


def load_lake(path):
    import pyarrow.dataset as ds
    meta = json.loads((path/"manifest.json").read_text())
    if meta.get("schema_version") != VERSION:
        raise ValueError("wrong turn-lake schema version")
    files = sorted(path.rglob("*.parquet"))
    if not files:
        raise ValueError("missing Parquet data")
    def fingerprint():
        h=hashlib.sha256()
        for p in [path/"manifest.json",*files]:
            h.update(str(p.relative_to(path)).encode())
            h.update(hashlib.sha256(p.read_bytes()).digest())
        return h.hexdigest()
    before=fingerprint()
    features,labels=[ds.dataset(path/name,format="parquet",partitioning="hive",
                                exclude_invalid_files=True).to_table().to_pylist() for name in ("features","labels")]
    if fingerprint()!=before:
        raise ValueError("turn lake changed during read")
    if len(features)!=meta["turn_side_rows"] or len(labels)!=meta["label_rows"]:
        raise ValueError("manifest row count mismatch")
    if check_tables(features,labels)!=meta["split_rows"]:
        raise ValueError("manifest split mismatch")
    return samples(features,labels),before


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--lake", type=Path,required=True)
    p.add_argument("--output", type=Path,required=True)
    a=p.parse_args()
    output=a.output.resolve()
    if output.exists() or not output.is_relative_to(ROOT/"data/processed"):
        p.error("fresh private output under data/processed required")
    data,digest=load_lake(a.lake)
    report,models=evaluate(data)
    report["lake_sha256"]=digest
    import joblib
    import sklearn
    import xgboost
    import numpy
    report["versions"]={"numpy":numpy.__version__,"sklearn":sklearn.__version__,"xgboost":xgboost.__version__}
    output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent,prefix=".model-stage-") as temp:
        stage=Path(temp)/"benchmark"
        stage.mkdir()
        # Local trusted training artifacts only. Never deserialize an uploaded pickle.
        joblib.dump(models,stage/"models.joblib")
        (stage/"report.json").write_text(json.dumps(report,indent=2)+"\n")
        stage.rename(output)
    print(json.dumps({"partitions":report["partitions"],"feature_count":len(FEATURE_NAMES),
                      "metrics":{k:{n:round(v,5) for n,v in m.items() if isinstance(v,(int,float))}
                                 for k,m in report["metrics"].items()}},indent=2))


if __name__=="__main__":
    main()
