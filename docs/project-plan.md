# Project plan

## Goal

Build a VGC practice and preparation assistant that generates a legal six-Pokémon team for a chosen regulation and recommends which four to bring against an opponent, including two leads and two reserves.

#Target MVP date: January 18, 2027. See [[Winter Break Plan]] for dated milestones, scope priorities, and cost guardrail.

## Non-goals for the first version

- Conversational LLM copilot or paid API credits.
- Real-time move recommendations.
- Assistance in competitions or matches that forbid it.
- Claiming that historically successful selections are proven optimal.

## Milestone 1: Data feasibility

- [x] Identify a small historical dataset.
- [x] Set up the project repository and exploration script.
- [x] Inspect the first raw JSON battle locally. Full dataset audit is still pending.
- [x] Generate and validate an exploratory opening-pair report from the sample.
- [x] Design a PostgreSQL schema and specify how events map to records.
- [x] Initialize an ephemeral PostgreSQL instance and pass schema integrity checks in GitHub Actions.
- [x] Implement and locally test the replay parser on the historical sample.
- [x] Verify the transactional loader and historical reconciliation on PostgreSQL (including a repeat load).
- [x] Measure preview, OTS, selection completeness, exact duplicates and regulation coverage in the historical sample.
- [x] Collect and parse a public M-D replay pilot (25 BO1, 25 BO3).
- [x] Verify a separate live M-D smoke sample in PostgreSQL, reconcile exact rows and confirm repeat-load idempotence.
- [x] Load the full private M-D checkpoint in isolated standalone PostgreSQL and reconcile exact values.
- [x] Implement and validate usage, lead pair, team composition and species matchup views.
- [x] Verify the full private M-D checkpoint with the normal Psycopg loader in temporary PostgreSQL.
- [ ] Initialize the developer's persistent local Docker database if needed.
- [ ] Expand current data across dates and evaluate semantic duplicates, representativeness and sampling bias.
- [x] Build preview-only Spark feature and label Parquet tables with a known-series chronological split.
- [x] Validate Spark report and Parquet parity with independent Python.
- [x] Implement private S3/Glue/Athena infrastructure and offline snapshot publishing/verification.
- [x] Deploy private S3, Glue database and Athena workgroup to the authorized AWS account after cost approval; verify security controls.
- [x] Publish the immutable snapshot, register its 10 tables and verify live Athena results.
- [x] Implement manually triggered local Airflow orchestration and fail-closed cloud opt-in.
- [x] Implement bounded, resumable local BO3 expansion with immutable checkpoints.
- [x] Evaluate transparent preview-only historical selection baselines on the initial checkpoint.
- [ ] Evaluate the expanded dataset, sampling bias and independent future test window before selecting a learned model.

Outputs: a working parser and a feasibility report with measured counts.

## Later milestones (proposed, subject to feasibility)

1. A reproducible ingestion and transformation pipeline.
2. Set analysis and regulation legality checks.
3. A team generator using data and constraints.
4. A lead and reserve recommender, evaluated against baselines.
5. A simple UI and deployment.

We will introduce cloud infrastructure and external dependencies only after validating the data and choosing the simplest suitable architecture.

See [[Home]] for current status, [[Data Sources]] for dataset provenance, and [[Session Log]] for development checkpoints.
