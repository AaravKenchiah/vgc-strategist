# VGC Strategist

A data engineering and data science project for competitive Pokémon VGC preparation.

## Post-battle review

The primary product is a retrospective Pokémon Showdown replay analyzer. Upload or select a completed replay, choose the player perspective, inspect reconstructed public turn states and observed review points, and optionally view historical win-probability estimates.

Implemented: local replay review CLI, turn-level public board snapshots, observational review points, and a chronological series-separated win-probability baseline. Team-preview analytics and the existing data lake remain reusable. A local browser upload interface and optional Champions mechanics scenario panel are implemented; a full mechanics simulator and validated alternative-move comparisons are planned. No live coaching, no paid LLM API, and no claim that a loss or probability swing proves a mistake.

```bash
python -m src.replay_review --input /path/to/replay.json --side p1
# Optional: train from a private M-D checkpoint and write a new private model.
python -m src.review_model --input data/raw/reg_md.json --model-out data/processed/review-model.json
python -m src.replay_review --input /path/to/replay.json --side p1 --model data/processed/review-model.json
```

The input can be a local Showdown downloaded HTML replay, JSON with a log field or a plain text replay log. Choose p1 or p2. The model is experimental, uses observed public state only, and is not an optimal-play engine. See [Replay Review](docs/Replay%20Review.md) for scope, evaluation and limitations.

## Milestone 1: Data feasibility

We are learning the replay format and testing whether historical VGC data supports our planned features. See [project plan](docs/project-plan.md) and [engineering decisions](docs/engineering-decisions.md).

## Local setup (macOS/Linux)

```bash
git clone https://github.com/AaravKenchiah/vgc-strategist.git
cd vgc-strategist
python3 -m venv .venv
source .venv/bin/activate
curl -fL https://huggingface.co/datasets/cameronangliss/vgc-battle-logs/resolve/main/logs_gen9championsvgc2026regmb.json -o data/raw/reg_mb.json
python src/explore.py
```

Use `python src/explore.py --full` to inspect the entire first battle log. The script uses only Python's standard library.

### Opening-pair feasibility report

With the historical M-B sample downloaded, run:

```bash
python -m unittest discover -s tests -v
python src/lead_pairs.py
```

The report writes `data/processed/lead_pairs.csv` with format, sorted lead species, appearances, wins and win percentage, and prints game-quality counts. The input and generated report stay out of Git. The report is descriptive, not a recommendation model; small samples and repeated best-of-three games can distort win rates. See [the feasibility notes](docs/Lead%20Pair%20Report.md).

### Local PostgreSQL (schema setup)

Install Docker with the Compose plugin first. From the repository root:

```bash
cp .env.example .env
# Edit .env and replace the example password with your own.
docker compose up -d --wait
docker compose exec -T postgres psql -U vgc -d vgc -v ON_ERROR_STOP=1 < tests/test_replay_schema.sql
```

The local database is named `vgc`, listens on localhost port 5433 by default, and uses the private password in `.env`. Inspect the schema with:

```bash
docker compose exec postgres psql -U vgc -d vgc -c '\dt vgc.*'
```

Stop the server with `docker compose down`; the data volume remains intact. The SQL migration is run only on first initialization of a fresh volume. Never delete a volume containing needed data. See [the replay schema design](docs/Replay%20Schema.md) for the relationships and validation rules. The [GitHub Actions workflow](.github/workflows/replay-schema.yml) runs both the Python suite and the PostgreSQL integration checks in an ephemeral Compose database. The schema, parser, loader, historical reconciliation, and idempotent rerun checks passed in CI. Your local database remains separate and persistent.

### Parse and load the historical replays

From the repository root, with the downloaded sample and PostgreSQL running:

```bash
python -m src.replay_parser
python -m pip install -r requirements.txt
python -m src.load_replays
```

The parser-only command prints aggregate counts without any database. For loading, the CLI prompts for your private PostgreSQL password if `PGPASSWORD` is not set; connection parameters default to the Compose database and can be overridden with standard PostgreSQL environment variables (`PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`). One transaction per game makes partial inserts roll back. A repeat of an exact replay is a no-op; conflicting battle IDs or known series games are reported and never overwritten. See [ETL feasibility](docs/ETL%20Feasibility.md) for the sample audit and limitations.

### Collect current Regulation M-D public replays

The current-format collector uses Pokémon Showdown’s documented replay search and replay JSON API. It stores public logs and a metadata manifest in the ignored `data/raw/` directory, with no player names in the manifest. Downloaded raw logs may contain public chat or names; keep them private and do not commit them.

```bash
python -m src.collect_replays --limit-per-format 25
python -m src.audit_collection
python -m src.verify_load --require-both-formats
```

The default collects up to 25 new replays from each M-D ladder format, with at least one second between completed API requests. Reruns skip existing replay IDs and can add older games through bounded timestamp pagination. Use `--format bo3` to collect best-of-three replays separately (e.g. `--limit-per-format 50`). The collector stops on access errors or rate limits and preserves finished records. The manifest includes format, replay-level rating when disclosed, timestamps and exact-log SHA-256. Raw logs and manifest are ignored by Git.

The verifier checks the private checkpoint against PostgreSQL across all six normalized tables and three derived views, including exact row reconciliation and a duplicate-only second load. It reports rejected inputs separately and does not overwrite conflicts. Use the same input filename and source attribution as the original load. No existing rows are deleted. The separate current-replay smoke workflow collects at most five public records per format and verifies the accepted rows in a disposable database; it does not upload raw logs or artifacts. The full private checkpoint has also been verified using a temporary PostgreSQL server; the developer's persistent Mac Compose database remains separate.

See [M-D Collection](docs/M-D%20Collection.md) for the pilot audit and caveats.

### Analytical reports

Fresh Compose databases apply both SQL migrations. For an existing local database, apply `sql/002_analytics_views.sql` with the following command, then export and verify reports:

```bash
docker compose exec -T postgres psql -U vgc -d vgc -v ON_ERROR_STOP=1 < sql/002_analytics_views.sql
python -m src.analytics --backend postgres --check-parity
```

Without a running database, `python -m src.analytics` generates the same four reports using an independent Python implementation. The CSVs are private ignored artifacts; each view preserves denominators, sample counts, regulation and format. See [Analytical Views](docs/Analytical%20Views.md) for the exact definitions, limitations, and optional offline PostgreSQL verification.

### Local PySpark and Parquet lake

Install Java 21 and optional Spark requirements, then generate a versioned lake:

```bash
python -m pip install -r requirements-spark.txt
SPARK_LOCAL_IP=127.0.0.1 python -m src.spark_lake --cutoff 2026-12-19 --output data/processed/lake-md --benchmark
```

Run after collection finishes. Spark writes separate team-preview features and observed-selection labels, grouped chronological BO3 splits, and two scopes of the four analytical reports. Parquet rows and report cells are validated against independent Python logic before publishing. The manifest records hashes, counts, and optional warm aggregation benchmarks. See [Spark Lake](docs/Spark%20Lake.md). Spark CI uses a synthetic fixture; the private snapshot is not published.

### Pre-turn review feature lake

```bash
SPARK_LOCAL_IP=127.0.0.1 python -m src.turn_lake --input data/raw/reg_md.json --cutoff 2026-12-19 --output data/processed/turn-lake-md
```

This independently versioned local Spark transform creates separate pre-turn feature and outcome label Parquet tables. It tracks observed stat stages, field effects, side effects and prior reveals without inferring unknown game mechanics or exposing player names. The 450-record checkpoint produced 6,314 turn-perspective rows in each table, with exact Python reference parity. See [Turn Lake](docs/Turn%20Lake.md) for the schema, validation and limitations. It is not yet integrated into Airflow or uploaded to AWS.

### Turn-level model comparison

Compare the five-feature logistic reference with extended logistic regression,
random forest and XGBoost on the private, series-separated turn lake:

```bash
python -m pip install -r requirements-models.txt
python -m src.compare_models --lake data/processed/turn-lake-md-450 --output data/processed/model-benchmark-md-450-v2
```

Use a fresh output directory when rerunning. The extended logistic model achieved
the lowest Brier score (0.18137); random forest achieved the highest
series-weighted turn accuracy (73.18%). See [Model Benchmark](docs/Model%20Benchmark.md)
for the split, probability metrics and limitations. These are exploratory
observed-state estimates, not causal move grades. No model weights are committed.

### Local replay review app

For Docker packaging, health checks and synthetic upload smoke (Jan 4 private staging), see [Staging Deployment](docs/Staging%20Deployment.md).

Run the loopback-only viewer (Python 3.12, no dependencies needed for timeline-only mode):

```bash
python3 -m src.review_web
```

Open http://127.0.0.1:8000. Upload a completed Showdown HTML, JSON or protocol log
and select your perspective. For the provisional probability model, export
the trusted local benchmark to a new private JSON file and start with it:

```bash
python -m src.review_inference --benchmark data/processed/model-benchmark-md-450-v2 --output data/processed/review-model-extended-v1.json
python3 -m src.review_web --model data/processed/review-model-extended-v1.json
```

The export uses the optional model requirements above; the server itself needs
only Python. Probabilities are exploratory and selected by format. The viewer
provides bounded conditional alternative examples, not legal-action lists,
move grades, or optimal-play recommendations. No replay uploads are saved.
See [Replay Interface](docs/Replay%20Interface.md) for limitations and tests.

For best-of-one ladder games, see [BO1 Model](docs/BO1%20Model.md). A
separate BO1 model can be loaded with `--bo1-model /path/to/model.json`;
the existing `--model` argument still selects the BO3 model. A model
must be evaluated on its own domain; no cross-format substitution.

The forest replay interface provides previous/play/next controls, a compact
turn coaching prompt and before/after estimates. Detailed analysis opens the
original chart, event evidence, mechanics and conditional comparisons.
Preview rosters show publicly recorded species, not inferred reserves.
With the optional pinned local calculator installed (`npm ci --prefix mechanics`),
start the server with `--mechanics`. A supported matched team import can supply
player stats, while alternative opponent builds remain explicitly hypothetical.
The paired comparison and opponent-build sensitivity calculations do not
change the fitted probability model or its estimates.

### Optional automatic sprite pack

If you have permission for the artwork, install the original
[Smogon sprite repository](https://github.com/smogon/sprites) once:

```bash
bash scripts/install_sprites.sh
python3 -m src.review_web --mechanics
```

The opt-in installer makes a shallow sparse checkout of the selected Gen 5
battle art and Gen 6/8 roster icons into ignored
`.local/smogon-sprites`. The repository's code license is separate
from the artwork rights; retain its attribution and obtain authorization
for your intended use. The loopback server indexes the local files on startup,
with no external requests during analysis. Opponents prefer front sprites,
your active Pokémon prefer back sprites, and preview rosters prefer mini
sprites. Exact species/form matching avoids unrelated base-form artwork.
Uncovered forms use a question-mark placeholder. A custom local checkout can be
selected with `--sprite-pack /path/to/sprites`.

Optional per-file overrides: expand Replay setup, then Optional local sprites.
Select PNG/WebP files you have permission to use, named for their exact species
or form (for example, `salamence.png`, `arcanine-hisui.png`, or
`salamence-mega.png`). The files stay in the current tab and are not uploaded
or saved. Importing another valid batch replaces the collection; Clear sprites
restores available pack artwork or the question-mark placeholder. Both active slots and preview roster use exact
form matching. No third-party sprite artwork is bundled.

### AWS data lake (deployed and verified)

The CloudFormation template and offline-first AWS publisher are ready in
`infra/aws-lake.json` and `src/aws_lake.py`. Run a local read-only plan:

```bash
python -m pip install -r requirements-aws.txt pyarrow==20.0.0
python -m src.aws_lake plan --lake data/processed/lake-md-350
```

The private Ohio stack is deployed. The initial 350-replay snapshot was published
(33 objects, 2,881,467 bytes), 10 Glue tables registered, and all 18 Athena
verification queries succeeded on December 25, 2026. Deployment and publication
require authorized non-root AWS credentials and cost approval. Follow
[AWS Lake](docs/AWS%20Lake.md) for change-set review, S3 publication, Glue
partition registration, Athena parity checks, and cleanup. No credentials or
raw datasets are committed.

### Local Airflow orchestration

The manually triggered six-stage DAG in `dags/vgc_replay_pipeline.py`
freezes a private checkpoint, optionally collects a bounded BO3 batch, audits
quality, transforms with Spark, validates the snapshot, and optionally publishes
and verifies it in AWS. Default runs are offline and skip both cloud tasks.
See [Airflow Pipeline](docs/Airflow%20Pipeline.md) for setup, configuration and tests.

### Project structure

- `data/raw/`: unchanged source files, excluded from Git.
- `data/processed/`: derived data, excluded from Git.
- `src/`: reusable source code.
- `sql/`: versioned PostgreSQL schema migrations.
- `compose.yaml`: local PostgreSQL container definition.
- `notebooks/`: exploratory analyses.
- `tests/`: automated checks as the parser develops.
- `docs/`: requirements and decision log.

## Data attribution

Initial source: [VGC-Bench battle logs](https://huggingface.co/datasets/cameronangliss/vgc-battle-logs), a research dataset derived from public Pokémon Showdown replays. The initial small Regulation M-B file contains 324 historical battles. This sample is not necessarily representative of current play. Source data is downloaded locally rather than redistributed here.

Pokémon and related names belong to their respective owners. This is an independent educational project, not affiliated with the official game or tournaments.

## Optional battle-mechanics review

Install Node.js and run `npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund`, then add `--mechanics` to the existing replay web launch command. See [Mechanics Review](docs/Mechanics%20Review.md) for assumptions, tests and limits.

## Optional Showdown team profiles

Paste or upload your single-team Showdown export, optionally save a browser-local named profile, then upload the completed replay JSON/HTML/log. Team imports validate against the chosen player’s preview and enable the local mechanics calculator. See [Team Profiles](docs/Team%20Profiles.md).
