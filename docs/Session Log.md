---
title: Session Log
tags:
  - vgc
  - development
updated: 2026-12-31
---

# Session Log

## 2026-12-22 | Setup and initial inspection

### Completed

- Initialized the GitHub repository with a README, ignore rules, folders, exploration script, project plan, and decision log.
- Cloned the project into the development workspace.
- Created a Python 3.12 virtual environment.
- Downloaded the 324-battle historical M-B JSON sample.
- Ran `src/explore.py` successfully against the real dataset; the working tree was clean afterward.
- Confirmed the first battle contains team previews, OTS, leads, revealed backline and outcome.
- Identified M-D as the active target regulation, distinct from our parser test sample.
- Established this Obsidian-compatible documentation vault.

### Decisions

- Local-first before paid cloud infrastructure.
- No paid LLM API; prioritize team generation and matchup selection.
- Target a complete data pipeline, statistical recommendation system and tested software application.
- Keep durable project context in Git-backed Markdown notes.

### Next session

1. Read [[Home]], [[Replay Format]], and [[engineering-decisions]].
2. Review the raw sample and agree on the structured schema.
3. Implement a small parser with tests only after the design is agreed.
4. Audit dataset completeness and investigate current M-D data access.

> [!note] Status
> No replay parser, recommendation model, cloud pipeline or frontend has been implemented yet. The next technical decision is the schema.

## 2026-12-22 | Setup branch and opening-pair baseline

### Completed

- Created the development branch `setup/replay-data`.
- Implemented the narrow exploratory opening-pair report in `src/lead_pairs.py` and seven synthetic tests.
- All seven tests passed. The real sample produced 324 included games, 648 side observations, 324 wins and 329 distinct format/pair combinations.
- The generated CSV is at `data/processed/lead_pairs.csv` and remains ignored by Git.
- Recorded the reproducible command, quality checks and limitations in [[Lead Pair Report]].

### Next session

- Discuss and agree on the full replay schema, especially battle and series identifiers, player-side grain, preview members, OTS, confirmed selection and unknown reserves.
- Implement a general replay parser after the schema is agreed.
- Audit completeness, semantic duplicates, BO3 series and current M-D data sources before introducing models.

## 2026-12-22 | PostgreSQL schema design checkpoint

### Completed

- Developer selected PostgreSQL rather than SQLite for direct relational database experience.
- Verified remote main still matches the locally tracked baseline before editing.
- Designed six related tables plus side-outcome, selection-coverage and member-status views, with the migration in `sql/001_replay_schema.sql`.
- Added local PostgreSQL 16 Compose configuration, an example environment file, and rollback-only SQL integrity checks.
- Audited sample evidence for the schema: 648 six-member previews, 648 distinct per-side OTS payloads (664 events total; all pre-start), 62 games with recognized BO3 markers across 35 series.
- Existing Python tests passed (7/7). Verified that environment secrets and data outputs are ignored by Git.
- Live PostgreSQL validation is pending: Docker and PostgreSQL binaries are not installed in this workspace. The database has not been started and no real replays have been loaded.

### Next session

1. Review [[Replay Schema]], including how a complete selection differs from a partial selection.
2. Initialize the PostgreSQL container on a machine with Docker and execute the SQL checks documented in the README.
3. Implement the replay parser and transactional PostgreSQL loader after schema review.
4. Continue dataset completeness and leakage audits before selecting model features.

## 2026-12-22 | GitHub synchronization and PostgreSQL CI validation

- Published the setup branch via GitHub's API; direct Git transport remained blocked by a certificate error. All six original commit trees were checked against local trees, though the remote commits have different hashes.
- Added an automated workflow using the existing Docker Compose setup, with an ephemeral database and cleanup.
- GitHub Actions run [51221020213](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51221020213) passed: seven Python tests, PostgreSQL 16 startup and all schema SQL integrity checks.
- The PostgreSQL validation blocker is resolved. The runner's database was removed; a persistent database has not been started on the developer's Mac.
- Next: implement the replay parser and PostgreSQL loader in small tested commits, then audit the historical sample.

## 2026-12-22 | Replay parsing and transactional ingestion

- Implemented the replay parser, normalized row mapping, and Psycopg per-game transactional loader with an exact-log deduplication policy.
- Local audit accepted all 324 M-B games: 648 sides, 3,888 preview members, 3,888 matched sets, 15,534 moves, 2,447 observed selections, 536 complete sides and 112 partial sides.
- [GitHub Actions run 51222486853](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51222486853) passed all 23 Python tests (including three PostgreSQL integration tests), existing SQL integrity checks, historical sample checksum validation, PostgreSQL row reconciliation and a duplicate-safe rerun. The first load inserted 324 games and the second load skipped all 324.
- Data is excluded from Git; the CI database was disposable. A persistent local database has not yet been initialized.
- Next: assess representativeness and current M-D data availability, then plan leakage-safe feature extraction and prediction baselines. See [[ETL Feasibility]].

## 2026-12-22 | Live Regulation M-D collection pilot

- Confirmed public M-D BO1 and BO3 API formats and implemented a bounded, resumable collector with separate raw and metadata files, kept out of Git.
- Directly collected 25 BO1 and 25 BO3 games (50 total); all parsed successfully, with 600 previews, 312 disclosed sets, 1,248 moves and 382 observed selections. There were 84 complete and 16 partial sides, 33 rated replay records, and 13 known BO3 series.
- BO3 had complete OTS on all 50 sides, compared with 2 of 50 BO1 sides; preserve this distinction for future analyses.
- Local tests: 26 passed, three PostgreSQL integration tests skipped pending CI. The M-D dataset is saved privately, not committed or loaded into a persistent database.
- Next: expand BO3 collection in bounded batches across dates, audit series leakage and validate M-D ingestion. See [[M-D Collection]].

## 2026-12-22 | Multi-date expansion and winter break roadmap

- Expanded the live M-D archive snapshot to 125 records across four UTC dates; 124 accepted, 99 BO3 and 25 BO1. One incomplete opening was rejected. A transient collection failure was recovered from existing checkpoints at a slower request rate.
- Added series and temporal audit with synthetic tests. Candidate time split: 50 train and 49 holdout BO3 games across 25 and 26 disjoint series; four species compositions and seven disclosed signatures overlap. Record repeated-team evaluation separately.
- Local tests: 30 passed, three PostgreSQL integration tests skipped; M-D has not yet been loaded into a persistent database.
- Set January 18, 2027 MVP deadline; approved a gross monthly AWS billing budget of $10 with actual alerts at $5, $8, $10. AWS budget configuration remains unconfirmed; no cloud services provisioned.
- Next: verify M-D PostgreSQL load, expand BO3 collection in bounded batches, build leakage-safe features. See [[M-D Collection]] and [[Winter Break Plan]].

## 2026-12-22 | Current-format ingestion verification and additional sampling

- Developer confirmed account budget creation; no VGC AWS resources have been provisioned.
- Added `src.verify_load` for exact row reconciliation across six tables and three views, scoped to input IDs, with a duplicate-only second load; added synthetic coverage and corruption detection tests.
- [Schema CI run 51232855581](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51232855581) passed the 35-test suite including four live PostgreSQL integration tests, schema checks and historical load. [M-D smoke CI run 51232855680](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51232855680) fetched and accepted five BO1 and five BO3 games, inserted ten, verified all row values, and skipped all ten on repeat. Both used temporary PostgreSQL; no raw logs were published. Mask ephemeral database passwords in future CI logs.
- Expanded the private checkpoint by 50 BO3 games over two more upload dates: 175 collected, 174 accepted, 149 accepted BO3, 76 distinct series and six UTC dates. Candidate split: 100 train and 49 holdout BO3 games; no known series overlap. Six team compositions and 12 disclosed signatures repeat across train/holdout.
- Next: run full private snapshot verification against persistent local Compose PostgreSQL, continue bounded BO3 sampling and prepare preview-only feature tables.

## 2026-12-22 | Full offline PostgreSQL load and analytical layer

- Added four analytical views and a side-grain helper via migration 002, plus independent Python reference/export and exact parity checks. All 39 tests passed in [schema CI](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51240488662), including live PostgreSQL integration. [Current replay CI](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51240488648) passed both normal loader reconciliation and SQL/Python report parity on a live ten-game sample.
- Expanded collection by 75 BO3 replays: 250 raw, 246 accepted, 221 valid BO3, 111 series, nine upload dates. Three newly rejected identity replacements remain excluded. Time split: 124 train / 97 holdout BO3 games, no known series overlap; 14 shared compositions and 16 shared disclosed signatures.
- Socket creation is forbidden in the workspace; used an isolated PostgreSQL 16.2 standalone backend with no network listener. Full previous checkpoint load inserted 174, then incremental load added 72, repeat inserted zero. Exact values reconciled across all six tables and three views; four analytic reports matched independent Python cell values. Added repeatable offline validation helper; no production dependencies or AWS resources added. Full normal Docker/Psycopg load on the Mac remains pending.
- Four aggregate reports produced 3,631 rows total; see [[Analytical Views]]. Next: review unsupported identity replacement cases, expand BO3 coverage, implement time/series-safe feature generation and train-only baselines.

## 2026-12-24 | Spark lake, expanded checkpoint and live database validation

- Collected 100 additional BO3 games across four upload dates; 350 raw, 343 accepted (318 BO3 and 25 BO1), 163 known BO3 series, 13 UTC dates. Seven rejected records remain quarantined, including three Hisuian Zoroark Illusion replacements. All 636 accepted BO3 sides have complete OTS. No existing source rows overwritten.
- Ran the normal Psycopg loader against temporary PostgreSQL 16.2: 343 inserted, 343 duplicates on repeat, exact reconciliation across six tables and three views. All four SQL reports matched Python. Server stopped and temporary data removed; persistent Mac Docker database remains separate.
- Implemented preview-only features and separate selection/outcome labels, grouped chronological series splits, and local PySpark Parquet ETL. Ran actual Spark on all 343 accepted games: 442 train, 194 holdout, 50 excluded sides; every feature, label and report row verified against Python. The descriptive reports contain 171 species usage, 250 lead pairs, 198 team compositions, 3,607 directed matchups; train-only reports contain 94, 164, 118 and 2,039 rows respectively. Warm median Python 0.054511 s versus Spark 1.690444 s; full verified Spark execution including benchmark 39.355 s. Spark is not faster on this sample.
- [Schema CI](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51677139008) and [Spark CI](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51677139072) passed. Private raw/manifest versions advanced without publishing raw data. The generated lake is excluded from version control.
- Next: continue bounded sampling toward 1,000 accepted BO3; configure a private S3/Glue/Athena lake after reviewing costs and least-privilege access. Build baseline recommendation evaluation without holdout leakage; reused teams and incomplete series remain limitations. No AWS resources provisioned; January 18 target unchanged.

## 2026-12-24 | AWS lake offline foundation

- Prepared CloudFormation for private S3, Glue database and an Athena workgroup
  with 100 MiB scan cutoff, encrypted results and seven-day result expiry.
- Added offline plan and optional boto3 publisher with exact local Python
  parity, conditional immutable uploads, explicit partition registration and
  Athena verification. Current 350-replay plan passed: 33 objects, 2,881,467
  bytes, 10 tables. Raw/Parquet files remain private.
- Six offline AWS contract tests passed using synthetic Parquet and SDK stubs;
  no live AWS credentials or resources were used. Deploy via a reviewed
  change set after budget confirmation and authenticated non-root access.
- Next: connect AWS Data Analytics or use a named temporary CLI profile;
  execute stack deployment, publish and verify live Athena queries.

## AWS deployment access preparation

- Authenticated read-only preflight confirmed the project stack, Glue database and Athena workgroup did not yet exist. The initial identity was root, so did not provision lake resources under it.
- Prepared a deterministic private bucket name, scoped deployment IAM policy template and named change-set workflow. CloudFormation static lint passed and AWS IAM Access Analyzer reported no policy findings.
- Set up a dedicated project identity with the scoped managed policy and temporary console OAuth sign-in policy. Verified no access keys or console password existed; the developer must configure sign-in and MFA privately before actual deployment.
- Seven offline AWS tests passed. Live stack creation, object upload, catalog registration and Athena parity remain pending. No cloud data services provisioned.

## 2026-12-25 | Live AWS infrastructure deployment

- Confirmed dedicated non-root deployment identity after adding AWS's MCP-specific OAuth policy. Reviewed the validated CloudFormation change set: four additions and no modifications or deletions of unrelated resources.
- Executed the change set after the approved cost exception. Stack reached CREATE_COMPLETE in Ohio. Live APIs confirmed private S3 policy, all four public access blocks, SSE-S3, bucket-owner-enforced ownership, result expiration after seven days, incomplete multipart expiry after one day, Glue database and enforced Athena 100 MiB scan cutoff with encrypted results.
- Snapshot prefix is empty. Local plan passed again: 33 objects, 2,881,467 bytes, 10 intended tables. Direct S3 endpoint DNS resolution failed in the development workspace; no data uploaded, no tables registered, and no Athena queries issued. No always-on compute provisioned.
- Next: publish the validated private snapshot using the authenticated named CLI profile from a machine with S3 connectivity, register Glue partitions and run live Athena verification. Do not recreate the stack.

## 2026-12-25 | Initial AWS snapshot published and validated

- The developer authenticated on a Mac using temporary browser-based credentials for the dedicated IAM identity. The isolated Python 3.12 environment installed boto3 with CRT and PyArrow 20; the exact snapshot validation passed before publication. The Mac upload resolved the workspace's S3 network limitation.
- The publisher completed 33 immutable objects (2,881,467 bytes) and 10 external Glue tables; independent AWS API reads confirmed all counts. The developer reported the verified success marker from the publisher, meaning per-partition row counts and all eight report datasets matched the local validated Parquet reference.
- Independent Athena API inspection confirmed all 18 recorded queries SUCCEEDED (10 partition counts and eight report queries), 64,726 total bytes scanned, not billed bytes. Feature and label cloud validation covers counts, not all nested values. No additional verification queries or always-on resources were launched in this session.
- Next: build reproducible local orchestration, collect more bounded BO3 samples, and evaluate leakage-safe lead/selection baselines. Keep later snapshots immutable and continue budget monitoring.

## 2026-12-25 | Local Airflow orchestration

- Implemented an explicit six-stage, manual DAG with immutable run-local raw checkpoints, optional capped BO3 collection, 90% acceptance and temporal-partition gates, Spark transform, independent snapshot validation, and separately guarded AWS publication/verification. External calls disabled by default, no automatic network/cloud retries, no managed scheduler.
- Installed actual Airflow 3.4.1 with official constraints in an isolated Python 3.12 environment, plus Spark 4.0.1 and PyArrow 20. Dependency check passed. Created the local metadata database and verified the task graph.
- Ran the actual DAG on 350 collected replays: 343 accepted, 221 training and 97 holdout BO3 games; 686 feature rows, 686 label rows and all eight analytical reports matched the validated local reference. Airflow reported SUCCESS in 33.87 s (four successful local tasks, two skipped AWS tasks). The original checkpoint and deployed lake were unchanged.
- Local Python suite: 55 tests, 49 passed and six optional integration tests skipped; a separate full Spark run and actual Airflow run passed. Added a real DAG synthetic smoke workflow with no credentials, network collection or cloud queries.
- Next: expand the private BO3 dataset across dates through bounded manual DAG runs, then evaluate simple lead and reserve prediction baselines on the chronological group split.

## 2026-12-25 | Resumable expansion and first choice prediction benchmark

- Implemented capped serial collection via the existing freeze and audit contracts. Each successful batch has a private receipt and a recoverable two-file ZIP; the original snapshot is never overwritten. No cloud calls are made. Tested successful resume, target stopping, zero-growth stopping, and failure preservation.
- Evaluated three preview-only baselines on the verified 318-BO3 checkpoint. Used 442 training sides and 194 holdout sides (166 complete joint labels), across 49 holdout series. The context model matched the observed lead pair in its top three suggestions on 39.7% of sides (random 20.0%); joint top three 15.1% (random 3.3%). Exact joint top one remains 6.0%. Results are historical choice prediction, not winning advice; unseen-team accuracy is weak. Fixed heuristic smoothing was not tuned on holdout.
- Python suite: 61 tests, 55 passed and six optional integration tests skipped. New tests validate candidate legality, holdout independence, outcome independence, incomplete labels, and series leakage checks. Continue collecting and evaluate a final independent test window before tuning.

## 2026-12-25 | Four live batches and expanded local validation

- Although direct DNS lookup had failed, the normal Showdown HTTP client successfully collected four capped batches (100 new raw BO3, 97 newly accepted); no throttling retry or cloud writes. Local checkpoint: 450 raw, 440 accepted, 415 accepted BO3 across 219 series and 17 UTC dates. Original checkpoint kept intact, latest private raw/manifest ZIP preserved. Time partitions: 268 train BO3 games, 147 holdout, no crossing series. Ten raw rejects quarantined; overall acceptance 97.8%.
- Actual Airflow DAG ran on the expanded checkpoint in 38.27 s, SUCCESS with local stages complete and AWS stages skipped. Independent offline validation confirmed 33 objects, 3,662,625 bytes, 880 feature rows and 880 label rows, and exact values in all eight analytical reports. The expanded lake is local only; the previously verified AWS snapshot and PostgreSQL checkpoint are unchanged.
- Re-evaluated all three unchanged baselines: 536 training sides, 294 holdout sides, 250 complete holdout joint labels. Context lead top-one 17.0%, top-three 40.1%, joint top-one 7.2% and top-three 16.8%; pair lead top-three 41.2%. Random expectations 6.7%, 20%, 1.1% and 3.3%, respectively. This is exploratory choice prediction, not optimal play. CI replay schema and real Airflow smoke passed on the expansion implementation commit.
- Next: resume the private checkpoint toward 1,000 accepted BO3 games, revisit source/selection bias, preserve a future independent evaluation window, and only then consider a more sophisticated model and separately reviewed AWS snapshot publication.

## 2026-12-25 | Product pivot: post-battle replay review

- Switched primary goal to a retrospective Showdown replay analyzer. Team generation deferred; data platform, preview analysis and historical selection baseline preserved. Revised January 18 MVP around a working upload/review interface and credible evidence rather than reliable optimal-play grades.
- Implemented local replay review CLI, public visibility handling, observed start/end board snapshots, move/HP/status/form/entry/faint signals, perspective and review opportunities. It deliberately omits names/chat/nicknames, does not infer unknown sets, and does not grade misplays. Reviewed all 440 existing accepted records (3,157 turns in one orientation).
- Implemented five-feature public-board logistic model with fixed regularization, exclusive chronological known-series groups and equal-series weights. On 147 BO3 holdout games (78 series, 1,053 turn starts), series-weighted turn accuracy 71.9%, Brier 0.2040, log loss 0.5950; coin flip 50%, faint-only 66.2%. Training 268 games/141 series. These are exploratory post-start winner predictions, not validated misplay or causal scores. Private model saved locally, no cloud writes.
- Python test suite: 67 tests, 61 passed, six optional integration tests skipped. New tests cover public visibility, privacy, timeline, incomplete/unsupported log rejection, future-event invariance, symmetric features and model annotation.
- Next: local replay upload UI; turn-feature Parquet/label split; later independent evaluation and mechanics-backed alternative scoring.

## 2026-12-25 | Rich turn-level feature engineering

- Extended review timeline with observed stat stages, weather, terrain, supported field/side conditions, prior move counts, revealed item/ability names and observed Mega use. Handles stage clipping/reset, Baton Pass and explicit boost transfers; no hidden stat, exact speed/damage, legal action or causal move rating claims. All 440 accepted logs still reviewed.
- Built distinct private turn-feature and outcome-label lake using native Spark expressions (14 derived numeric differences, 40 feature-table columns including metadata/context), grouped series partitions and atomic output. Actual full local Spark build passed in 27.375 s: 6,314 feature and 6,314 label rows (3,157 physical logged turns, two perspectives), 3,880 train, 2,106 holdout, 328 excluded; 321,228 Parquet data bytes. All values matched Python reference, and independent PyArrow read passed key/partition and symmetry checks.
- Tests: 71 discovered, 64 passed and seven optional integration tests skipped in default Python run. Dedicated real Spark turn-lake test also passed (four tests, including three ordinary tests). Extended Spark CI workflow to run the synthetic turn round-trip test. Reused the fixed cutoff, no final independent test added yet. No new data collected or AWS resources changed; previous model and deployed lake unchanged.
- Next: fit and compare richer logistic regression, random forest and XGBoost using series-aware train/holdout and calibration checks, then incorporate turn transform in local orchestration and replay upload UI.

## 2026-12-25 | Fixed win-probability model comparison

- Trained three fixed 45-input models on the validated private turn lake and reproduced the original logistic baseline. Train: 1,940 physical turns, 268 games, 141 series. Holdout: 1,053 turns, 147 games, 78 series. Mirrored training, complementary predictions, one orientation per evaluation turn and equal series weights. No new data or cloud writes.
- Original logistic 71.91% / 0.20400 Brier / 0.59500 log loss; extended logistic 72.24% / 0.18137 / 0.54269; forest 73.18% / 0.18535 / 0.55008; XGBoost 71.28% / 0.18492 / 0.54572. Extended logistic reduced Brier 11.1% relative to original and is the provisional probability UI candidate. Coarse calibration and grouped bootstrap results are in [[Model Benchmark]]. This is an exploratory reused holdout, not final validation.
- Default Python suite: 75 discovered, 67 passed, eight optional skips. Dedicated model suite: all four tests passed, including real synthetic fit and symmetry checks; pip check passed. Added dedicated CI workflow. Local model artifacts and report saved outside Git. Next: replay upload UI, probability timeline, independent test window and separately validated mechanics.

## 2026-12-25 | Local replay upload viewer

- Implemented a responsive local replay review UI and loopback HTTP API with player orientation, probability chart, selecting turns, board HP/status/stages, field effects, ordered observations and review-worthy events. Includes a synthetic demo and timeline-only mode. No raw upload persistence, no cloud calls or unsupported format probabilities.
- Extracted shared pre-turn row generation, exported the fixed logistic scaler/coefficients to private data-only JSON, and reproduced all 2,993 benchmark predictions to maximum absolute error 2.22e-16. Exact feature parity within 1e-12 for 5,986 perspectives across all 415 modeled BO3 games. Synthetic demo supports six turns and both sides.
- Standard suite: 82 tests, 73 passed, 9 optional skips. All seven dedicated inference/HTTP tests passed with optional ML enabled. Node syntax check passed; browser visual/interaction smoke was blocked by a missing Chromium executable and remains pending. No new AWS spend, raw data or model weights committed.
- Next: real browser validation, fresh independent temporal test and mechanics-backed alternative evaluation. See [[Replay Interface]].

## 2026-12-25 | Browser connection stall fix

- Developer reported Chrome waiting before the page loaded. Reproduced the original HTTPServer stall with an idle TCP connection blocking a second request. Replaced it with the standard-library ThreadingHTTPServer and a bounded header/body read timeout; loopback and origin safeguards unchanged.
- Regression proved the page, CSS, JS, demo, and upload API remain responsive with an incomplete request open. Full suite: 83 discovered, 74 passed, nine optional skips. Real Mac browser confirmation remains pending.

## 2026-12-25 | Downloaded Showdown HTML import

- Added native .html/.htm upload and CLI import using inert battle-log-data extraction. Shared container decoder preserves raw protocol text and rejects missing, duplicate, unclosed, external or executable data blocks. No uploaded HTML rendered or executed, no remote resources fetched.
- Actual developer-provided ten-turn M-D BO1 replay returned HTTP 200 for both player perspectives with complementary outcomes. Only timeline analysis is available because the existing model is evaluated on BO3. No raw player identifiers or replay contents committed.
- Synthetic tests cover malformed containers, exact extraction, CLI formats, analysis parity and HTTP upload/privacy. Standard suite: 86 discovered, 77 passed, nine optional skips. JavaScript syntax passed. Real browser verification remains pending.

## 2026-12-25 | Separate BO1 replay-review pilot

- Developer verified downloaded Showdown HTML upload in desktop Chrome. Fixed escaped HP slash, confirmed all four reported starting HP values on the private uploaded replay; existing 5,986 BO3 feature vectors remain unchanged.
- Collected 63 separate public BO1 games in bounded batches. Combined with 25 eligible BO1 games from the original mixed checkpoint, trained on 60 older games (425 turns), evaluated 28 later games (268 turns). Private Parquet tables: 1,386 rows each, mirrored perspectives and separate outcome labels. No uploaded user replay in training.
- Fixed logistic pilot achieved 71.24% game-weighted turn accuracy, 0.17807 Brier and 0.51966 log loss. Pilot display gate passed; portable prediction parity, HTTP routing and ten-turn uploaded replay passed. Existing BO3 model remains unchanged. See [[BO1 Model]].
- Local-only; no new cloud services or publishing. Next verify updated UI in the developer’s browser, expand a truly untouched evaluation window, then validate mechanics and alternative-decision review.

## 2026-12-25 | Before/after turn review

- Developer confirmed BO1 chart and HP display in Chrome and requested a single view for before/after turn probability. Added selected-turn outlook with both estimates, signed percentage-point change, and highlighted interval on the existing trace. Board is marked before turn; final outcome shown separately, no synthetic terminal probability. No model or AWS changes.
- Four Node regression tests passed for before/after, unavailable model, terminal outcome and chart boundaries. Actual updated browser rendering remains unverified locally (Chromium executable missing).


## 2026-12-25 | Explainable turn probabilities

- Developer confirmed before/after view and requested reasons for a below-50% opening estimate. Added exact seven-group probability-space Shapley decomposition, comparing the starting estimate to a symmetric 50% mathematical reference and the turn change to the previous observed board. The board panel reveals group contribution and actual feature differences. No fabricated causal or matchup explanations.
- Model probabilities and artifacts remain unchanged. All 693 BO1 physical turns reconciled to within 2.78e-16, and private HTML and BO3 demo passed local analysis. Python suite: 93 discovered, 86 passed, seven optional skips; five Node frontend tests passed. Updated visual layout still needs real browser verification. No new AWS spend.
- Next expand independent evaluation, assess early-turn calibration and incorporate validated species/type/mechanics features before coaching recommendations.

## 2026-12-25 | Champions mechanics pilot

- Added optional local pinned Champions calculator and separate turn-level matchup panel: base stats, base type multipliers, conditional speed ranges, public/observed move choices, and explicitly neutral zero-SP damage scenarios. No future move reveals or new probability inputs. No AWS resources or paid calls.
- Test results: 95 Python tests discovered, 88 passed, seven optional skips; four calculator and six frontend JavaScript tests passed. Ran local analysis on the developer's uploaded HTML and the synthetic BO3 demo. Browser rendering of the new panel remains unverified.
- Next import optional complete player-supplied sets, validate more mechanics and develop matchup-aware features with independent chronological evaluation before conditional legal-action comparisons.

## 2026-12-25 | Team import and local team profiles

- Added optional six-member Showdown text/file import, team preview, named save/load/update/delete, and completed replay JSON/HTML/log workflow. Profiles persist only in browser localStorage; no cloud resources or model changes. Replay validation checks selected-player roster and disclosed team-sheet fields.
- Imported four-move choices are available from turn one; complete nature/SP plus starting item and ability inform conditional damage scenarios against a neutral unknown opponent. Closed-sheet exact set version and changing battle item/ability state remain unverified.
- Regression results: 97 Python tests discovered, 90 passed, seven optional skips; eight mechanics JS and eight frontend JS tests passed, including profile persistence and HTTP JSON import. Real browser layout remains unverified because no local Chromium executable is installed. Next validate dynamic mechanics and opponent scenarios, then add matchup-aware pre-turn features and evaluate.

## 2026-12-25 | M-D team import compatibility

- Added a targeted, versioned Champions catalog supplement for the verified December M-D held items plus Heatran, Mega Heatran and Magma Storm, preserving Champions stat-point formulas. Team import tolerates extra blank lines within a set, and still rejects unknown entries.
- Verified the developer's exact six-member paste privately, including Assault Vest and the missing stat-point allocations. No private team data committed. Assault Vest defensive effects, dynamic item effects and unsupported Choice Band/Specs damage remain outside the calculator's supported scenarios.
- Regression results: 97 Python tests discovered, 90 passed, seven optional skips; ten mechanics and eight frontend JavaScript tests passed. No model changes or new AWS spend. Next validate the broader M-D catalog and dynamic battle mechanics.

## 2026-12-25 | Mechanics phase 1: speed, priority and Mega scenarios

- Separate optional current-item/ability timeline preserves observed item state across switching and resets entry-scoped Unburden. Known nature narrows speed even without SP. Observed Mega forms and pre-turn compatible-stone previews use Mega stats, nature/SP and Mega ability. Hyper Voice now has single-target or spread scenarios and calculated effective type. Base priority comparisons are explicitly retrospective; Assault Vest restricts status selections conditionally while held, but its defense modifier is still missing.
- Private uploaded replay smoke: turn 7 Sneasler's logged White Herb loss plus imported Unburden and paralysis gave 140–172 conditional speed; the observed Extreme Speed has base priority +2 versus Close Combat 0. BO1 probabilities exactly unchanged. No private team/replay contents committed and no AWS resources or costs added.
- Tests: 98 Python discovered, 91 passed, seven optional skips; 15 calculator and nine frontend JavaScript tests passed. Real browser rendering remains unverified here. Next implement opponent stat scenarios, validate Assault Vest defense and other dynamic priority/ability modifiers; then train matchup-aware win probabilities on temporally separated data before evaluating legal alternative actions and coaching.


### Parallel analyzer development

- Incoming normal/critical damage comparisons, narrow Assault Vest defense adapter and action-time observations; private uploaded replay verified with conditional attacker builds. No private replay or team committed.
- Offline matchup ablation: BO1 Brier 0.17807 to 0.16897, BO3 0.18137 to 0.18335. Neither grouped interval excludes zero. Keep current serving models.
- Standalone bounded alternative-action simulator and synthetic example; real replay integration deferred until legal-action and damage contracts can be validated. No AWS changes or spending.


## 2026-12-25 | Four-workstream analyzer milestone

- Mechanics: bounded Choice Band/Specs damage with 84 reference-parity combinations, item suppression and loss checks; unsupported interactions remain unavailable. No serving-feature changes.
- Alternatives: same-target known-move scenario comparisons and a narrow retrospective Protect check now appear in replay output. Private uploaded ten-turn replay smoke produced comparisons on all ten turns, 30 same-target groups and one turn-seven Protect check. Probability report exactly unchanged. No private replay or team committed.
- UI: selected-turn navigation, direct largest-drop jump, chart data table, progressive disclosure, conditional comparison panel and responsive styling. Frontend tests pass; real-browser layout remains unverified in this workspace.
- ML: sealed research-only baseline and candidate before prospective December 27–January 10 UTC window. Historical refits used 88 BO1 games and 411 BO3 games. No unseen eligible sample yet; evaluation correctly refuses historical inputs. Keep the seal and matching code for future evaluation; do not report fresh accuracy or change serving model now. See [[Fresh Holdout]].
- Public-repo safeguards and team-role workflow added; staged-content scan checks private paths and high-confidence credential patterns, not an exhaustive secret audit. No AWS changes or paid services.
- Final integrated regression: 53 JavaScript tests passed; 123 Python tests discovered, 116 passed, seven optional skips. The private prospective seal was saved and verified separately.


## 2026-12-25 | Evidence-led coaching and paired-action sprint

- Four specialist workstreams completed bounded conditional mechanics, paired-action simulation, prospective collection readiness, and UI coaching/priority integration. Existing deployed BO1/BO3 model predictions and prospective seal remain unchanged.
- Mechanics: conditional Prankster, Gale Wings, Grassy Glide, directed priority prevention, separate Mega/state basis, supported weather and terrain speed; unknown inputs withheld. Private uploaded replay smoke returned ten turns and exactly unchanged original probabilities/events, with 23 observed-order and 32 board annotations when analyzed without team input. No private contents committed. No live game validation.
- Paired-action sandbox: 12 synthetic tests covering explicit pairs, opponent choices, switches, Protect, discrete outcomes, speed/priority/Trick Room order, KO and HP/KO envelopes. Not a replay-derived legal-action or win-probability model.
- UI: interactive flags, distinct decision-review/critical/uncertain and modeled-shift context, conditional priority and speed details; all 17 frontend tests pass. Real desktop/mobile rendering remains unverified.
- ML: dedicated private day-by-day bounded collector and resumable source receipts, no outcome scoring or training. Before-window CLI refuses requests. Both formats, 20 candidates per format per day at most, adjacent context; complete sources no earlier than January 12 UTC. No new games collected or accuracy claims.
- Local Airflow opt-in turn lake branch: real DAG synthetic run succeeded (five local tasks, two cloud tasks skipped; 12 feature and 12 label rows), then full private 350-replay checkpoint succeeded (4,948 turn-perspective rows per table, 40 feature columns, 3,222 train/1,398 exploratory holdout/328 excluded rows). Independent PyArrow/source verification passed. No cloud publication.
- Final regression: 75 JavaScript tests passed, 134 Python tests discovered (127 passed, seven optional skips), plus the two Airflow DAG smokes. No new paid resources. Private files excluded; pre-publication index scan is limited, not a guarantee.

## 2026-12-25 | Pre-turn replay action evidence and conditional paired comparison

- Mechanics: strictly earlier move observations, pre-turn sheets and matched imported sets produce conditional attacks, Protect and prior living reserve evidence. Known/possible restrictions are withheld, not inferred legal choices. Current selected-turn events and future events are excluded.
- Simulation: neutral level-50 zero-SP replay board, bounded supported attack/Protect pairs and separate opponent response HP/KO envelopes; no legality, policy ranking or counterfactual win probabilities. No dynamic switching or item/ability effects in this adapter. See [[Replay Decision Scenarios]].
- UI: candidate coverage, unsupported or blocked reasons, hypothetical HP, included/omitted profiles and separate response ranges, with assumptions and accessible tables. Twenty frontend tests pass; real browser rendering remains unverified.
- Historical coverage: fixed 12 BO1 plus 12 distinct-series BO3, 199 physical turns, no imported teams. Evidence on 49/109 BO1 turns and 87/90 BO3 turns; joint scenarios only 0/109 and 2/90. All 24 middle-turn raw-prefix comparisons matched. These are coverage counts, not accuracy or legality. Expand validated field/status/mechanics and direct move support before relying on recommendations.
- Private ten-turn HTML smoke: evidence on 9 turns without a team and all 10 with a matched imported team; no supported joint result in either case. Probability report unchanged. Both analyses completed in under one second in this environment, not a general performance guarantee.
- Regression: 96 JavaScript and 139 Python tests discovered (132 Python passed, seven optional skips). Prospective seal validates unchanged. No cloud services or paid resources added; only code and aggregate documentation are published. Limited staged-repo audit, not an exhaustive secret guarantee.


## 2026-12-25 | Pokédex-inspired light review redesign

- Board-first, light white/ink-blue surfaces and original coral V branding. Clear opposing/own active groups, slot emblems, aligned type tags, optional six-stat catalog disclosure, readable HP and status. Turn probability and navigation are adjacent on wide screens; detailed evidence and comparisons remain below.
- 24 frontend tests pass (100 JavaScript tests across all suites); 139 Python tests discovered (132 passed, seven optional skips). The prospective seal validates unchanged. No external assets, dependencies, game artwork, AWS changes or model changes. Browser visual QA is still pending; Chromium's executable is missing in the development environment.


## 2026-12-25 | Editorial workspace redesign after visual feedback

- Verified the installed UI/UX Pro Max search tooling and recorded its upstream link and visual QA gate in AGENTS.md. Replaced the previous light dashboard layout with a sidebar, unified arena, shared turn strip, compact analysis rail and flat detail sections. No external assets, credential changes, cloud actions or model changes.
- All 30 frontend tests and 106 JavaScript tests passed. 139 Python tests discovered, 132 passed, seven optional skips. The private prospective seal validates unchanged. Real browser screenshot verification remains pending (Chromium launcher lacks executable).

## 2026-12-25 | Figma reference-led battle profile redesign

- Obtained design context and screenshots of the user-specified Figma Community Pokédex and type-icon references. Implemented a distinct ochre/cobalt profile-led visual design with original geometric type marks and prominent type-themed circular monograms, no proprietary character art or copied vectors. Used UI/UX Pro Max and retained replay controls, model caveats and local-only workflow.
- 32 frontend tests passed, including all 18 type badges, neutral unavailable catalog, deduplication and stale-data cleanup. 108 JavaScript tests total passed; 139 Python tests discovered (132 passed, seven optional skips). Real visual screenshot QA remains pending after browser fallback failures. No AWS or model changes.

## 2026-12-25 | Game-style battle arena

- Replaced the editorial sidebar with a horizontal game HUD, diagonal battle
  formations and collapsible setup.
- Implemented optional session-only local PNG/WebP sprites; no third-party
  artwork is bundled or fetched.
- Preserved prior mechanics, turn evidence and probability-model behavior.
- Added seven frontend sprite import regressions and a CSP regression check.
- Desktop and mobile visual browser verification remains pending.
- No AWS requests or dataset/model changes.

## 2026-12-25 | Approved forest replay mockup

- Implemented the approved original forest illustration and minimal cream/red
  replay interface, turn playback, short evidence-based coaching, observable
  preview roster strips and on-demand detailed analytics.
- Local authorized sprite selection now also populates matching preview slots.
  No third-party sprite art is distributed or requested.
- Preserved the model, no fabricated final probabilities or inferred reserves.
- Browser visual QA remains pending; no model, dataset or cloud changes.
- Validation: 46 frontend tests, 122 JavaScript tests overall, 141 Python tests
  discovered (134 passed, seven optional skips).

## 2026-12-25 | Authorized local sprite pack

- Developer confirmed permission to use source sprite art. Added opt-in sparse
  checkout and automatic local sprite lookup; ignored the local checkout.
- No artwork was committed, no review uploads sent externally, and no model,
  dataset or cloud infrastructure changes were made.
- Tests: 49 frontend tests, 125 JavaScript tests overall, 146 Python tests
  discovered (139 passed, seven optional skips). Verified actual source headers
  and exact lookup for Sneasler front/back/icon and Charizard Mega X/front icon
  samples. Desktop/mobile browser visual QA and full Mac checkout remain pending.

## 2026-12-25 | Responsive woodland sprite placement

- Developer screenshot confirmed the local sprite pack was working.
- Enlarged sprite slots relative to the arena, with larger foreground sprites,
  bottom alignment, inward formation margins and compact wide-screen HUDs.
- Preserved pixel-art ratios, stat disclosures, turn controls and model behavior.
- 125 JavaScript tests passed. Reviewed CSS and the original forest composition;
  live rendering could not run because the installed Chromium wrapper had
  no browser binary. Verify on developer desktop and narrow viewport next.
- No new assets, cloud requests, dependencies or data/model changes.


## 2026-12-25 | Recorded battle action playback

- Added original attack/neutral-action, impact, heal, faint and entry/form
  cues driven by ordered public replay events, with visible event captions,
  observed HP changes and cancellable one-turn/continuous playback.
- Final turn uses the recorded end snapshot and observed result; analysis
  remains turn-start based. Unsupported intermediate mechanics are omitted.
- Replaced inline base-stat disclosures with an accessible single inspector
  dialog, addressing the developer's screenshot of stretched forest placement.
- Validation: 52 frontend and 128 total JavaScript tests passed; 147 Python
  discovered (140 passed, seven optional skips). Included cancellation,
  stale callback, known-slot HP, event order and dialog regressions.
- Browser visual verification pending (Chromium executable absent). No new
  dependencies, remote assets, cloud requests, data or model changes.

## 2026-12-25 | Final-turn controls and unknown artwork

- Confirmed parser, model, HTTP upload and optional mechanics support turns
  beyond 10; added a synthetic 15-turn backend regression and a 12-turn
  frontend playback regression.
- Next now plays the final logged turn; after completion, Play restarts the
  replay. No model probability is fabricated after the final observation.
- Replaced unavailable sprite monograms with a question mark on board and
  roster. Names remain visible. Optional mechanics retains its independent
  100-turn guard. Browser verification pending.

- Full regression: 129 JavaScript tests passed; 149 Python tests discovered
  (142 passed, seven optional skips).

## 2026-12-25 | Nonmodal base-stat popup

- Replaced modal stat inspection with a compact contextual popover that
  preserves arena layout and playback navigation.
- No model, data, dependencies, assets or cloud changes. Live browser visual
  verification remains pending because the Chromium binary is missing.

- Regression results: 131 JavaScript passed; 149 Python discovered (142 passed, seven optional skips).

## 2026-12-25 | Idle motion and move-aware replay effects

- Added a free-standing idle-motion control and bottom-anchored sprite
  breathing, differentiated physical/special/status/unknown effects, faint
  fade, and original typed projectile cues for explicitly directed specials.
- Optional mechanics emits nominal move metadata for both players' logged
  moves; exact event matching and conservative fallback preserve replay truth.
- Added tests for category alignment, spread/unknown moves, idle control,
  projectile cleanup and reduced-motion handling. No new assets, dependencies,
  model features or cloud changes. Live browser verification pending.

- Regression results: 135 JavaScript passed; 149 Python discovered (142 passed, seven optional skips).

## 2026-12-25 | Replay playback performance

- Source review identified full arena rebuilds and sprite reloads on every
  HP event, forced layout reads and animated filters as likely stutter sources.
- Reuse unaffected sprite/HUD nodes, patch HP and faint state in place, replace
  only changed species/catalog slots, reduce unnecessary layout reads and
  shorten normal inter-event gaps. Reduced-motion pacing stays unchanged.
- Added regression for stable sprite/HP identities across damage, healing,
  entry and turn boundaries. No data/model, asset, service or dependency changes.
- Browser frame-time measurement and visual verification still pending.

- Regression results: 136 JavaScript passed; 149 Python discovered (142 passed, seven optional skips).

## 2026-12-26 | Mechanics, conditional decisions and coaching

- Composed supported Choice Specs and Assault Vest stat adjustments with 200
  pinned-reference stage/critical/ability combinations; unsupported cases
  remain withheld. No live Champions parity claim.
- Added strictly earlier-observed living reserve switches to conditional paired
  scenarios, recipient-specific damage, distinct entrant checks and a hard
  replay transition cap. Historical coverage remains 2/199 turns (0 BO1, 2 BO3);
  all 24 earlier-prefix checks matched. No model or simulator accuracy claim.
- Added one concise question and a bounded scenario example to the existing
  coach column, with supporting details and unavailability reasons on demand.
  The approved arena stays unchanged. Browser visual verification pending.
- Added read-only prospective collection status. Existing private seal verified;
  no prospective logs fetched or evaluated here. As the first context day
  closed, two of 34 checkpoints became due. Final context closes Jan 12 UTC.
- Regression: 146 JavaScript passed; 151 Python discovered (144 passed, seven
  optional skips). Historical audit elapsed 27.07 seconds; not a benchmark.
- Next: collect each eligible day under the fixed protocol, implement and test
  common unsupported field/move mechanics, and measure actual browser playback.

## 2026-12-28 | Independent full-project QA (test-only)

- Independent website, mechanics and data/ML QA workstreams plus lead integration.
- Core automated regression: 146/146 JavaScript tests passed; 144 Python tests
  passed with seven optional skips. Independently enabled both skipped native
  Spark round-trip tests: 15/15 lake tests passed (13 overlap with core suite).
  Unique automated totals: 292 passed, five PostgreSQL tests still unrun
  (no local PostgreSQL server/binaries). No actual paid AWS calls.
- Live loopback HTTP: 12/12 concurrent demo uploads using the two real trusted
  portable model artifacts, both perspectives, all three supported formats,
  mechanics enabled. Equivalent probability arrays across formats; complementary
  perspectives and no fabricated terminal estimate. Median 0.449 s, max 0.624 s
  (synthetic six-turn demo, four concurrency workers; not UI frame time).
  Eight invalid/unauthorized requests rejected as expected. Independent QA also
  confirmed valid six-member team, perspective mismatch rejected, and unsupported
  format disables models/mechanics.
- Mechanics: independent brute-force comparisons of 200 synthetic joint cases
  and 2,028 combined Choice Specs/Assault Vest reference combinations matched.
  Historical rerun: 136/199 turns with conditional evidence, 2/199 joint
  scenarios (unchanged), 24/24 middle-turn prefix checks matched. This is not
  independent prediction or live-game validation.
- Data: strictly manifest-checked historical merged set, 513 unique raw records,
  503 parser-accepted (415 BO3, 88 BO1); no prospective records inspected.
  Actual isolated synthetic Airflow DAG completed in 61.68 s, all five local
  tasks successful, both AWS tasks gated/skipped. Spark emitted non-fatal socket
  ResourceWarnings. Private seal verified, 0/34 collection checkpoints
  completed, four due, 30 not yet due as of Dec 28 UTC. Premature sources command
  correctly refuses.
- Security: current index (145 files) and current branch local history
  (600 distinct path/blob associations) yielded zero flags under the limited
  high-confidence credential/private-path heuristic. Not a comprehensive
  security guarantee. No code, AWS configuration, or private artifacts changed.
- Findings to fix next:
  1. Untracked field/side effects can be dropped from turn context; a synthetic
     Water Pledge side-start is counted as untracked but not represented in
     start_context. Joint scenarios may be given incomplete context rather than
     explicitly withheld. Design a separate non-frozen mechanics context guard;
     do not modify sealed parser/feature code during the holdout.
  2. Team match badge remains stale after a successfully matched p1 replay is
     re-analyzed as p2 and the backend returns roster mismatch; clear/reset
     the badge and preserve the error, add regression. Older browsers without
     Popover API may also fail base-stat interaction; compatibility check.
  3. Direct fresh_holdout evaluate CLI does not itself enforce all 34 collector
     checkpoints/adjacent-context gate. Documented sources wrapper correctly
     enforces it; use that wrapper, defer sealed-code hardening until after
     prospective evaluation.
- Visual and performance verification remains open: local Chromium executable
  absent, cloud Chrome cannot reach loopback, and WebKitGTK has no display.
  Verify responsive layout, sprite alignment/animation, keyboard/focus,
  actual profile persistence and frame timings in a real desktop/mobile browser.

## 2026-12-28 | QA remediation and prospective collection

- Website: reset stale matched-roster state on submission/failure, add a
  nonmodal base-stat inspector fallback, and recompute only changed playback
  descriptors (one slot on a single-slot change, two on a swap). Full snapshot
  reconciliation unchanged. Actual browser rendering and FPS remain unverified.
- Mechanics: track unresolved recorded effects independently of the frozen
  parser; withhold conditional calculations while context is incomplete.
  Add 26 explicit direct attacks, four terrains, selected miss branches and
  switched-target terrain calculations. The bounded comparison is conditional
  and does not grade moves or claim legal-action completeness.
- Same historical audit: 139/199 conditional evidence, 7/199 joint scenarios
  (0 BO1, 7 BO3), up from 136 and 2 respectively. All 24 middle-turn prefixes
  matched; none of those prefixes had joint scenarios. Historical coverage,
  not independent accuracy.
- Regression: 155/155 JavaScript tests; 157 Python discovered, 152 passed
  (including Spark), five PostgreSQL integration tests skipped. Twelve live
  loopback model/replay format/perspective checks passed; adding mechanics
  did not alter model probabilities.
- Prospective collection: verified the private seal, collected Dec 26 UTC
  adjacent context and Dec 27 UTC first scored-window day, each 20 BO1 and
  20 BO3 records. Four of 34 receipts complete, none due, 30 future. No outcomes
  parsed or scored. Added the guarded evaluate workflow; early invocation
  rejected. The sealed legacy entry point remains technically callable.
  Final context closes Jan 12 UTC; no evaluation yet.
- No cloud resources changed. Browser and PostgreSQL verification remain
  outstanding.

## 2026-12-28 | Conditional decision coaching expansion

- Three delegated workstreams (simulation, mechanics, UI) and technical-lead
  integration. Conditional opponent-only spread moves (seven) now have
  independent recipient damage/miss outcomes, Protect and switch handling,
  with the one-/two-target modifier determined at attack execution.
- Historical audit initially fell to 3/199 paired turns because the enlarged
  outcome space exceeded the fixed runtime cap; deterministic non-spread
  fallback restored four supported turns. Final sample: 145/199 with
  conditional evidence (previously 139), 7/199 paired scenarios (unchanged),
  4 fallback turns. All 31 earlier-prefix comparisons matched, including
  all seven available paired results. This is not a predictive accuracy or
  move legality benchmark.
- Added conditional speed items and Quick Feet with exact pinned-reference
  modifier rounding and supported reported item/ability damage assumptions.
  180 speed combinations cross-checked against reference. Individual scenario
  calculations retain neutral-stat/full-HP and unknown-item assumptions;
  the paired engine still deliberately ignores actual item/ability effects.
- The forest sidebar separates recorded own moves, randomness/interruption
  context, one pre-turn conditional comparison and a question for the next
  game. No move grades/causal claims. Current-turn/future move evidence is
  not allowed as alternative provenance. Detailed speed and spread labels
  reflect the new mechanics. 68 frontend tests passed; no working browser
  executable or display, so animation smoothness and visual layout are not
  validated.
- Final regression: 171 JavaScript tests passed; 159 Python discovered,
  154 passed, five PostgreSQL tests skipped; Spark and model suites enabled.
  Twelve BO1/BO3 replay-format/perspective checks with the real portable
  models passed and matched mechanics-off reports exactly. No cloud changes.
  Private seal verified, four receipts completed, none due, 30 future.
  No prospective outcomes parsed or training performed.
- Next priorities: narrow supported status/field and missing species
  catalog handling, better bounded opponent profile selection, reliable
  desktop/mobile validation and later independent prospective evaluation.

## 2026-12-28 | Conditional support moves and supplied builds

- Delegated simulation, mechanics and independent UI/QA; technical lead
  integrated a bounded computational profile selector and ran the
  historical audit. Opening-turn Fake Out now models conditional flinch
  after a positive hit, including Protect, immunity, execution order and
  switched recipients. No later entry or real flinch immunity inference.
- Added an optional matched complete imported player-build variant with
  supported static item and ability effects, including incoming Assault Vest
  special-defense calculations, observed compatible Mega forms and observed
  Unburden. Opposing builds remain neutral; no own reserve switches, Fake Out
  or unmodeled dynamic effects in the mixed variant. UI has a separate labeled
  build selector in detailed analysis; forest layout remains unchanged.
- Bounded diverse response selection retains the existing samples and only
  retries when needed. Same historical audit: 145/199 conditional-evidence
  turns, 11/199 paired turns (1 BO1, 10 BO3), previously 7/199. Four diverse
  and four non-spread fallback turns; 34/34 raw-prefix checks matched,
  including 11 available paired comparisons. No claim of action quality.
- Tests: 189/189 JavaScript passed. Full Python suite (mechanics, model and
  Spark enabled): 160 discovered, 155 passed, five PostgreSQL skipped.
  Final review-mechanics suite separately passed 14/14, including one new
  imported-build contract test added after full-suite discovery. Twelve
  real-model format/perspective comparisons identical with and without
  mechanics. Actual desktop/mobile browser rendering and FPS not verified.
- Private seal verified; four of 34 receipts complete, none due December 28;
  next UTC day eligible December 29, final context closes January 12.
  No prospective outcomes analyzed, probability retraining or AWS changes.
- Next: extend field-setting/support moves (Tailwind and Helping Hand),
  action interruptions and entry tracking; evaluate plausible opponent
  build ranges and improve remaining low paired coverage before attempting
  strategic action rankings. Continue prospective collection only when due.

## December 28 — conditional mechanics, sensitivity and coach sprint

- Parallel mechanics and QA workstreams implemented narrow conditional
  Helping Hand, later-entry Fake Out and paralysis interruption branches
  without changing the frozen model. Tailwind activation remains
  unsupported; mixed-build scenarios with active paralysis are withheld.
- Added separate three-profile opponent stat sensitivity, using a complete
  supported matched attacker set when available; examples are not inferred
  opponent builds or exhaustive bounds. Coach can contrast two included
  own profiles for the same opponent response, not rank options. Forest
  interface remains intact and detailed comparisons are collapsed.
- Historical audit: 145/199 evidence, 13/199 paired (previously 11),
  85/199 sensitivity availability, 205 attack comparisons. 40/40 raw
  prefix checks matched (all 13 paired and 28 sensitivity). See
  [[Decision Coverage Audit]].
- 210/210 JavaScript tests passed. Python full suite with mechanics, model,
  and Spark enabled: 161 discovered, 156 passed, five PostgreSQL skipped.
  The final focused audit suite passed 10/10. Twelve real-model upload
  format/perspective smoke cases preserved identical nonmechanics payloads.
  Desktop/mobile browser rendering and live FPS remain unverified because
  the execution environment lacks a working browser binary.
- Prospective seal verified, four of 34 receipts complete, none due
  December 28. No holdout outcomes evaluated, AWS changes, new services,
  or probability retraining. Continue expanding catalog coverage and
  dynamic action ordering independently of the sealed models.

## December 28 — review catalog follow-up

- Verified exact Latias, Latios, their Mega forms, Mega Stones and
  two signature moves against Champions-specific sources and the pinned
  reference. A separate fixed review overlay leaves the sealed catalog
  untouched. Conditional signature damage is supported; unmodeled
  secondaries stay excluded from paired actions. See [[Mechanics Review]].
- 213/213 JavaScript integration/frontend tests passed, including three
  catalog tests. Twelve real-model uploads preserved identical nonmechanics
  payloads. Seal verified (4/34 receipts, none due on Dec 28).
- Fixed historical audit: 17/199 paired, 86/199 sensitivity, 212 attack
  comparisons; 44/44 prefix checks matched. Missing-catalog declines
  fell from 33 to 23. Still no validation of strategic action quality.

## December 28 — dynamic Tailwind checkpoint

- Neutral ordinary-priority Tailwind is now a side-target action with
  exact-speed dynamic ordering, a nonstacking side-state bitmask and
  conservative priority-group factorial work bound. Trick Room, ties,
  prior KO, conditional Fake Out and paralysis interruption are tested.
  Existing active Tailwind is not refreshable in replay candidates; the
  mixed build variant still excludes new Tailwind. Cap unchanged at
  20,000 transitions.
- UI labels conditional side targets, speed and scheduled order, not
  guaranteed execution. Audit counts included Tailwind profiles separately
  from candidate support instances.
- 221/221 JavaScript tests passed (147 mechanics, 74 frontend). Full Python
  suite with model, mechanics and Spark enabled: 164 discovered, 159 passed,
  five skipped because PostgreSQL is unavailable. Twelve real-model upload
  cases preserved identical nonmechanics outputs.
- Historical audit: 18/199 paired, including four dynamic Tailwind turns;
  145/199 evidence, 86/199 build sensitivity, 212 attack comparisons,
  45/45 prefix checks, including all 18 paired and 33 sensitivity cases.
- Frozen seal verified. No prospective outcomes, model training, private
  replay publication, paid services or AWS changes. Browser/FPS and actual
  in-game validation remain pending. Next: broader catalog coverage,
  additional dynamic mechanics, legal decision reconstruction, and
  prospective collection as dates become eligible.

## December 30 — staging deployment packaging

- Added OCI `Dockerfile`, `compose.review.yaml`, `GET /api/health`, bind/`PORT`
  configuration, and `python -m src.deploy_smoke` synthetic upload smoke for
  the replay-review web app with pinned `npm ci --prefix mechanics`.
- Documented security limitations and Jan 4/Jan 11 gates in
  [[Staging Deployment]]; no models, private replays, sprites or credentials
  in the image. Prospective Jan 12+ evaluation workflows remain untouched.

## December 30 — packaging security correction (PR #6)

- Removed automatic Host/Origin bypass on non-loopback bind and the
  `--allow-remote` flag. Non-loopback containers require explicit
  `VGC_TRUSTED_HOST` / `VGC_TRUSTED_ORIGIN` matching the published loopback
  port; compose and CI set these for port-mapped smoke.
- Minimal `/api/health` returns only `{"status":"ok"}` behind the same gate.
- Dockerfile copies Node 22 from the official slim image (no NodeSource curl
  pipe); health probe respects `PORT`.
- Added hostile Host/Origin negative tests and simulated publish smoke tests.
  Jan 4 staging remains private (loopback/VPN/proxy only); Jan 11/Jan 12+
  gates unchanged.

## December 30 — Snarl QA correction: Aura Sphere fixed direct

- Removed **Snarl** from replay joint allowlists after mechanics QA: successful
  hits guarantee −1 Sp. Atk, which the engine cannot model without same-turn stat
  propagation; the prior no-secondary branch was invalid. Added **Aura Sphere**
  to the fixed direct set (pinned Champions 80 BP special).
- Negative regression: Snarl and Electroweb stay unsupported; prefix-invariance
  integration fixtures unchanged. Private historical checkpoints unavailable;
  audit coverage not remeasured. See [[Decision Coverage Audit]].

- Independent QA also rejects missing/duplicate Host headers and confirms the container's configured health probe uses the host-facing trusted Host.

## December 30 — authenticated staging ingress

- Externally named staging origins require HTTPS termination and a privately
  configured strong password; exact Host/Origin validation includes standard
  port equivalence. All nonhealth routes use constant-time Basic auth; the
  minimal liveness route remains host-gated. Existing loopback behavior unchanged.
- Synthetic tests cover malformed/duplicate headers, missing/incorrect auth,
  valid authenticated uploads, hostile origin and host, and public-origin
  startup refusal without a secret. Smoke probe does not follow redirects.
- Render Free is a conditional cloud-first candidate with no payment method;
  no service was created. Concurrency/resource bounds, 512MB testing and
  hosting/privacy/asset permissions remain release gates.

## December 30 — replay interaction polish

- Reproduced 44 px playback toolbar displacement in real Chromium desktop and
  phone views, immediate fragment/focus jumps from detail links and roadmap
  selections, verbose repeated coaching limits, and mid-word mobile outcome
  badge wrapping. Added a failing-before browser check for the toolbar.
- Reserved an action-caption region below the controls; local turn selection
  no longer redirects focus. Explicit evidence and Back to battle navigation
  use a single intentional motion-aware scroll. Opening analytical navigation
  pauses active playback so selected evidence does not change mid-read.
- Compact native disclosures retain unsupported-comparison reasons and full
  scenario assumptions. Facts, comparison ranges and the concise hypothetical
  warning remain visible; repeated group prompts are deduplicated.
- Verified 270 JavaScript tests, 220 Python passes with 15 optional skips,
  actual synthetic browser navigation/playback, and narrow/landscape layout.
  Optional ML/Spark integration tests require absent XGBoost/PySpark packages;
  no model, mechanics, cloud or private asset changes. See [[UI Design]].

## December 30 — neutral Electroweb Speed-drop spread

- Added conservative replay-only Electroweb support beside Icy Wind: 55 BP
  Electric Special spread, 95% accuracy, guaranteed Speed drop on a positive
  surviving hit, Gravity miss handling, Ground immunity as zero damage, and
  withholding of known Electric immunities/Charge. Snarl remains excluded
  because a guaranteed Sp. Atk drop would change later damage. Mixed builds
  and standalone sensitivity stay withheld. Hidden information stays
  uncertain; no move is called best.
- Synthetic Node, HTTP upload, closed audit and raw-prefix checks cover
  calculator parity, suffix invariance, Competitive/Lightning Rod refusal
  and prefix equality. Historical/private checkpoints, prospective holdout
  data, private models, credentials and paid services were not accessed.
- 319/319 JavaScript tests passed. Python with mechanics enabled: 253
  discovered, 237 passed, 15 optional skips, and one pre-existing
  `test_sprite_pack` symlink/changed-file failure that also fails on
  `setup/replay-data`. Public repository index audit run after staging.
  See [[Replay Decision Scenarios]] and [[Decision Coverage Audit]].

## December 30 — Electroweb reserve immunity and unknown-ability wording

- Independent review found that a previously observed Lightning Rod Raichu
  could switch back in and take 15–36 Electroweb damage in the neutral
  scenario, because eligibility checked only current targets. Electroweb now
  withholds when a known eligible reserve has Lightning Rod, Motor Drive,
  Volt Absorb or Electromorphosis, or an uncertain ability report. Unknown
  abilities stay a neutral assumption and are not inferred.
- Replay assumptions no longer claim that unknown target abilities are
  withheld. Publicly unknown abilities are treated as absent under the
  neutral no-item/no-ability model; that is not confirmed absence or legality.
- The producer regression failed before the fix (`conditional` Electroweb
  with a Raichu reserve) and passed after. HTTP upload and closed audit
  prefix checks cover the reserve case. 320/320 JavaScript tests passed.
  This workspace still sees the pre-existing sprite symlink test failure;
  independent exact-head QA reported all five sprite tests passing.
- Historical/private data, prospective holdout, private models, credentials
  and paid services were not accessed. Mixed builds and sensitivity remain
  withheld.

## December 30 — Electroweb reserve identity and mid-turn ability reveals

- Reserve ability lookup is now limited to opposing-side slots and stable
  species identity. A mirror board with allied Lightning Rod Raichu no longer
  withholds Electroweb against an opposing Static Raichu reserve.
- Mechanics-only parsing now keeps verified mid-turn ability reveals, with
  species and ability, on the earlier-turn prefix. After Lightning Rod is
  revealed and Raichu Volt Switches out, turn-2 Electroweb against that
  reserve is withheld. Unresolved reveals, `-endability`, and later form
  changes stay uncertain rather than inferred.
- Red-before: the mirror case incorrectly withheld Electroweb, and the
  parser replay still offered conditional Electroweb with 15–36 reserve
  damage. Green-after: both producer tests pass, including suffix invariance.
- 321/321 JavaScript tests passed. Mechanics and decision-audit Python tests
  passed. Historical/private data and prospective holdout were not accessed.

## December 30 — Electroweb sticky reserve ability changes

- Independent re-review found that a later Skill Swap label could clear an
  earlier Lightning Rod reveal. After Raichu revealed Lightning Rod, swapped
  to Static, and Volt Switched out, turn-2 Electroweb was still included and
  the reserve took 15–36 damage.
- Eligible opposing reserves now keep sticky observed ability evidence. An
  ever-known Electric-conflicting ability, or an observed differing or
  uncertain ability change, withholds Electroweb. Repeated reports of the
  same non-conflicting ability, and a neutral unknown ability with no
  observed change, remain allowed. Ability resets are not reconstructed.
- Red-before: the producer and parser regressions kept Electroweb
  `conditional` after Lightning Rod, Skill Swap to Static, and the pivot.
  Green-after: both withhold, prior-start and mirror cases stay green, and
  suffix invariance holds. Public report serialization still exposes only
  slot and reveal type on ability-reveal events.
- 322/322 JavaScript tests passed. Mechanics and decision-audit Python tests
  passed. Full Python with mechanics enabled: 253 discovered, 237 passed,
  15 optional skips, and this workspace still sees the pre-existing
  `test_sprite_pack` symlink/changed-file failure. Public repository index
  audit: 186 files, 0 flags.
- Historical/private data, prospective holdout, private models, credentials
  and paid services were not accessed. Mixed builds and sensitivity remain
  withheld.

## December 31 — neutral Rock Tomb Speed-drop direct attack

- Added conservative replay-only Rock Tomb support: 60 BP Rock Physical
  single-target, 95% accuracy, guaranteed Speed drop on a positive surviving
  hit, Gravity miss handling, and withholding of known Sheer Force, Shield
  Dust, Covert Cloak, Flower Veil and related prevention effects. Snarl and
  Low Sweep remain excluded. Mixed builds and standalone sensitivity stay
  withheld. Hidden information stays uncertain; no move is called best.
- Red-before: the focused replay-joint test found no Rock Tomb candidate
  (`undefined` instead of `conditional`). Green-after: pinned calculator
  rolls, miss/Gravity branches, Speed-drop reordering, mixed/sensitivity
  exclusion, suffix invariance, closed audit and HTTP prefix checks pass.
- 328/328 JavaScript tests passed. Python with mechanics enabled: 254
  discovered, 238 passed, 15 optional skips, and this workspace still sees
  the pre-existing `test_sprite_pack` symlink/changed-file failure.
- Historical/private data, prospective holdout, private models, credentials
  and paid services were not accessed. Historical coverage was not
  remeasured. See [[Replay Decision Scenarios]] and [[Decision Coverage Audit]].

## December 31 — Rock Tomb Weak Armor and reserve conflict refusal

- Independent QA showed OTS-known Weak Armor Armarouge still admitted
  Rock Tomb: 72–128 damage into 160 HP, with later Speed and Defense wrong
  after a surviving physical hit. Eligible Clear Body, Competitive+White
  Herb and Mirror Armor reserves were also unchecked.
- Rock Tomb now withholds known Weak Armor, Stamina and the existing
  prevention/item conflicts on the current target or a side-scoped
  eligible reserve. Sticky prefix-only ability/item evidence is used;
  unknown abilities stay a neutral assumption, and opposite-side mirrors
  are not copied.
- Red-before: the producer fixture kept Weak Armor Rock Tomb
  `conditional`. Green-after: active Weak Armor, reserve return, known
  reserve blockers, unknown-ability and mirror cases pass, with suffix
  invariance and closed audit/HTTP checks.
- 329/329 JavaScript tests passed. Python with mechanics enabled: 255
  discovered, 240 passed, 15 optional skips. Historical/private data and
  prospective holdout were not accessed.

## December 31 — playback switch-in HUD and arena stability

- Reproduced one remaining playback defect on the bundled synthetic replay
  in Chromium: after both player slots were replaced on turn 4, the
  entering Pokémon lost type labels and the base-stat control. At 390×844
  and 375×812 the arena shrank from 588.75 to 518.36 CSS pixels and the
  play control moved up by 70.39 pixels, then jumped back at the next
  turn start. Desktop 1440×900 absorbed most of that shrink in the
  existing minimum arena height.
- Turn-start catalog boards still described the previous occupants.
  Playback now reuses an exact species/form catalog already present in
  the same report. Mismatched species still receive no borrowed types.
- Red-before: the new frontend regression found Salamence entering
  without Dragon types. Green-after: that test passed, 93/93 frontend
  tests passed, and the Chromium smoke kept arena height and the play
  control within 1 CSS pixel through all six turns on 1440×900 and
  390×844. Public-demo smoke passed at `/` 1280×900 and
  `/vgc-strategist` 390×844. Bare `?` fallbacks, opponent-above-player
  order, coaching and frozen evaluation were unchanged.
- Measurement method: Playwright Chromium, synthetic `demo.log`, sample
  geometry whenever the turn label, caption or board title changed.
  This is a layout-stability check, not an FPS benchmark. One run per
  viewport; the 70.39 pixel jump was deterministic on the synthetic
  switch sequence.

## December 31 — neutral Mud Shot Speed-drop direct attack

- Verified Mud Shot in the pinned Champions catalog: Ground Special 55 BP,
  selected target, ordinary priority 0, guaranteed Speed drop on a
  connected hit, 95% published accuracy, Flying immunity and Gravity
  grounding. Added conservative replay-only support beside Rock Tomb.
  Misses, Protect, Flying immunity and KOs do not drop Speed. Known
  Levitate, Earth Eater, Air Balloon, Assault Vest, Stamina, Friend Guard
  and related Ground, special-damage or stage-prevention effects are
  withheld on the current target or a known eligible reserve. Weak Armor
  remains allowed because Mud Shot is special. Snarl and Low Sweep remain
  excluded. Mixed builds and standalone sensitivity stay withheld.
- Red-before: the focused catalog test found `mudshot` absent from the
  Speed-direct allowlist, and the replay-joint producer found no Mud Shot
  candidate (`undefined` instead of `conditional`). Green-after: pinned
  calculator rolls, Flying immunity, Gravity misses, Grassy Terrain
  parity, Speed-drop reordering, mixed/sensitivity exclusion, suffix
  invariance, closed audit and HTTP prefix checks pass.
- 337/337 JavaScript tests passed. Python with mechanics enabled: 257
  discovered, 241 passed, 15 optional skips, and this workspace still sees
  the pre-existing `test_sprite_pack` symlink/changed-file failure.
- Historical/private data, prospective holdout, private models, credentials
  and paid services were not accessed. Historical coverage was not
  remeasured. See [[Replay Decision Scenarios]] and [[Decision Coverage Audit]].

## December 31 — Mud Shot reserve Air Balloon reveal

- Independent QA found that a mid-turn `|-item|` Air Balloon reveal,
  followed by a same-turn switch-out, left the reserve eligible. Turn-2
  Mud Shot then modeled 64–114 damage and a Speed drop against
  `p2-reserve-arcanine`. Prior-start snapshots omitted the revealed item,
  and item `public_reveal` events lacked owner and item identity.
- Mechanics timeline events now keep exact earlier item owner and item
  identity, analogous to ability enrichment. Reserve evidence consumes
  those strict earlier events. Unbound, lost, changed or ambiguous item
  reports withhold Mud Shot. Public report serialization still exposes
  only slot and reveal type. Allied item reveals and a known non-conflict
  Leftovers reserve remain allowed. Later-turn events do not change the
  earlier prefix.
- Red-before: the parser-to-Node fixture kept turn-2 Mud Shot
  `conditional` after the Air Balloon reveal and switch. Green-after:
  that fixture withholds turn-2 Mud Shot, Leftovers and allied controls
  stay conditional, lost/changed item reports withhold, and suffix
  invariance holds.
- 338/338 JavaScript tests passed. Python with mechanics enabled: 258
  discovered, 242 passed, 15 optional skips. The reviewer reported the
  sprite symlink test passing at this base and head in an isolated
  harness; this workspace still sees that pre-existing failure and
  sprites were left unchanged.
- Historical/private data, prospective holdout, private models, credentials
  and paid services were not accessed.

## December 31 — Mud Shot Berserk, Disguise, Shuca Berry and Focus Sash

- Independent QA found the Node producer still offered conditional Mud Shot
  against observed Drampa/Berserk at 55% HP, Mimikyu/Disguise at full HP,
  and Arcanine holding Shuca Berry or Focus Sash at full HP. Those known
  effects change received damage, survival, or a later special attack.
- Mud Shot now withholds those verified known abilities and items on the
  current target or a known eligible reserve, including exact earlier item
  reveals. Unknown abilities and items stay a neutral assumption. Rock Tomb
  and other existing paths are unchanged.
- Red-before: Drampa/Berserk, Mimikyu/Disguise, Shuca Berry and Focus Sash
  fixtures kept Mud Shot `conditional`. Green-after: those known current
  targets and reserves withhold, a conflict on one recipient does not
  withhold Mud Shot against the other current target, and unknown Drampa
  remains conditional.
- 338/338 JavaScript tests passed. Python with mechanics enabled: 258
  discovered, 242 passed, 15 optional skips. Sprites were left unchanged.
- Historical/private data, prospective holdout, private models, credentials
  and paid services were not accessed.

## December 31 — isolated stage-indexed neutral special damage

- Added `mechanics/stage_special_damage.cjs`: a pure 13×13 table for
  verified neutral Aura Sphere, indexed by exact attacker Sp. Atk and
  recipient Sp. Def stages. Lookup selects the current row and does not
  interpolate. Mixed builds, items, abilities, field changes, Snarl and
  other moves are rejected before calculation. The adapter is not wired
  into the replay decision path, so existing neutral and mixed scenarios
  stay unchanged and Snarl remains withheld.
- Red-before: `stage_special_damage.test.cjs` failed with
  `Cannot find module './stage_special_damage.cjs'`. Green-after: 9/9
  focused tests passed, including pinned-oracle parity at −6, −2, −1, 0,
  +1, +2 and +6, Ghost immunity, integer HP floor, stale-versus-current
  Sp. Atk −1 rolls, and prior/current/future prefix controls.
- Table shape check: 169 cells, 4,092 stored roll values, 0 non-integer
  rolls. Five Lucario/Garchomp builds on this 4-core host had median
  16.72 ms (range 14.77–36.05 ms). This is a finite bounded-shape check,
  not a speedup claim.
- 347/347 JavaScript tests passed. Python with mechanics enabled: 258
  discovered, 242 passed, 15 optional skips, and this workspace still
  sees the pre-existing `test_sprite_pack` symlink/changed-file failure.
- Historical/private data, prospective holdout, private models, credentials
  and paid services were not accessed. Historical coverage was not
  remeasured. See [[Stage Special Damage]].

## December 31 — stage-table brand and fail-closed input contract

- Independent review confirmed arithmetic parity, then found fail-open
  lookup of cloned tables, sparse HP arrays, extra build keys, unknown
  `p3` sides and non-boolean completeness. The adapter now brands
  generated tables in a private WeakSet, requires exact own-key
  allowlists, and accepts only 1–32 dense nonnegative integer rolls.
  `compareStaleAndCurrent` is labeled diagnostic; the prefix helper
  validates a caller-marked snapshot only.
- Red-before: cloned `cells[6][6].rolls=[-999]` still returned
  `available=true`, `remainingHpOutcomes(100, Array(2))` returned
  `undefined` HP, and extra `{item:'Choice Specs'}` built a table.
  Green-after: those probes are refused; branded lookup and oracle
  parity remain available. 13/13 focused tests passed.
- 351/351 JavaScript tests passed. Python with mechanics enabled: 258
  discovered, 242 passed, 15 optional skips, and this workspace still
  sees the pre-existing `test_sprite_pack` symlink/changed-file failure.
- Replay joint, Snarl refusal and mixed scenarios were left unchanged.
  Historical coverage was not remeasured. See [[Stage Special Damage]].

## PR #55 — remaining HP array validation

- At `65b8701`, the new regression failed because a subclass with a
  negative roll could override validation and return invented HP. Run
  `node --test --test-name-pattern=spoofed mechanics/stage_special_damage.test.cjs`.
  Requiring the local array prototype alongside the existing own-key
  checks blocks inherited overrides. Frozen dense arrays still work.
- 14/14 focused and 352/352 total JavaScript tests passed. A separate
  synthetic check compared Lucario's Aura Sphere against Garchomp,
  Gengar, Lucario, Dragonite and Pikachu across all stage pairs with
  @smogon/calc 0.12.0. All 845 cells and 3380 outcomes at 1, 50, 100
  and 1000 HP matched. Replay wiring and move support are unchanged.
- `VGC_TEST_MECHANICS=1 python -m unittest discover -s tests -v`
  passed 243 of 258 with 15 optional skips (PostgreSQL, ML, boto3
  and pyarrow, Spark). The sprite symlink test passed in this checkout.
  Next step is independent review of the correction on PR #55.

## Dragon Pulse in the isolated stage table

- The pinned Champions catalog verifies Dragon Pulse as Dragon Special,
  85 BP, ordinary priority and no secondary. Only the isolated builder
  changed. Snarl, replay candidates, joint actions and mixed builds stayed
  untouched.
- Three new Dragon Pulse cases failed on the Aura Sphere restriction at
  `6828230`. All 17 focused tests now pass. Direct calculator calls verified
  676 cells across both moves against Garchomp and their respective immune
  targets. Tests also cover stale stages, unsupported names, roll bounds
  and arrays from another JavaScript realm.
- 355/355 JavaScript tests passed. With `VGC_TEST_MECHANICS=1`, Python
  passed 243 tests including the sprite symlink check. The 15 optional
  skips require PostgreSQL, ML packages, boto3/pyarrow or Spark.
  Pending independent review. No live battles or historical data used.

## Bind neutral stage damage to the current action

- On `e530185`, a genuine Aura Sphere table returned rolls even when
  the fourth lookup argument requested Dragon Pulse. Reproduce with
  `node --test --test-name-pattern="authentic table" mechanics/stage_special_damage.test.cjs`.
  Lookup and diagnostic comparison now require an independently supplied
  current action. The fixture checks HP after an exact hit and refuses
  mismatched moves, IDs, forms, slots, turns, build context and prefixes.
- All 20 focused tests and 358 total JS tests passed, including 676 pinned
  calculator cell checks. Python with mechanics enabled passed 243 of 258,
  including the sprite symlink test. Optional PostgreSQL, ML, Spark and
  boto3/pyarrow checks accounted for 15 skips.
- Runtime wiring remains pending. The normalized joint roster lacks forms
  and current Special stages. See [[Stage Special Damage]]. No live or
  historical validation was attempted. Next step is independent review.

## Preserve the neutral opening at joint normalization

- The mechanics timeline initially failed the new opening test with a
  missing marker. It now marks only uninterrupted four-slot deployments
  at turn one. Each actor must match one canonical preview position.
  Action evidence and the normalized scenario share a single-use binding.
  Swaps, replacement entries, ambiguous forms and later turns withhold it.
- The public demo with synthetic sheets and opening stage changes passed
  through `attach_mechanics` and the Node review entry point. Normalization
  retained Incineroar SpA −2 and Arcanine SpD +3. Later turns had no
  opening snapshot. Removing the marker gave identical calculator output.
- 360 JavaScript tests passed, including current/future prefix isolation
  and foreign-battle, replacement, Illusion and malformed-stage controls.
  No damage consumer uses this evidence. Stable post-entry tracking is
  still required before runtime use. See [[Stage Special Damage]].
- With mechanics enabled, the first Python run saw a 503 instead of 200
  in the mocked staging recovery test. It passed in isolation and on the
  full rerun (244 passed, 15 optional PostgreSQL, ML, AWS/Arrow and Spark
  skips). No staging code changed. Independent review pending.

## First scheduled Aura Sphere in neutral replay scenarios

- At `287100c`, the integrated neutral replay returned a comparison but
  never looked up the requested Aura Sphere row. The new regression
  failed on that missing lookup. It now passes through the actual HP
  transition. A deliberately incorrect row withholds the comparison.
- A synthetic log through Python `attach_mechanics` and Node review used
  Lucario at SpA −2 against Tyranitar at SpD +2 and Incineroar at SpD 0.
  Removing the opening marker gave identical public calculator results.
- 364 JavaScript tests passed, including the pinned calculator grid,
  ordinary and critical branches, immunity, clipped KO, prefix isolation
  and controls for earlier actions, field, item and status evidence.
  No new moves or mixed-build behavior. See [[Stage Special Damage]].
- Python with mechanics enabled passed 244 tests including sprite symlink
  handling. The 15 optional skips require PostgreSQL, ML, boto3/pyarrow
  or Spark. Independent review pending. No historical or live validation.

## Opening Dragon Pulse

- Four integration checks failed on `d1d56de`. The shared first-action
  path now verifies Dragon Pulse and separates cached tables by move.
  Speed ties consume the row only in orders where the attack goes first.
- A synthetic log through Python `attach_mechanics` and Node review
  produced 17 distinct damage values for Lucario at SpA −2 against
  Arcanine-Hisui at SpD +2 and only zero against Clefable. Removing the
  opening marker preserved public output. Injected mismatched rolls
  withheld the whole comparison with no choices returned.
- All 369 JavaScript tests passed, including direct ordinary and critical
  oracle comparisons, immunity, shared-slot cache isolation, Aura Sphere
  and prefix controls. No changes to later actions or mixed builds.
- Mechanics-enabled Python passed 244 tests including the sprite symlink
  check, with 15 optional PostgreSQL, ML, boto3/pyarrow and Spark skips.
  Independent review pending. No historical or live validation.

## Keep turn-strip focus aligned during playback

- On `73cdacf` at 1440×900 and 390×844, starting playback and tabbing
  onto T1 left focus there after T2 became selected. Enter rewound to T1.
  The new [[Browser Smoke]] regression failed at both sizes.
- When playback advances, move focus only if the previously selected
  button still has it. Enter now pauses on T2, Home returns to T1 and
  document scroll stays within one CSS pixel. No layout, copy, sprite
  handling or analysis changes. See [[UI Design]].
- 94 frontend tests passed. Python review and public-demo suites passed
  52 tests with one optional ML skip, with mechanics enabled for review.
- Playwright 1.62 with system Chromium 156 passed the local review
  checks at both widths, authenticated synthetic preview and recorded-pair
  coaching. Static public demo checks passed at 1280×900 and 390×844.
  The CI browser bundle was absent. Physical phones, Safari, assistive
  technology and remote CI remain unverified.

## Neutral Seed Bomb against either opening opponent

- On `c3be9cd`, the synthetic packed Venusaur sheet left a living actor
  with no supported action. The same replay now compares Seed Bomb into
  Arcanine or Milotic alongside Rillaboom's Protect. Its raw prefix
  matches the completed replay. A pre-turn ability reveal withholds it.
- Verified target-specific ordinary and critical rolls with the pinned
  calculator, Protect branches, earlier KO, item and ability uncertainty,
  opening identity, cloned evidence and mixed refusal. The stricter audit
  assertions also passed separately after the full run.
- 371 JS passes and 245 Python passes with 15 optional skips. Chromium
  displayed Seed Bomb in paired choices at 390×844 and 1440×900 without
  horizontal page overflow. No historical or live evaluation. See
  [[Replay Decision Scenarios]]. Independent review pending.

## Upload recovery after a size rejection

- At 1440×900 and 390×844, submitting a synthetic file one byte over
  8 MiB left the previous uploaded replay visible on turn 2. The size
  check now clears the review and its perspective input through the same
  handler as a failed review request.
- Chromium regression uses the local mechanics server and synthetic demo.
  After rejection, switching to Player 2 and uploading again shows the win
  from turn 1. No model, private replay, physical phone or deployment tested.

## Synthetic decision acceptance check

Run from the repository root with the pinned mechanics dependencies installed.

```sh
VGC_TEST_MECHANICS=1 PYTHONPATH=tests python -m unittest test_review_mechanics.MechanicsTests.test_seed_bomb_opening_from_packed_preview
```

The synthetic opening compares two Seed Bomb targets under each shared
Flamethrower reply. With neutral builds, Arcanine ends at 124–165 HP when
Flamethrower targets Venusaur and 124–142 when it targets Rillaboom.
Targeting Milotic instead gives 0–170 HP for either reply with both Protect
outcomes included. Both HP and KO exchange intervals overlap or touch in
each comparison. A synthetic Sap Sipper reveal withholds the comparison
(`seed_bomb_opening_unverified`). Changing the current move, later turn
and winner leaves both opening reports unchanged. These are conditional
regression expectations only. No ranking or historical coverage was measured.

## Second Aura Sphere after Protect

The synthetic parser fixture produced one lookup against Arcanine at
−2 SpA and +2 SpD and two against Milotic at −2 and 0, unchanged after
adding current and future events. Successful Protect shields Arcanine
before lookup. The integration test independently checks normal and
critical rolls, tied orders and whole-comparison refusal on mismatch.
Other earlier actions, switches, mixed builds and second Dragon Pulse
remain outside this extension. See [[Stage Special Damage]].

## Second Dragon Pulse after Protect

Dragon Pulse now uses its own verified stage row under the same second
position conditions as Aura Sphere. The synthetic Lucario replay produced
one lookup against Arcanine (−2 SpA, +2 SpD) after Protect failed and
two against Clefable (−2 SpA, 0 SpD), both immune. Changing the current
and future events preserved those lookups and the comparison. Tied orders
where another attack intervenes remain excluded. See [[Stage Special Damage]].

## Second Aura Sphere after Seed Bomb

The synthetic replay with Leafeon and Lucario produced identical verified
lookups for both suffixes. Across the supplied responses, 60 targeted
Tyranitar at −2 SpA and +2 SpD and 68 targeted Incineroar at −2 and 0.
The fixture uses low starting HP on both allies to bound later damage
branches. A separate mixed-KO fixture verified only the 24 surviving
distinct-target branches. No change to Dragon Pulse or later positions.
See [[Stage Special Damage]].

## Second Dragon Pulse after Seed Bomb

The existing four-occupant check now permits Dragon Pulse under the same
conditions as Aura Sphere. In the mixed-KO fixture, only 24 surviving
branches used the table. Clefable remained immune. Both synthetic replay
suffixes produced 60 Tyranitar lookups at −2 SpA and +2 SpD and 68
Incineroar lookups at −2 and 0. Item, ability and Gravity controls produced
none. See [[Stage Special Damage]].

## Idle control under reduced motion

Chromium at 1440×900 and 390×844 showed “Idle on” while reduced motion
suppressed battlefield animations. The toggle now reports the effective
state and preserves the user's choice. The browser smoke changes the
preference during keyboard playback and checks the control, animation
count and pause behavior. See [[UI Design]].

## Coach wording for unconfirmed pairs

When the coach can compare two hypothetical pairs but cannot identify
either as the recorded play, the visible prompt now says so. The existing
shared-response and target checks still determine which rows appear.
Chromium at 1440×900 and 390×844 showed the distinction with and without
a logged Fake Out target. Neither fixture caused horizontal page overflow.

## Third Aura Sphere after two Protects

The synthetic replay produced eight verified Tyranitar lookups at −2 SpA
and +2 SpD across two responses and four guard outcomes. Changing the
suffix preserved the comparison. Tyranitar ended at 0–123 HP when targeted.
Targeting Milotic instead retained ordinary Protect handling and 94–170 HP.
The new path excludes recipients who attempted Protect. Tied orders and
mismatched rows withheld the whole eligible comparison. See [[Stage Special Damage]].

## Third Dragon Pulse after two successful Protects

Both synthetic replay suffixes produced two verified Tyranitar lookups
at −2 SpA and +2 SpD, one per opposing response. Tyranitar finished at
109–165 HP when targeted. Targeting Milotic used ordinary protection
handling and left 116–170 HP. Isolating the four guard outcomes confirmed
separate move tables and preserved Aura Sphere in every branch.
See [[Stage Special Damage]].

## Public demo opening comparison

The dedicated six-turn synthetic fixture in [[Public Demo]] supplies
pre-turn team sheets and explicit move targets. Both perspectives now
show a recorded pair and an alternative under one shared hypothetical
response. The local upload fixture is unchanged. Two static builds matched
byte for byte, including the original forest artwork. All 32 opening
attack sets matched separately calculated ordinary and critical rolls.
The static adapter preserves viewport height during turn navigation
after reading the longer opening comparison. No deployment performed.

PR #74 correction: restored the four-file export. Publication adds only
an empty `.nojekyll`. The embedded replay and reports matched the previous
fixture byte for byte. Chromium reproduced a lingering 1,382 px body minimum
after returning to the top on desktop. The adapter now releases that space
on upward scroll. Root and subpath checks selected all six turns for both
sides at 1440×900 and 390×844 with at most one pixel of vertical movement.

## Decision audit — isolated target changes

Added closed Aura Sphere and Dragon Pulse labels and counted direct target
changes under the same response once per physical turn. [[Decision Coverage Audit]]
records the separate public example views and refusal buckets. All seven
compared views of turns matched raw prefixes. The three historical checkpoints
were absent, so historical coverage was not remeasured. Next, distinguish
missing supported actions from enumeration limits before choosing a mechanics
extension. No mechanics or historical selection changes.

## Synthetic turn-five budget diagnosis

[[Decision Coverage Audit]] now distinguishes preflight selection from
engine and post-simulation limits. P2's minimum two-choice bound was
33,750 against 20,000. P1 lacked a second choice. Both refusals matched
raw prefixes. All six joint outputs per perspective matched the baseline.
No caps, profile selection, simulation or historical protocol changed.

## Public synthetic P2 turn five — Protect work bound

The unchanged selector now fits one additional same-response comparison
after refining the failed work estimate for a sole Protect and Rock Slide
response. [[Decision Coverage Audit]] shows all 16,996 transitions and
[[Replay Decision Scenarios]] explains the bound. All other 11 perspective
and turn mechanics records matched integration 963b76f byte for byte under
sorted JSON. The comparison is conditional on the existing neutral
assumptions. No historical or accuracy measurement.

Five alternating local P2 six-turn model-off `review_web.analyze` calls
per version, fresh Node process each time, verified all six mechanics rows
on every run. Baseline milliseconds were 551, 429, 413, 408, 423. Candidate
milliseconds were 658, 429, 773, 504, 787. Candidate median increased from
423 to 658 ms with the extra simulation. No errors or timeout changes.
These local timings do not establish a deployed latency bound.

## Replacement replay and perspective

In Chromium at 390×844 and 1440×900, changing perspective after choosing
a replacement sent the old replay once and closed setup. The full app now
clears that review on file selection. The browser regression holds the
review request and verifies the old result stays hidden, setup remains
available and only Analyze submits the newly selected file and perspective.
The synthetic-only preview retains its existing upload restriction.

## Replay selection during delayed reads

In local Chromium at 390×844 and 1440×900, a delayed startup example
fetch cleared a replacement file. Holding only the body left the filename
visible. Both paths submitted the stale example once. Repeating either
delay after the [[UI Design]] change preserved the file with zero stale
review requests. The guard covers pre-submission reads only.
