# Local Airflow pipeline

## Decision

Use Airflow 3.4.1 (Python 3.12, Java 21) to orchestrate the existing modules,
not to replace ingestion, Spark, the independent Python oracle, or the AWS
publisher. A cron script is simpler, but Airflow exposes task state,
dependencies, retries and per-run configuration. A managed scheduler adds
unnecessary cost; this is a manually triggered local DAG with one active run.
The existing PostgreSQL analytical path remains optional and independently
validated; the lake pipeline does not require a persistent PostgreSQL service.
SQLite is used only for disposable local Airflow metadata, never as the
project's analytical database or a production Airflow backend.

## Task topology

`freeze_checkpoint → audit_replays → transform_spark → validate_snapshot → publish_snapshot → verify_athena`

- Freeze a copy of both raw replay files into a private run directory; optionally
  collect up to 25 additional public BO3 replays across at most five search
  pages, with a two-second request delay. No automatic retries for network
  access or throttle failures. A failed collect does not commit a partial
  checkpoint. A successful freeze is reused on task retry, not re-collected.
- Audit accepts current M-D only, quarantines parser rejects, requires at least
  90% acceptance and at least one known-series game in each time partition.
  These are engineering quality gates, not proof of representative sampling.
- Spark transforms into a run-specific immutable lake. One automatic retry for
  this local task; existing committed output is checked rather than overwritten.
- The independent Python/Parquet validator checks exact local feature/label and
  report values, counts, schemas, checksums and size limits.
- An optional local-only `build_turn_lake` branch starts after preview snapshot validation when `turn_lake=true`. It runs the existing separate pre-turn Spark transform from the same frozen checkpoint, writes `turn-lake/`, then independently reads both Parquet tables with PyArrow and compares every row to the Python source oracle, partition contracts, schema columns, and manifest. A retry revalidates existing output rather than replacing it. Its receipt is `validated-turn-lake.json`. No turn-level data is sent to AWS, and this branch does not retrain a model.
- Cloud tasks are skipped by default. Only an explicit `cloud_publish=true`
  and a named local `VGC_AWS_PROFILE` allow the existing publisher. The publisher
  rechecks stack privacy and workgroup limits. No automatic cloud retries;
  a successful local receipt prevents duplicate stage calls, but interruption
  after AWS completes and before its receipt may require deliberate retry.
  Repeat uploads and catalog registration are immutable; reissued Athena
  queries can incur additional cost.

A run is isolated under ignored `data/processed/pipeline-runs/<run-key>/`.
The source checkpoint is never overwritten. Review `audit.json`,
`validated.json` and the new raw and Parquet files. Use the frozen raw checkpoint
from a successful prior run as the source for the next collection batch;
otherwise a run starting from the original source may collect overlapping
records. Only manually promote a reviewed checkpoint. The optional turn lake is independent of the cloud branch; cloud approval does not depend on or upload its tables. Different Spark execution
bytes can generate different snapshot IDs even if logical data is unchanged.

## Local setup

Run from the repository root with Python 3.12 and Java 21 installed. A separate
virtualenv prevents Airflow's dependencies from changing the development env.
Use Airflow's version-matched constraints on initial install; then install the
project dependencies and check compatibility.

```bash
python3.12 -m venv .venv-airflow
source .venv-airflow/bin/activate
python -m pip install -r requirements-airflow.txt --constraint https://raw.githubusercontent.com/apache/airflow/constraints-3.4.1/constraints-3.12.txt
python -m pip install -r requirements-spark.txt
python -m pip check
export AIRFLOW_HOME="$PWD/.airflow"
export AIRFLOW__CORE__DAGS_FOLDER="$PWD/dags"
export AIRFLOW__CORE__LOAD_EXAMPLES=false
export AIRFLOW__CORE__DAG_RUN_CONF_OVERRIDES_PARAMS=true
export PYTHONPATH="$PWD"
export SPARK_LOCAL_IP=127.0.0.1
airflow db migrate
python dags/vgc_replay_pipeline.py
```

The default test run reads `data/raw/reg_md.json` and its manifest with cutoff
2026-12-19 UTC. It does not call Showdown, publish or execute Athena queries.
Use `dag.test(run_conf=...)` to override the source, cutoff, collection limit
and optional positive Unix epoch `before` cursor. For example:

```bash
python -c 'from dags.vgc_replay_pipeline import vgc_dag; vgc_dag.test(run_conf={"collect_limit": 25, "cloud_publish": False})'
```

To opt into the pre-turn lake without cloud publishing:

```bash
python -c 'from dags.vgc_replay_pipeline import vgc_dag; vgc_dag.test(run_conf={"turn_lake": True, "collect_limit": 0, "cloud_publish": False})'
```

Only after deliberate cost review and named non-root AWS CLI login, install
`requirements-aws.txt`, set `VGC_AWS_PROFILE=vgc` locally, and explicitly pass
`cloud_publish: True` in that run's configuration. No scheduler or service is
automatically started, and the DAG is never on a recurring schedule by default.
Do not run both an Airflow task and a manual publisher against the same local
checkpoint concurrently. Treat task logs and local metadata as private.

See [Airflow local testing](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/debug.html)
and [Airflow prerequisites](https://airflow.apache.org/docs/apache-airflow/stable/installation/prerequisites.html).

## Checks

Unit tests exercise authorization, failed-collection isolation, checkpoint
immutability, quality gates, run configuration and cloud stage receipts. CI
uses two synthetic M-D games, real Airflow and real local Spark; the opt-in smoke requires
five successful local tasks and two skipped AWS tasks. With the turn lake flag false, its task is skipped. The offline default
can be demonstrated without a live replay source or cloud credentials. On
December 25 the actual Airflow DAG ran on all 350 collected replays in 33.87 s:
four local tasks succeeded and both cloud tasks were skipped. The validated
output contained 343 accepted games, 686 feature/label rows each and the same
eight report counts as the first cloud snapshot. New Parquet bytes are private
and have not been uploaded. No source requests or new AWS queries were issued.

The optional branch passed an actual `dag.test` on two synthetic M-D BO3
games: five local tasks succeeded, both cloud tasks skipped, 12 turn-side
feature rows and 12 matching label rows independently checked (six in each
time partition). The additional branch was not enabled in the original cloud
publication and remains disabled by default.


The full existing private 350-replay source also passed the opt-in DAG run
in approximately 70 seconds: five local tasks succeeded; both AWS tasks
skipped. Independently verified 4,948 feature and 4,948 label rows, with
3,222 train, 1,398 exploratory holdout and 328 excluded rows. No new
collection, cloud registration or query.
