# Project plan

## Goal

Build a post-battle VGC replay review tool: ingest a completed Showdown replay, reconstruct observed turn states, identify review-worthy events and estimate winner probabilities. Eventually compare legal alternative decisions using a validated mechanics simulator. Team generation is deferred; retain the existing data platform and lead/selection benchmark.

**Revised deployment target (December 30):** January 11, 2027; January 4 private staging target. See below for release gates. The January 12 independent prospective evaluation remains separate and cannot be accelerated.

## Accelerated release milestones (December 30)

| Target | Deliverable and gates |
| --- | --- |
| Jan 4 | Free, private staging demo: reproducible launch/package, replay uploads, existing mechanics, optional locally authorized frozen-model inference, synthetic desktop and narrow viewport smoke tests, safe handling of upload data. |
| Jan 5–10 | Close deployment blockers; expand verified mechanics and bounded alternative comparisons; run security and browser regressions; prepare launch and rollback instructions; check hosting costs and asset/data rights. |
| Jan 11 | Deploy a usable post-battle MVP on suitable zero-cost hosting, with public access conditional on security, privacy and rights clearance. If clearance is incomplete, keep staging private and document the blocker. Mechanics-only is acceptable if models cannot be served safely. Clearly disclose exploratory model and conditional simulation limitations. |
| Jan 12 or later (UTC) | Independently evaluate frozen models only after the prospective Dec 27–Jan 10 window, adjacent-day context, complete verified receipts and sample requirements. Deploying the existing MVP does not unlock early evaluation. |
| Jan 18 | Follow-up polish and evaluation-driven improvements, if supported by evidence. |

Treat the Jan 11 release as the primary delivery deadline; defer comprehensive move grading, unverified mechanics, and major redesigns. No extra paid credits, new paid infrastructure or public private artifacts. Use included coding-agent allowances efficiently; coordinate independent branches and merge only verified changes. Review staging launch and access boundaries before release. This schedule supersedes conflicting older dated milestones in [[Winter Break Plan]].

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

## Milestone 2: Post-battle review (pivot December 25)

- [x] Build completed-replay HTML/JSON/log input and perspective-specific public turn timeline.
- [x] Track active species, reported HP, statuses, switches, forms, moves, faint events and observational review points.
- [x] Verify timeline parser on the private accepted checkpoint and synthetic tests.
- [x] Fit and evaluate an exploratory public-board logistic winner model against coin-flip and faint-only baselines with known-series temporal separation.
- [x] Implement a local replay-upload UI with evidence, timeline and probability chart; verify backend HTTP workflow.
- [x] Confirm downloaded HTML upload in the developer’s desktop browser.
- [x] Confirm initial BO1 probability chart and HP display in the developer’s desktop browser.
- [x] Show paired before/after turn estimates and signed change in the same selected-turn view.
- [x] Confirm before/after layout in desktop browser.
- [x] Explain signed probability contributions for the selected turn and its change; preserve model and feature contracts.
- [ ] Verify updated explanations and mobile UI in a real browser.
- [x] Repair escaped HP in downloaded HTML; train separate BO1 pilot with temporal game holdout, and verify format routing.
- [x] Persist versioned richer public turn features and outcomes in separate private Parquet tables with native Spark transformations and Python round-trip parity.
- [x] Integrate an opt-in, independently verified private turn lake into local Airflow orchestration.
- [x] Compare logistic regression, random forest and XGBoost using the new pre-turn dataset and series-aware evaluation.
- [ ] Expand the private dataset toward 1,000 accepted BO3; reserve an untouched later test window, assess calibration and sample bias.
- [x] Add optional pinned Champions calculator, conditional speed/type checks and known-move damage scenarios.
- [x] Import Showdown team exports, save named browser-local profiles, match replay preview and calculate supplied-set scenarios.
- [x] Repair reported M-D imports with a verified targeted catalog supplement and whitespace-tolerant parsing.
- [x] Add a separate observed item/ability timeline, entry-scoped Unburden, compatible Mega previews, and base-priority retrospective comparisons.
- [x] Add bounded incoming normal/critical damage and Assault Vest defense scenarios with parity tests.
- [x] Add supported conditional priority modifiers/prevention, weather/terrain speed and Mega-specific context.
- [ ] Validate against live Champions results; expand remaining dynamic item/ability effects, turn order, and type changes.
- [x] Run initial matchup-aware ablation on previously explored temporal holdouts; see [[Matchup Model]].
- [x] Freeze baseline and matchup candidate before an untouched prospective window (Dec 27–Jan 10 UTC); see [[Fresh Holdout]].
- [x] Prepare bounded, resumable prospective collection, with a date guard and adjacent-day context ([[Prospective Collection]]).
- [x] Add read-only verified prospective collection readiness status and a guarded full-collection evaluation entry point.
- [ ] Collect the prospective sample after the opening date; evaluate the frozen models only after the complete collection closes, with sufficient independently grouped samples in both formats.
- [ ] Validate richer battle-state semantics, legal actions, damage calculations, hidden information and random effects.
- [x] Implement bounded standalone fixed-damage action comparison; see [[Alternative Simulation]].
- [x] Integrate bounded same-target conditional damage comparisons and retrospective Protect scenarios into replay review.
- [x] Add conditional Choice Band/Specs damage adapters with pinned-reference parity.
- [x] Improve replay UI with selected-turn navigation, progressive disclosure, and accessible chart data ([[UI Design]]).
- [x] Redesign review as a light, Pokédex-inspired battle dossier with typed roster cards and optional base-stat bars.
- [x] Restructure the review into an editorial workspace with sidebar, central arena and turn-analysis rail.
- [x] Adapt the supplied Figma Community Pokédex and type-icon visual references into original type-themed battle profiles.
- [x] Replace the editorial dashboard with a game-style arena and optional local sprite import.
- [x] Implement the approved original forest arena, minimal coaching, playback and preview roster with details on demand.
- [x] Support automatic exact-form sprite lookup from an opt-in local Smogon checkout.
- [x] Make sprite scaling arena-relative and adjust woodland placement.
- [x] Animate logged action sequences and keep base-stat inspection in a nonmodal popover outside arena layout.
- [x] Add idle motion toggle and catalog-aware original move effects.
- [x] Reconcile replay board slots and use lightweight animation effects.
- [x] Fix stale roster-match badge and support nonmodal inspector without browser Popover API; reduce intermediate playback descriptor work.
- [x] Keep keyboard focus on the selected timeline turn during automatic advancement without scrolling the page.
- [ ] Verify animation pacing, inspector behavior and layout in desktop/mobile browsers.
- [ ] Verify updated grass placement and page fit on desktop and narrow browser viewports.
- [ ] Verify redesigned UI in a real desktop and mobile browser.
- [ ] Validate legal replay actions and damage inputs before ranking paired alternatives or coaching ratings.
- [x] Build bounded standalone paired-action scenarios with explicit switches, conditional Protect, discrete damage and response-specific HP/KO envelopes ([[Joint Action Scenarios]]).
- [x] Add a retrospective coaching overview with evidence-guided questions, category labels and turn navigation.
- [x] Integrate bounded pre-turn candidate evidence and neutral paired scenarios (not legal actions or move ratings); see [[Replay Decision Scenarios]].
- [x] Compose supported Choice Specs and Assault Vest modifiers with reference parity; add bounded reserve-switch scenarios and rerun historical coverage audit.
- [x] Withhold conditional calculations when unresolved recorded effects are active; add 26 explicit fixed-hit/no-secondary-proc moves, four terrains and supported miss branches.
- [x] Add bounded opponent-only spread damage, fallback under the transition cap, conditional speed items/Quick Feet, and evidence-first coaching.
- [x] Model narrow opening-turn Fake Out flinch and a deterministic bounded profile-search fallback.
- [x] Add separate conditional complete imported-active-build versus neutral-opponent comparisons.
- [x] Add conditional Helping Hand, strictly proven later-entry Fake Out, neutral paralysis branches and discrete opponent-build sensitivity examples.
- [x] Compare two own paired profiles against the same included opponent response in the compact coach.
- [x] Add neutral exact-speed conditional Tailwind with dynamic within-priority order, Trick Room, ties and interruption branches.
- [x] Add neutral Electroweb as a Speed-drop spread beside Icy Wind; keep Snarl excluded.
- [x] Add neutral Rock Tomb as a single-target Speed-drop attack; keep Snarl and Low Sweep excluded.
- [x] Add neutral Mud Shot as a single-target Speed-drop attack; keep Snarl and Low Sweep excluded.
- [x] Add neutral stage tables for Aura Sphere and Dragon Pulse with Snarl excluded.
- [x] Bind internal stage lookups to the expected neutral action, turn and active occupants.
- [x] Preserve verified neutral opening occupants and Special stages internally during joint normalization.
- [x] Verify first-action Aura Sphere and Dragon Pulse against the exact opening stage row before applying neutral damage.
- [x] Compare team-sheet Seed Bomb targets on verified neutral turn-one boards.
- [ ] Model other status/interruptions, dynamic imported-build modifiers and independently validated opponent build ranges.
- [ ] Generate replay-validated legal paired moves, switches, targets and plausible opponent responses; separate bad luck from strategic mistakes in coaching.

The January 11 deployment target is a usable retrospective review MVP with transparent evidence and exploratory probability estimates. Full counterfactual move grading is a stretch goal, not a prerequisite for delivery.

We will introduce cloud infrastructure and external dependencies only after validating the data and choosing the simplest suitable architecture.

See [[Home]] for current status, [[Data Sources]] for dataset provenance, and [[Session Log]] for development checkpoints.
