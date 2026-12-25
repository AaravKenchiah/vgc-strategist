"""Versioned private pre-turn feature/label Parquet lake, with Spark/Python parity."""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import tempfile
import time

from src.collect_replays import load_checkpoint
from src.lake_features import label_split
from src.replay_parser import ROOT, ParseError, parse_dataset
from src.replay_review import BOOST_STATS, review
from src.spark_lake import canonical_rows, spark_session

VERSION = 1
KEYS = ("battle_id", "side", "turn")
PARTITIONS = ("regulation", "ladder", "split")
META = ("battle_id", "side", "turn", "series_id", "regulation", "ladder", "upload_day")
CONTEXT = ("own_active", "opponent_active", "own_preview", "opponent_preview",
           "weather", "field_effects", "own_side_effects", "opponent_side_effects",
           "own_mega_observed", "opponent_mega_observed",
           "own_prior_moves", "opponent_prior_moves", "own_revealed_items", "opponent_revealed_items",
           "own_revealed_abilities", "opponent_revealed_abilities",
           "own_prior_faints", "opponent_prior_faints")
DERIVED = ("faint_advantage", "active_hp_advantage", "known_hp_advantage", "status_advantage",
           "active_available_advantage", "prior_move_count_advantage", "known_boost_advantage",
           *(f"{stat}_stage_advantage" for stat in BOOST_STATS))
FEATURE_COLUMNS = (*META, *CONTEXT, *DERIVED, "split")
LABEL_COLUMNS = (*META, "outcome", "split")
META_SCHEMA = "battle_id string, side string, turn int, series_id string, regulation string, ladder string, upload_day string"
ACTIVE = ("array<struct<slot:string,species:string,hp_fraction:double,status:string,fainted:boolean,"
          "boosts:struct<" + ",".join(f"{s}:int" for s in BOOST_STATS) + ">>>")
PREVIEW = "array<struct<species:string,disclosed:boolean>>"
MOVES = "array<struct<move:string,count:int>>"
SOURCE_SCHEMA = (META_SCHEMA + f",own_active {ACTIVE},opponent_active {ACTIVE},"
                 f"own_preview {PREVIEW},opponent_preview {PREVIEW},weather string,field_effects array<string>,"
                 "own_side_effects array<string>,opponent_side_effects array<string>,"
                 "own_mega_observed boolean,opponent_mega_observed boolean,"
                 f"own_prior_moves {MOVES},opponent_prior_moves {MOVES},"
                 "own_revealed_items array<string>,opponent_revealed_items array<string>,"
                 "own_revealed_abilities array<string>,opponent_revealed_abilities array<string>,"
                 "own_prior_faints int,opponent_prior_faints int")


def review_rows(report):
    """Shared training/inference feature rows without outcome or identity metadata."""
    fainted = Counter()
    for turn in report["turns"]:
        ctx = turn["start_context"]
        for side, opponent in (("p1", "p2"), ("p2", "p1")):
            row = {"side": side, "turn": turn["turn"],
                   "weather": ctx["weather"], "field_effects": ctx["field_effects"]}
            for prefix, player in (("own", side), ("opponent", opponent)):
                row.update({
                    f"{prefix}_active": [dict(slot=s[-1], **m) for s, m in turn["start"].items() if s.startswith(player)],
                    f"{prefix}_preview": report["preview"][player],
                    f"{prefix}_side_effects": ctx["side_effects"][player],
                    f"{prefix}_mega_observed": ctx["mega_observed"][player],
                    f"{prefix}_prior_moves": [{"move": m, "count": n} for m,n in sorted(ctx["prior_move_counts"][player].items())],
                    f"{prefix}_revealed_items": ctx["revealed_items"][player],
                    f"{prefix}_revealed_abilities": ctx["revealed_abilities"][player],
                    f"{prefix}_prior_faints": fainted[player],
                })
            yield row
        fainted.update(e["side"] for e in turn["events"] if e["kind"] == "faint")


def source_rows(raw, games):
    """Use start snapshots only; maintain faint count from strictly earlier turns."""
    features, labels, quality = [], [], Counter()
    for game in games:
        try:
            report = review(raw[game.battle_id][1], "p1")
        except ParseError as exc:
            quality[f"review rejected: {exc}"] += 1
            continue
        quality["review accepted"] += 1
        for row in review_rows(report):
            meta = dict(battle_id=game.battle_id, side=row["side"], turn=row["turn"],
                        series_id=game.series_id, regulation=game.regulation,
                        ladder="bo3" if game.format.endswith("(Bo3)") else "bo1",
                        upload_day=game.uploaded_at.date().isoformat())
            features.append({**meta, **row})
            outcome = "tie" if game.result == "tie" else "win" if game.winner_side == row["side"] else "loss"
            labels.append({**meta, "outcome": outcome})
    return features, labels, dict(quality)


def python_derived(row):
    def board(prefix):
        active = [m for m in row[prefix+"_active"] if not m["fainted"]]
        known_hp = [m["hp_fraction"] for m in active if m["hp_fraction"] is not None]
        boosts = [[m["boosts"][s] for s in BOOST_STATS] for m in active]
        return {
            "active_hp_advantage": sum(known_hp, 0.0),
            "known_hp_advantage": len(known_hp),
            "status_advantage": -sum(m["status"] is not None for m in active),
            "active_available_advantage": len(active),
            "prior_move_count_advantage": sum(m["count"] for m in row[prefix+"_prior_moves"]),
            "known_boost_advantage": sum(v is not None for b in boosts for v in b),
            **{f"{s}_stage_advantage": sum(b[i] or 0 for b in boosts) for i,s in enumerate(BOOST_STATS)},
        }
    own, opp = board("own"), board("opponent")
    return {"faint_advantage": row["opponent_prior_faints"] - row["own_prior_faints"],
            **{k: own[k]-opp[k] for k in own}}


def spark_derived(df):
    from pyspark.sql import functions as F
    # Explicit native Spark column expressions; no Python UDF.
    frame = df.withColumn("faint_advantage", F.col("opponent_prior_faints")-F.col("own_prior_faints"))
    for p in ("own", "opponent"):
        active = f"filter({p}_active, m -> not m.fainted)"
        expr = {
            "active_hp_advantage": f"aggregate({active}, cast(0 as double), (a,m) -> a + coalesce(m.hp_fraction, cast(0 as double)))",
            "known_hp_advantage": f"size(filter({active}, m -> m.hp_fraction is not null))",
            "status_advantage": f"-size(filter({active}, m -> m.status is not null))",
            "active_available_advantage": f"size({active})",
            "prior_move_count_advantage": f"aggregate({p}_prior_moves, 0, (a,m) -> a + m.count)",
            "known_boost_advantage": " + ".join(f"size(filter({active}, m -> m.boosts.{s} is not null))" for s in BOOST_STATS),
            **{f"{s}_stage_advantage": f"aggregate({active}, 0, (a,m) -> a + coalesce(m.boosts.{s}, 0))" for s in BOOST_STATS},
        }
        for k,e in expr.items():
            frame = frame.withColumn(f"_{p}_{k}", F.expr(e))
    for k in DERIVED[1:]:
        frame = frame.withColumn(k, F.col(f"_own_{k}")-F.col(f"_opponent_{k}"))
    return frame.select(*[k for k in FEATURE_COLUMNS if k != "split"])


def spark_splits(spark, games, cutoff):
    from pyspark.sql import functions as F
    metadata = [(g.battle_id, g.series_id, g.regulation, g.format.endswith("(Bo3)"), g.uploaded_at.isoformat())
                for g in games]
    frame = spark.createDataFrame(metadata, "battle_id string, series_id string, regulation string, bo3 boolean, uploaded_at string")
    eligible = (F.col("regulation") == "M-D") & F.col("bo3") & F.col("series_id").isNotNull()
    series = frame.filter(eligible).groupBy("series_id").agg(
        F.min(F.to_timestamp("uploaded_at")).alias("first"), F.max(F.to_timestamp("uploaded_at")).alias("last"))
    boundary = F.to_timestamp(F.lit(cutoff.isoformat()))
    return (frame.join(series, "series_id", "left")
            .withColumn("split", F.when(eligible & (F.col("last") < boundary), "train")
                        .when(eligible & (F.col("first") >= boundary), "holdout").otherwise("excluded"))
            .select("battle_id", "split"))


def check_tables(features, labels):
    def index(rows, columns):
        result = {}
        for r in rows:
            if set(r) != set(columns):
                raise ValueError("unexpected table columns")
            k = tuple(r[c] for c in KEYS)
            if k in result:
                raise ValueError("duplicate turn-side key")
            result[k] = r
        return result
    f, l = index(features, FEATURE_COLUMNS), index(labels, LABEL_COLUMNS)
    if set(f) != set(l):
        raise ValueError("feature/label key mismatch")
    series = defaultdict(set)
    for k,r in f.items():
        if any(r[c] != l[k][c] for c in (*META, "split")):
            raise ValueError("feature/label metadata mismatch")
        if r["split"] not in ("train", "holdout", "excluded"):
            raise ValueError("invalid partition")
        if r["split"] != "excluded":
            if not r["series_id"] or r["regulation"] != "M-D" or r["ladder"] != "bo3":
                raise ValueError("ineligible model row")
            series[r["series_id"]].add(r["split"])
        other = f.get((r["battle_id"], "p2" if r["side"] == "p1" else "p1", r["turn"]))
        if other is None or any(abs(r[c] + other[c]) > 1e-12 for c in DERIVED):
            raise ValueError("missing or asymmetric perspective")
        if l[k]["outcome"] not in ("win", "loss", "tie"):
            raise ValueError("invalid outcome")
    if any(len(v)>1 for v in series.values()):
        raise ValueError("series leakage")
    return dict(Counter(r["split"] for r in features))


def build(spark, raw, games, cutoff, output):
    rows, labels, quality = source_rows(raw, games)
    if not rows or quality.get("review accepted",0)*10 < len(games)*9:
        raise ValueError("review acceptance below 90% or empty")
    splits = label_split(games, cutoff)
    expected_features = [{**r, **python_derived(r), "split": splits[r["battle_id"]]} for r in rows]
    expected_labels = [{**r, "split": splits[r["battle_id"]]} for r in labels]
    counts = check_tables(expected_features, expected_labels)
    split_frame = spark_splits(spark, games, cutoff)
    frames = {
        "features": spark_derived(spark.createDataFrame(rows, SOURCE_SCHEMA)),
        "labels": spark.createDataFrame(labels, META_SCHEMA + ",outcome string")}
    actual = {}
    for name, cols, expected in (("features", FEATURE_COLUMNS, expected_features), ("labels", LABEL_COLUMNS, expected_labels)):
        path = str(output / name)
        frames[name].join(split_frame, "battle_id").select(*cols).write.mode("error").partitionBy(*PARTITIONS).parquet(path)
        actual[name] = [r.asDict(recursive=True) for r in spark.read.parquet(path).collect()]
        if canonical_rows(actual[name]) != canonical_rows(expected):
            raise ValueError(f"Spark/Python Parquet parity mismatch: {name}")
    if check_tables(actual["features"], actual["labels"]) != counts:
        raise ValueError("partition mismatch")
    return {"review_quality":quality, "turn_side_rows": len(rows), "feature_columns":len(FEATURE_COLUMNS),
            "split_rows":counts, "label_rows":len(labels), "derived_features":list(DERIVED)}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--input", type=Path, required=True)
    cli.add_argument("--cutoff", required=True)
    cli.add_argument("--output", type=Path, required=True)
    args = cli.parse_args()
    cutoff = datetime.strptime(args.cutoff, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    output = args.output.resolve()
    if not output.is_relative_to(ROOT / "data/processed") or output.exists():
        cli.error("fresh private output directory under data/processed required")
    source_manifest = args.input.with_name(args.input.stem + "_manifest.json")
    hashes = {"raw_sha256":digest(args.input), "manifest_sha256":digest(source_manifest)}
    raw,_ = load_checkpoint(args.input, source_manifest)
    if hashes != {"raw_sha256":digest(args.input), "manifest_sha256":digest(source_manifest)}:
        cli.error("checkpoint changed during read")
    games,quality = parse_dataset(raw,args.input.name,"Showdown review")
    if not games or any(g.regulation != "M-D" for g in games):
        cli.error("expected accepted M-D games")
    output.parent.mkdir(parents=True, exist_ok=True)
    start = time.monotonic()
    spark = spark_session()
    try:
        with tempfile.TemporaryDirectory(dir=output.parent, prefix=".turn-stage-") as tmp:
            stage = Path(tmp)/"lake"
            report = build(spark,raw,games,cutoff,stage)
            report.update(schema_version=VERSION, cutoff_utc=cutoff.isoformat(),
                          parser_quality=dict(quality), **hashes, seconds=round(time.monotonic()-start,3))
            (stage/"manifest.json").write_text(json.dumps(report,indent=2)+"\n")
            stage.rename(output)
    finally:
        spark.stop()
    print(json.dumps(report,indent=2))


if __name__ == "__main__":
    main()
