"""Build versioned Parquet feature/label tables and validated analytical reports."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import tempfile
from statistics import median
import time

from src.analytics import REPORTS, assert_parity, reference
from src.collect_replays import load_checkpoint
from src.lake_features import (FEATURE_COLUMNS, LABEL_COLUMNS, check_tables,
                               label_split, reference_tables, side_rows)
from src.replay_parser import ROOT, parse_dataset

PARTITIONS = ["regulation", "ladder", "split"]
SET_SCHEMA = (
    "array<struct<species:string,disclosed:boolean,held_item:string,ability:string,"
    "nature:string,level:int,gender:string,moves:array<string>>>"
)
SIDE_SCHEMA = (
    "battle_id string, side string, regulation string, format string, ladder string, "
    "series_id string, uploaded_at string, upload_day string, own_team array<string>, "
    f"opponent_team array<string>, own_sets {SET_SCHEMA}, opponent_sets {SET_SCHEMA}, "
    "lead_pair array<string>, observed_reserves array<string>, selection_complete boolean, outcome string"
)


def spark_session():
    from pyspark.sql import SparkSession
    return (SparkSession.builder.master("local[2]").appName("vgc-lake")
            .config("spark.sql.session.timeZone", "UTC")
            .config("spark.sql.shuffle.partitions", "4")
            .config("spark.ui.enabled", "false")
            .config("spark.driver.bindAddress", "127.0.0.1")
            .getOrCreate())


def split_sides(spark, replays, cutoff):
    from pyspark.sql import functions as F
    df = spark.createDataFrame(list(side_rows(replays)), SIDE_SCHEMA)
    eligible = (F.col("regulation") == "M-D") & (F.col("ladder") == "bo3") & F.col("series_id").isNotNull()
    series = (df.filter(eligible).groupBy("series_id")
              .agg(F.min(F.to_timestamp("uploaded_at")).alias("first"),
                   F.max(F.to_timestamp("uploaded_at")).alias("last")))
    boundary = F.to_timestamp(F.lit(cutoff.astimezone(timezone.utc).isoformat()))
    return (df.join(series, "series_id", "left")
            .withColumn("split", F.when(eligible & (F.col("last") < boundary), "train")
                        .when(eligible & (F.col("first") >= boundary), "holdout")
                        .otherwise("excluded")).drop("first", "last"))


def aggregate_spark(df):
    from pyspark.sql import functions as F
    group = ["regulation", "format"]
    eligible = df.filter((F.size("own_team") == 6) & (F.size(F.array_distinct("own_team")) == 6))
    sides = eligible.withColumn("resolved", F.col("outcome").isin("win", "loss")).withColumn("won", F.col("outcome") == "win")
    leads = sides.filter(F.size("lead_pair") == 2)
    totals = sides.groupBy(*group).agg(F.count("*").alias("total_sides"))
    lead_totals = leads.groupBy(*group).agg(F.count("*").alias("eligible_sides"))

    def count_if(expr):
        return F.sum(F.when(expr, 1).otherwise(0))

    def rate(n, d):
        return F.when(F.col(d) != 0, F.col(n) / F.col(d))

    species = sides.withColumn("species", F.explode("own_team"))
    species = (species.groupBy(*group, "species").agg(
        F.count("*").alias("preview_appearances"),
        count_if(F.col("resolved")).alias("resolved_appearances"),
        count_if(F.col("won")).alias("preview_wins"),
        count_if(F.size("lead_pair") == 2).alias("lead_eligible_appearances"),
        count_if((F.size("lead_pair") == 2) & F.array_contains("lead_pair", F.col("species"))).alias("lead_appearances"),
        count_if(F.col("selection_complete")).alias("bring_eligible_appearances"),
        count_if(F.col("selection_complete") &
                 (F.array_contains("lead_pair", F.col("species")) |
                  F.array_contains("observed_reserves", F.col("species")))).alias("bring_appearances"))
        .join(totals, group)
        .withColumn("preview_usage_rate", rate("preview_appearances", "total_sides"))
        .withColumn("preview_win_rate", rate("preview_wins", "resolved_appearances"))
        .withColumn("lead_rate", rate("lead_appearances", "lead_eligible_appearances"))
        .withColumn("bring_rate", rate("bring_appearances", "bring_eligible_appearances")))

    def performance(frame, keys):
        return frame.groupBy(*group, *keys).agg(
            F.count("*").alias("appearances"),
            count_if(F.col("resolved")).alias("resolved_appearances"),
            count_if(F.col("won")).alias("wins"))

    pairs = (performance(leads, ["lead_pair"]).join(lead_totals, group)
             .withColumn("usage_rate", rate("appearances", "eligible_sides"))
             .withColumn("win_rate", rate("wins", "resolved_appearances")))
    teams = (performance(sides.withColumnRenamed("own_team", "team"), ["team"])
             .join(totals.withColumnRenamed("total_sides", "eligible_sides"), group)
             .withColumn("usage_rate", rate("appearances", "eligible_sides"))
             .withColumn("win_rate", rate("wins", "resolved_appearances")))
    matchups = (performance(sides.filter((F.size("opponent_team") == 6) &
                                         (F.size(F.array_distinct("opponent_team")) == 6))
                            .withColumn("own_species", F.explode("own_team"))
                            .withColumn("opponent_species", F.explode("opponent_team")),
                            ["own_species", "opponent_species"])
                .withColumn("win_rate", rate("wins", "resolved_appearances")))
    return dict(zip(REPORTS, (species, pairs, teams, matchups)))


def canonical_rows(rows):
    return sorted(json.dumps(row, sort_keys=True, ensure_ascii=False) for row in rows)


def aggregation_benchmark(df, replays):
    # Compare warmed report computation and collection, excluding I/O and setup.
    df.count()
    expected = reference(replays)

    def spark_reports():
        return {name: [row.asDict(recursive=True) for row in frame.collect()]
                for name, frame in aggregate_spark(df).items()}

    assert_parity(expected, spark_reports())
    python_times, spark_times = [], []
    for _ in range(3):
        start = time.perf_counter()
        py = reference(replays)
        python_times.append(time.perf_counter() - start)
        start = time.perf_counter()
        sp = spark_reports()
        spark_times.append(time.perf_counter() - start)
        assert_parity(py, sp)
    return {"scope": "all four descriptive reports; warm computation and result collection, no startup or Parquet I/O",
            "repetitions": 3, "python_median_seconds": round(median(python_times), 6),
            "spark_median_seconds": round(median(spark_times), 6)}


def spark_build(spark, replays, cutoff, output, benchmark=False):
    df = split_sides(spark, replays, cutoff).cache()
    try:
        expected_features, expected_labels = reference_tables(replays, cutoff)
        frames = {"features": df.select(*FEATURE_COLUMNS), "labels": df.select(*LABEL_COLUMNS)}
        results = {}
        for name, expected in (("features", expected_features), ("labels", expected_labels)):
            path = str(output / name)
            frames[name].write.mode("error").partitionBy(*PARTITIONS).parquet(path)
            actual = [r.asDict(recursive=True) for r in spark.read.parquet(path).collect()]
            if canonical_rows(actual) != canonical_rows(expected):
                raise ValueError(f"Parquet round-trip mismatch: {name}")
            results[name] = actual
        split_counts = check_tables(results["features"], results["labels"])
        splits = label_split(replays, cutoff)
        reports = {}
        for scope, selected, subset in (
                ("descriptive", df, replays),
                ("train_only", df.filter("split = 'train'"), [r for r in replays if splits[r.battle_id] == "train"])):
            expected = reference(subset)
            actual = {}
            for name, frame in aggregate_spark(selected).items():
                path = str(output / scope / name)
                frame.write.mode("error").partitionBy("regulation", "format").parquet(path)
                # Spark may not infer schema from empty partitioned output.
                actual[name] = ([r.asDict(recursive=True) for r in spark.read.parquet(path).collect()]
                                if expected[name] else [])
                if not expected[name] and frame.take(1):
                    raise ValueError(f"unexpected rows: {scope}/{name}")
            assert_parity(expected, actual)
            reports[scope] = {name: len(rows) for name, rows in actual.items()}
        result = {"split_sides": split_counts, "reports": reports}
        if benchmark:
            result["benchmark"] = aggregation_benchmark(df, replays)
        return result
    finally:
        df.unpersist()


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--input", type=Path, default=ROOT / "data/raw/reg_md.json")
    cli.add_argument("--cutoff", required=True, help="UTC date YYYY-MM-DD")
    cli.add_argument("--output", type=Path, required=True, help="fresh output directory under data/processed")
    cli.add_argument("--benchmark", action="store_true", help="benchmark warm report generation")
    args = cli.parse_args()
    cutoff = datetime.strptime(args.cutoff, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    manifest_path = args.input.with_name(args.input.stem + "_manifest.json")
    input_sha = hashlib.sha256(args.input.read_bytes()).hexdigest()
    manifest_sha = hashlib.sha256(manifest_path.read_bytes()).hexdigest()
    raw, _ = load_checkpoint(args.input, manifest_path)
    if (hashlib.sha256(args.input.read_bytes()).hexdigest() != input_sha or
            hashlib.sha256(manifest_path.read_bytes()).hexdigest() != manifest_sha):
        cli.error("checkpoint changed during read; stop collection before transforming")
    replays, quality = parse_dataset(raw, args.input.name, "Pokemon Showdown")
    if not replays or any(g.regulation != "M-D" for g in replays):
        cli.error("expected accepted M-D games")
    if args.output.exists():
        cli.error("output must not exist; use a new checkpoint directory")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    start = time.monotonic()
    spark = spark_session()
    try:
        with tempfile.TemporaryDirectory(dir=args.output.parent, prefix=".staging-") as tmp:
            staging = Path(tmp) / "lake"
            report = spark_build(spark, replays, cutoff, staging, benchmark=args.benchmark)
            meta = {"backend": "pyspark", "cutoff_utc": cutoff.isoformat(),
                    "input_sha256": input_sha, "source_manifest_sha256": manifest_sha,
                    "quality": dict(quality), "seconds_including_validation": round(time.monotonic()-start, 3),
                    **report}
            (staging / "manifest.json").write_text(json.dumps(meta, indent=2)+"\n")
            staging.rename(args.output)
            print(json.dumps(meta, indent=2))
    finally:
        spark.stop()


if __name__ == "__main__":
    main()
