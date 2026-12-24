# Spark lake transformations

## Run locally

Requires Python 3.12 and Java 21 (the versions validated locally and in CI).
Install the optional Spark dependencies in the project's existing virtual environment.

```bash
python -m pip install -r requirements-spark.txt
SPARK_LOCAL_IP=127.0.0.1 python -m src.spark_lake \
  --cutoff 2026-12-19 --output data/processed/lake-md --benchmark
VGC_TEST_SPARK=1 SPARK_LOCAL_IP=127.0.0.1 \
  python -m unittest discover -s tests -p test_spark_lake.py -v
```

Stop collection before transforming. Use a fresh output directory for each run.
The raw checkpoint and its manifest are validated, fingerprinted, and read without
overwriting the source. Output is staged and only published after all checks pass.

## Contracts and dependencies

- Raw JSON and manifest -> conservative Python replay parser -> side-grain
  structured Spark DataFrame -> grouped splits, native Spark aggregations and
  typed Parquet. Python is still the ingestion/parser layer, so its local
  in-memory limit remains; this is not yet cluster-scale ingestion.
- `features/` has one row per battle side, alphabetically canonical own and opponent
  preview teams and structures for disclosed sets (item, ability, nature, level,
  gender, moves). Missing attributes remain null or empty, with a disclosure flag.
  IDs, side, day, regulation, ladder and split are metadata, not model inputs.
- `labels/` has matching keys, unordered actual lead pair, observed reserves,
  selection completeness, and outcome. A partially observed reserve set is not a
  negative label for all other members.
- Both datasets are partitioned by regulation, ladder and split. Reports
  (`species_usage`, `lead_pair_performance`, `team_compositions`, `species_matchups`)
  are partitioned by regulation and format. Read the directories rather than
  individual partition files to retain partition columns.
- `descriptive/` covers all accepted data, while `train_only/` excludes holdout
  and ineligible games. Do not use descriptive win rates as model inputs.
  Training examples require out-of-fold or earlier-only historical aggregates;
  train-only tables alone are not sufficient to prevent within-training leakage.
- The Dec 19 UTC cutoff groups all observed games in a BO3 series together.
  Crossing series, unknown series and BO1 are excluded from modeling. The split
  cannot guarantee no reused players or teams, nor recover unobserved series
  games. Evaluate repeated compositions separately.
- Both feature/label round trips and every cell of all eight analytical outputs
  must match independent Python reference results. The manifest records counts,
  source digests, audit outcomes, cutoff and elapsed time. The optional benchmark
  compares warmed generation and collection of all four descriptive reports,
  excluding session startup, input parsing, validation and Parquet I/O.

This is local Spark, not a deployed Glue job. For small checkpoints the Python
reference is expected to be faster. Spark is introduced to demonstrate tested
distributed transformation patterns and interoperable columnar storage; measure
scaling before making any throughput claim. No AWS resources are created.

See [[Analytical Views]], [[M-D Collection]], and [[engineering-decisions]].
