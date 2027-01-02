# VGC Strategist

**Post-battle Pokémon VGC replay analysis, powered by a reproducible data platform, interpretable machine learning and a bounded mechanics engine.**

[**Try the interactive public demo**](https://aaravkenchiah.github.io/vgc-strategist/) · [Active development branch](https://github.com/AaravKenchiah/vgc-strategist/tree/setup/replay-data) · [Project roadmap](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/project-plan.md)

> **Repository navigation:** This default branch provides the project overview. The active implementation, tests and documentation are on `setup/replay-data`. Clone that branch to run the application.

VGC Strategist helps players review completed Pokémon Showdown battles: reconstruct the battle state, identify turning points, understand historical win-probability estimates, and explore supported alternative decisions under explicit assumptions. It is inspired by chess review tools, but it is **not** a real-time battle assistant or an optimal-move engine.

## What you can do

- Review a completed replay from either player's perspective using the interactive battlefield and turn timeline.
- Inspect before/after win probabilities and feature-group contributions when an authorized local model is loaded.
- Import a team export to supply known moves, items, abilities and stats; inspect type matchups, speed and damage scenarios.
- Compare supported move/target combinations under the same hypothetical opponent response. Hidden information and unsupported mechanics remain uncertain.
- Explore the public demo's six-turn synthetic example, including conditional opening-decision comparisons for both perspectives.

The **public demo is synthetic-only**. It does not accept real uploads, serve private model weights, or redistribute Pokémon sprite artwork. The full application runs locally or in authenticated private staging.

## Architecture

```mermaid
flowchart TD
    A[Completed Showdown replays] --> B[Python parsing, validation and deduplication]
    B --> C[(PostgreSQL relational schema)]
    B --> D[Private immutable checkpoints]
    D --> E[Airflow orchestration]
    E --> F[PySpark feature engineering]
    F --> G[Partitioned Parquet]
    G --> H[Validated S3 snapshots]
    H --> I[AWS Glue and Athena]
    G --> J[Separate features and outcome labels]
    J --> K[Chronological, series-aware ML evaluation]
    K --> L[Portable win-probability models]
    A --> M[Python replay review service]
    L --> M
    N[Node.js mechanics and pinned damage calculator] --> M
    M --> O[Interactive JavaScript replay UI]
```

The PostgreSQL loading and Spark/lake paths are independently validated. Airflow orchestrates a six-stage pipeline with explicit quality gates and optional cloud publication. The optional turn-level lake is private and separate from the original AWS snapshot.

## Engineering results

| Component | Verified result |
| --- | --- |
| Replay ingestion | 440 accepted of 450 collected records (97.8% acceptance), including 415 BO3 games |
| PostgreSQL | Transactional loading, schema verification and a duplicate-only rerun of the 343-record initial accepted checkpoint |
| Feature engineering | 3,157 physical battle turns; 6,314 player-oriented feature rows and 6,314 separately stored outcome labels |
| Cloud data lake | Initial 343 accepted replay records published to S3; 33 objects, 10 Glue tables, 18 successful Athena SQL checks |
| Quality and testing | Latest reviewed source regression (Jan 1, 2027): 379 JavaScript and 256 Python tests passed; 15 optional skips; zero repository-audit flags |
| Product | Public synthetic demo and authenticated private staging; browser-tested desktop and narrow viewport playback |

These are checkpoint-specific measurements, not a claim that the expanded local dataset has all been published to AWS. See [ETL feasibility](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/ETL%20Feasibility.md), [Spark lake](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Spark%20Lake.md), [AWS data lake](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/AWS%20Lake.md) and [Airflow pipeline](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Airflow%20Pipeline.md).

## Machine learning

The current replay-review model uses regularized logistic regression over 45 features derived from public pre-turn battle state. The winner and future events are excluded. BO1 and BO3 use separate models; the BO3 historical holdout is chronological and separates known series.

| Historical BO3 model | Accuracy | Brier score ↓ |
| --- | ---: | ---: |
| 50% baseline | 50.00% | 0.25000 |
| Extended logistic regression | 72.24% | 0.18137 |
| Random forest | 73.18% | 0.18535 |
| XGBoost | 71.28% | 0.18492 |

Logistic regression is the provisional choice because it delivered the best Brier score and log loss among these tested models and supports interpretable contributions. The separate BO1 pilot reached 71.24% historical holdout accuracy.

These are exploratory **observed-state** results, not independent final evaluation, pregame prediction accuracy, causal move grades or proof that an alternative is better. A frozen, prospective evaluation remains separate and is scheduled for January 12, 2027 UTC or later, conditional on the collection and validation requirements.

Read [Model benchmark](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Model%20Benchmark.md), [BO1 model](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/BO1%20Model.md) and [prospective evaluation](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Fresh%20Holdout.md).

## Run locally

Requires Python 3.12 and Node.js for the optional mechanics calculator. No paid AI API key is needed.

```bash
git clone --branch setup/replay-data https://github.com/AaravKenchiah/vgc-strategist.git
cd vgc-strategist
npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund
python3 -m src.review_web --mechanics
```

Open **http://127.0.0.1:8000**. Select the bundled example or upload a completed Showdown HTML, JSON or plain-text replay. Timeline-only mode can run without Node by omitting `--mechanics`.

Optional, authorized locally generated probability models can be loaded with:

```bash
python3 -m src.review_web --mechanics \
  --model /path/to/bo3-model.json \
  --bo1-model /path/to/bo1-model.json
```

Model artifacts and private replay datasets are not included in the repository. Consult [replay interface](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Replay%20Interface.md), [mechanics review](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Mechanics%20Review.md) and [team profiles](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Team%20Profiles.md) for supported formats and limitations.

### Tests and additional setup

```bash
node --test mechanics/*.test.cjs tests/test_review_frontend.js
python3 -m unittest discover -s tests -v
python3 -m src.audit_public_repo
```

Optional Spark, PostgreSQL, browser and model checks require the environments described in the documentation.

| Area | Documentation |
| --- | --- |
| Project plan and design | [Documentation index](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Home.md) · [Engineering decisions](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/engineering-decisions.md) |
| Data collection and storage | [M-D collection](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/M-D%20Collection.md) · [PostgreSQL schema](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Replay%20Schema.md) · [Analytical views](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Analytical%20Views.md) |
| Data transformation | [Spark lake](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Spark%20Lake.md) · [Turn lake](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Turn%20Lake.md) · [Airflow](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Airflow%20Pipeline.md) |
| Mechanics and simulations | [Joint action scenarios](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Joint%20Action%20Scenarios.md) · [Decision coverage audit](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Decision%20Coverage%20Audit.md) |
| Deployment and QA | [Staging runbook](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Staging%20Deployment.md) · [Public demo build](https://github.com/AaravKenchiah/vgc-strategist/blob/setup/replay-data/docs/Public%20Demo.md) |

## Project status

The data platform, replay visualization and provisional probability models are implemented. The immediate focus is expanding verified mechanics coverage, improving conditional comparison coverage, refining the coaching interface and validating the MVP. Reliable best-move rankings, comprehensive move grading and automatic causal explanations remain out of scope until independently supported.

## Data and attribution

The initial feasibility sample comes from [VGC-Bench battle logs](https://huggingface.co/datasets/cameronangliss/vgc-battle-logs); current-format collection uses public Pokémon Showdown replays. Publicly uploaded games are not necessarily representative of all competitive play. Private raw logs, model files, credentials, and restricted artwork are excluded from Git.

This is an independent educational project, not affiliated with Pokémon, Pokémon Showdown, Nintendo or official tournaments. Pokémon and related names belong to their respective owners. Artwork is optional and must be authorized for the intended use.
