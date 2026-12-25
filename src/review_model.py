"""Series-separated public-board win probability baseline for completed replay review."""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import json
import math
from pathlib import Path

from src.lake_features import label_split
from src.replay_parser import ParseError, ROOT, parse_dataset, read_dataset
from src.replay_review import review

FEATURES = ("faint_advantage", "active_hp_advantage", "active_known_hp_advantage",
            "active_status_advantage", "active_available_advantage")
MODEL_VERSION = 1


def turn_features(report):
    """At turn start, only the public board and *earlier* faint events."""
    side = report["perspective"]
    opp = "p2" if side == "p1" else "p1"
    fainted = Counter()
    for turn in report["turns"]:
        start = turn["start"]

        def board(prefix):
            mons = [mon for slot, mon in start.items() if slot.startswith(prefix)]
            alive = [mon for mon in mons if not mon["fainted"]]
            known = [mon for mon in alive if mon["hp_fraction"] is not None]
            # Unknown HP contributes no observed HP; separate coverage feature.
            return (sum(mon["hp_fraction"] for mon in known), len(known),
                    sum(mon["status"] is not None for mon in alive), len(alive))

        a, b = board(side), board(opp)
        yield turn["turn"], ((fainted[opp] - fainted[side]) / 4,
                             (a[0] - b[0]) / 2, (a[1] - b[1]) / 2,
                             (b[2] - a[2]) / 2, (a[3] - b[3]) / 2)
        fainted.update(e["side"] for e in turn["events"] if e["kind"] == "faint")


def probability(weights, features):
    z = max(-30.0, min(30.0, sum(w * x for w, x in zip(weights, features, strict=True))))
    return 1 / (1 + math.exp(-z))


def fit(rows, dimensions, steps=500, l2=0.015):
    """Fixed deterministic logistic fit; each series has equal total weight."""
    weights = [0.0] * len(FEATURES)
    groups = Counter(row[0] for row in rows)
    if not groups:
        raise ValueError("no training rows")
    for _ in range(steps):
        grad = [0.0] * len(FEATURES)
        for series, _, features, label in rows:
            error = (probability(weights, features) - label) / (groups[series] * len(groups))
            for i in dimensions:
                grad[i] += error * features[i]
        for i in dimensions:
            weights[i] -= 0.8 * (grad[i] + l2 * weights[i])
    return weights


def metrics(rows, weights):
    series = defaultdict(list)
    for group, _, x, y in rows:
        p = probability(weights, x)
        series[group].append(((p-y)**2, -(y*math.log(p)+(1-y)*math.log(1-p)),
                              0.5 if p == 0.5 else float((p > 0.5) == bool(y))))
    if not series:
        raise ValueError("no holdout rows")
    return {name: sum(sum(row[i] for row in values)/len(values) for values in series.values())/len(series)
            for i, name in enumerate(("brier", "log_loss", "accuracy"))}


def dataset_rows(data, cutoff):
    games, quality = parse_dataset(data, "replay.json", "Showdown review")
    splits = label_split(games, cutoff)
    rows = {"train": [], "holdout": []}
    reviewed = Counter()
    for game in games:
        split = splits[game.battle_id]
        if split not in rows or game.result != "win":
            continue
        try:
            report = review(data[game.battle_id][1], "p1")
        except ParseError:
            reviewed["review_rejected"] += 1
            continue
        # One orientation per game; model has no intercept and uses antisymmetric features.
        # Neither player identity nor replay ID is a feature.
        y = int(game.winner_side == "p1")
        rows[split].extend((game.series_id, game.battle_id, x, y) for _, x in turn_features(report))
        reviewed[split] += 1
    if {r[0] for r in rows["train"]} & {r[0] for r in rows["holdout"]}:
        raise ValueError("series overlap")
    return rows, dict(quality), dict(reviewed)


def evaluate(data, cutoff):
    rows, quality, reviewed = dataset_rows(data, cutoff)
    models = {"coin_flip": [0.0] * len(FEATURES),
              "faint_only": fit(rows["train"], (0,)),
              "public_board": fit(rows["train"], range(len(FEATURES)))}
    report = {"cutoff_utc": cutoff.isoformat(), "parser_quality": quality, "reviewed_games": reviewed,
              "partitions": {k: {"turns": len(v), "series": len({r[0] for r in v})} for k,v in rows.items()},
              "series_weighted_holdout": {k: metrics(rows["holdout"], w) for k,w in models.items()},
              "limitations": "Exploratory temporal holdout; observational probabilities, not causal move values or calibrated optimal-play estimates."}
    model = {"version": MODEL_VERSION, "feature_names": list(FEATURES),
             "weights": models["public_board"], "cutoff_utc": cutoff.isoformat()}
    return report, model


def annotate(report, model):
    if not isinstance(model, dict):
        raise ValueError("invalid review model")
    weights = model.get("weights")
    if (model.get("version") != MODEL_VERSION or model.get("feature_names") != list(FEATURES)
            or not isinstance(weights, list) or len(weights) != len(FEATURES)
            or any(type(w) not in (float, int) or not math.isfinite(w) or abs(w) > 100 for w in weights)):
        raise ValueError("invalid review model")
    previous = None
    for turn, (_, features) in zip(report["turns"], turn_features(report), strict=True):
        estimate = probability(weights, features)
        turn["estimated_win_probability_at_start"] = estimate
        turn["change_from_previous_turn_start"] = None if previous is None else estimate - previous
        previous = estimate
    report["win_probability_note"] = ("Exploratory public-board estimate from historical games. Changes span entire "
                                      "logged turns and are not causal ratings of individual decisions. "
                                      "The completed replay must be separate from model training for honest evaluation.")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--cutoff", default="2026-12-19")
    parser.add_argument("--model-out", type=Path)
    args = parser.parse_args()
    cutoff = datetime.strptime(args.cutoff, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    report, model = evaluate(read_dataset(args.input), cutoff)
    if args.model_out:
        # Refuse public tracked locations and overwrite; model is private.
        path = args.model_out.resolve()
        if not path.is_relative_to(ROOT / "data/processed") or path.suffix != ".json":
            parser.error("model output must be a private data/processed JSON path")
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("x") as f:
            json.dump(model, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
