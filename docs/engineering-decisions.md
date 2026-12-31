# Engineering decision log

This document records why each major decision was made, alternatives considered, and what could cause us to change it. It is a living document rather than a claim that later technologies are already implemented.

## 001: Begin with a small historical dataset

**Decision:** Start with the 324-battle VGC-Bench Regulation M-B file.

**Why:** It is small enough for quick feedback and manual verification. A parser can be developed and tested before scaling up.

**Alternative:** Immediately scrape new battles or download the entire archive.

**Tradeoff:** The small historical sample does not represent every regulation or current play. Broader data is required before training or evaluating generalizable models.

## 002: Preserve raw data separately from transformations

**Decision:** Use local raw and processed directories; keep both out of Git.

**Why:** We can rerun transformations when a bug is fixed, while keeping the original source intact. Git tracks reproducible code instead of bulky data files.

**Alternative:** Overwrite the source with a cleaned file.

**Tradeoff:** Multiple data copies use more disk space. The empty directories are retained with placeholder files because Git does not track empty directories.

## 003: Use Python's standard library first

**Decision:** Inspect JSON using Python's built-in json and pathlib modules.

**Why:** The first dataset is small and its structure must be understood before selecting processing tools.

**Alternative:** Start with pandas or a distributed Spark cluster.

**Tradeoff:** The simple loader reads the entire file into memory; large archives may need streaming or distributed processing later.

## 004: Separate prediction from optimization

**Decision:** Treat predicting what opponents are likely to select as a different problem from recommending our best selection.

**Why:** Historical choices are observations, not proof of optimality. Win rates are affected by player skill, team strength, match context, and selection bias.

**Alternative:** Recommend the most frequent historical leads directly.

**Tradeoff:** A stronger recommender requires additional evaluation, potentially simulation and damage calculations. Exact candidate performance is not established yet.

## 005: Defer cloud infrastructure and LLMs

**Decision:** Build locally for the feasibility milestone.

**Why:** No paid services are needed to determine whether the input data is usable. The project should demonstrate justified engineering choices, not unnecessary complexity.

**Alternative:** Provision a cloud data lake and warehouse immediately.

**Tradeoff:** Cloud experience comes later. After the data audit we can choose tools based on volume, reliability, automation, learning goals, and cost.

## 006: Handle missing backline and set information explicitly

**Decision:** Distinguish observed Pokémon from unrevealed selections. Do not guess hidden stat allocations or mark an unrevealed reserve as unselected.

**Why:** Ending a battle before every Pokémon enters the field can censor the observed selection. Team sheets do not always reveal all stats.

**Alternative:** Treat missing records as negatives or fill them without documenting assumptions.

**Tradeoff:** Some training labels will remain partial; filtering to complete observations may introduce bias. Measure completeness before modeling.

## Open questions

- Which regulation(s) have enough usable and sufficiently recent examples?
- How reliably can leads, team sheets, full selections and outcomes be extracted?
- Are best-of-three games or repeated matchups leaking across train/test splits?
- Which baseline methods and evaluation metrics are appropriate?

## 007: Keep project knowledge in a Git-backed Obsidian vault

**Decision:** Use `docs/` as the project vault. Version the notes with the code while keeping local Obsidian configuration out of Git.

**Why:** Requirements, tradeoffs, evidence, and next actions can be recovered across development sessions without depending on chat history or a paid sync service.

**Alternative:** Keep notes only in chat, or maintain a separate vault with its own paid sync.

**Tradeoff:** The repository is public, so only publishable technical context belongs in these notes. Use a separate private vault for sensitive material. Git synchronization must be performed before editing to avoid conflicts.

See [[Home]] for the index and [[Session Log]] for checkpoints.

## 008: Validate an opening-pair report before a general replay schema

**Decision:** Use the existing M-B JSON sample and standard-library Python to extract only opening lead pairs, reported per format and unordered species pair. Count one observation per player side, with a winner label resolved from the replay. Exclude ambiguous openings, outcomes and repeated exact logs.

**Why:** This is a small test of the data and a reproducible baseline. It keeps the existing dataset and avoids introducing DuckDB or a different older-regulation dataset just for this experiment.

**Alternative:** Adopt an already-parsed Parquet dataset and query it in DuckDB, or design the complete replay schema first. The former would save parsing effort but would introduce a second data source and not validate our raw replay logs; the latter requires more schema decisions.

**Tradeoff:** This script is deliberately not a full replay parser. It does not extract reserves, team sheets, stats or series identifiers. Exact duplicate log detection does not identify semantically duplicate replays. Different formats remain separate. Historical win rates, especially at low counts, are not recommendations or estimates of optimal lead choices.

See [[Lead Pair Report]] for the verified sample counts.

## 009: Use PostgreSQL for the normalized replay dataset

**Decision:** The developer selected PostgreSQL immediately for hands-on data engineering instead of local SQLite followed by migration. Define six related tables for games, sides, previews, pre-start OTS sets, set moves and observed selections. Keep outcomes in the battle and derive per-side labels and selection coverage in views. Use a local PostgreSQL 16 container with a persistent volume and loopback-only port.

**Why:** PostgreSQL provides practical experience in modeling, constraints, joins, indexes, transactions and operational setup while avoiding paid cloud resources. Explicit foreign keys preserve the source grain, and nullable details prevent inventing undisclosed information.

**Alternative:** SQLite would be available through the standard library and simpler to initialize; flat CSV output is useful for analysis but cannot enforce relational integrity. The narrow lead-pair report continues to use Python alone.

**Tradeoff:** PostgreSQL needs a running server and eventually a client driver. The current workspace provides neither PostgreSQL nor Docker. The migration and transactional SQL integrity checks are authored, but live PostgreSQL execution is pending. Keep Champions stat allocations out of this migration until encoding is verified. Cross-row validity and semantic duplicates remain parser/quality checks.

See [[Replay Schema]] for the data contract and [[Data Sources]] for the verified sample evidence.

## 010: Validate PostgreSQL through continuous integration

**Decision:** Run the existing Compose configuration and rollback-only SQL tests on a standard GitHub-hosted Ubuntu runner, using a randomly generated ephemeral password and deleting the runner's disposable database volume after each run.

**Why:** The development workspace cannot run Docker. A repeatable CI check verifies the actual PostgreSQL migration and constraints without requiring a persistent cloud database or a manual local test for every commit.

**Tradeoff:** CI validates an isolated database, not a developer's Mac or a persistent deployment. Real replay ingestion and local developer setup remain separate. Standard hosted runners on this public repository do not require a paid runner.

**Verified:** Initial workflow run 51221020213 completed successfully: seven Python tests, PostgreSQL startup, schema checks, and disposable database cleanup.

## 011: Parse records independently, then load each replay atomically

**Decision:** Split pure Python parsing and quality auditing from the PostgreSQL writer. Use a small Psycopg adapter with parameterized inserts and a transaction per battle. Preserve preview slot identity, resolve form changes from the active slot, and recognize forced switches and position swaps. Do not infer unknown team sheets or reserve selections.

**Why:** Parsing can be tested without a database, and relational data can be reloaded from preserved raw input. A per-game transaction prevents incomplete children on failure. Exact replay hashes ensure safe reruns; a competing ID or known series game is flagged rather than overwritten.

**Alternative:** Bulk COPY and staging tables would improve throughput on much larger data; the current sample is small. A single large transaction would provide all-or-nothing dataset import, but one invalid game would lose progress for every valid game. We prefer game-level atomicity and explicit failure reporting.

**Tradeoff:** Parser identity support is intentionally conservative; unsupported Illusion replacement is rejected, later form aliases require witnessed changes, missing OTS remains unknown, and Champions stat allocation semantics are deferred. An exact log digest cannot prove semantic deduplication. Ratings, current regulation coverage, and sampling bias are still unvalidated.

## 012: Collect current public replays by ladder format

**Decision:** Use the documented Showdown replay search endpoint and replay JSON endpoint for M-D, preserving separate BO1 and BO3 format labels. Use standard-library HTTP, a bounded collection batch, at least one second between completed requests, timestamp pagination, and an exact-log SHA-256 manifest. Keep raw logs and manifest locally ignored.

**Why:** VGC-Bench does not currently contain M-D. The live archive allows reproducible ongoing collection without scraping HTML or using paid services. A replay-level optional rating supports later coverage audits, not a per-player rating or pre-battle predictive input.

**Tradeoff:** The archive covers public uploaded replays only, not the complete ladder. Timestamp boundaries can omit same-second uploads, and recent samples are temporally concentrated. BO1 may not disclose OTS; prioritizing BO3 for complete sets introduces format and selection bias, so keep labels separate and measure coverage rather than inferring missing sets. Stop on access or rate-limit errors instead of bypassing restrictions.

## 013: Use a time-aware holdout grouped by known BO3 series

**Decision:** Audit accepted M-D BO3 games by UTC upload day and known series. For a candidate cutoff, assign a series to training only when its final observed game is before the cutoff; assign it to holdout only when its first observed game is at or after the cutoff; exclude crossing or unknown series. Keep BO1 separate. Audit repeated preview compositions and disclosed team signatures across series and partitions.

**Why:** Individual games in the same BO3 can share teams and players. A random game split could substantially overstate generalization. Series grouping and a prospective time cutoff reduce this specific leakage risk.

**Tradeoff:** Uploaded games may not include every game in a series. Timestamps are upload times, not independently verified battle times; incomplete archives can hide crossings. Reused species or disclosed sets are not proof of the same player, same team with hidden stats, or duplicate battle. Overlap counts are diagnostics, not deletions or evidence that all leakage is eliminated. No training results yet.

## 014: Milestone deadline and cloud cost gate

**Decision:** Target January 18 for the MVP, prioritize verified ingestion, S3, tested transformations, analytical SQL and orchestration, and use a USD 10/month gross AWS notification budget with actual thresholds at USD 5, 8 and 10. Confirm alerts before provisioning; cloud setup is not yet complete.

**Why:** Deliver a credible data engineering portfolio with a demonstrable recommendation baseline. Local Spark and Airflow keep learning practical before considering paid managed compute.

**Tradeoff:** Budget notifications are not a spending cap. Promotional credits may have restrictions. The schedule depends on source availability, verified model inputs, and the cost/setup gates; advanced model or hosting work will be simplified if necessary.

## M-D load verification

Use an exact row-multiset reconciliation scoped to the current input battle IDs, rather than whole-database aggregate counts. This detects incorrect values even when row counts agree and permits a database to contain other datasets. Re-run the loader and require duplicate-only results; report parser rejections separately, fail on conflicts, and never delete existing rows. Verify the six tables and the three outcome/selection views. A separate bounded live-source CI smoke workflow tests the current regulation without committing or publishing raw data; source outages do not block the historical CI workflow. The private full checkpoint has been verified in temporary standalone and networked PostgreSQL; the persistent Mac Compose database remains separate.

## Analytical layer

Use ordinary SQL views over the normalized schema, instead of duplicating data or adding a warehouse before it is needed. Separate regulation and ladder format; count eligible preview sides for descriptive usage, count only resolved wins/losses for win rate, and condition estimates on verified lead or bring evidence. Canonical sorted arrays preserve unordered leads and team compositions. Directed species matchups are preview co-occurrence, not individual combat outcomes. Keep raw counts and NULL rates for undefined denominators. The Python reference independently verifies SQL results and enables local reporting. See [[Analytical Views]]. For later model evaluation, compute outcome-dependent aggregate features exclusively on training groups and never use holdout outcomes.

## 015: Separate preview feature and post-battle label Parquet tables

**Decision:** Use an explicit side-grain schema and native Spark group/join and aggregation operations. Preserve the pure Python reference as an independent correctness oracle and use atomic staging for versioned Parquet outputs. Keep IDs as join/audit metadata, and separate full descriptive outcomes from train-only aggregates.

**Why:** This produces portable typed columnar datasets for eventual S3/Athena, reduces outcome leakage risk, and makes transformation changes testable against SQL/Python. A known-series chronological split protects against within-series overlap.

**Tradeoff:** Local Spark adds startup and shuffle overhead; the tiny dataset does not need distributed processing. Raw parsing still happens in Python memory. Repeated teams, incomplete series, public replay bias, missing OTS, and quarantined Illusion replacements remain limitations. No model should consume outcomes or its own labels via historical aggregates, even in training. Run warmed report-only timings and avoid presenting local Spark as a speed improvement without evidence.

## 016: Explicit cloud catalog and bounded on-demand SQL

Use CloudFormation for one private SSE-S3 bucket, Glue database and dedicated
Athena workgroup. Keep local Spark instead of paying for managed ETL; register
partition locations directly from validated Parquet rather than run crawlers.
Use full content-addressed snapshot prefixes, safe S3 partition paths and
conditional writes with SHA-256 conflict checks; use a separate table namespace
per snapshot. Enforce 100 MiB per-query cutoff, encrypted and expiring result
files. Entire local report parity is checked before publishing; live Athena
verification will compare counts by partition and exact report values.
Tradeoff: explicit metadata registration and old snapshot cleanup are our
responsibility; no live cloud verification is claimed until authenticated.

## 017: Local Airflow orchestration with immutable run checkpoints

Use Airflow 3.4.1 in an isolated local environment, with a manually triggered
six-task DAG and one active run. Preserve input checkpoint bytes, only collect
new BO3 games inside an atomic staging directory, fail on weak parser coverage
or missing temporal partitions, and reuse committed Spark output on retry.
Keep AWS publish and verify tasks disabled by default; require per-run opt-in,
a non-root named CLI profile, the existing bounded query and snapshot controls,
and no automatic cloud retries. A cron script has fewer dependencies; Airflow
adds visible task states and retry boundaries for the portfolio, not improved
compute speed. No paid managed Airflow, no automatic schedule, and no shared
mutable raw checkpoint are introduced. See [[Airflow Pipeline]].

## 2026-12-25 | Bounded expansion and transparent choice prediction

Use a serial, resumable CLI wrapping the existing pipeline's freeze/audit stages for multiple small collection batches, rather than a continuously scheduled crawler. This avoids rebuilding Spark after every 25 raw records, retains the original checkpoint and stops at a failed validation, external throttle or zero-growth batch. The local receipt and ZIP remain private and cannot trigger cloud writes. The final checkpoint can enter the same Airflow validation DAG.

Before choosing an ML architecture, compare species, pair and shrunk opponent-context historical choice baselines on the fixed chronological known-series split. This is preferable to a complex model on a small, repeatedly sampled set; it establishes a transparent reference without using outcomes or guessing unknown reserve labels. Report both side-weighted and equal-series-weighted metrics, and seen/unseen-team performance. This benchmark predicts what players selected, not which selection maximizes wins. Reserve a future independent test window before tuning.

## 2026-12-25 | Pivot to completed replay review

Preserve the existing lake and team-preview benchmarks, but prioritize retrospective turn analysis over a team generator or standalone pregame prediction. The first analyzer consumes local public replay data, reconstructs only observed active states and reports review opportunities without claiming a strategic error. Reusing the existing parser rejects unsupported identity substitutions and invalid openings; public visibility branches prevent private HP disclosure. Do not attribute individual move effects to turn-to-turn probability changes. Implement a simple no-intercept logistic public-board model with fixed smoothing/regularization and known-series chronological groups before adding mechanics simulation. The approach is cheap, inspectable and testable without new dependencies or AWS calls. It is intentionally weaker than a full simulator; do not grade mistakes until legal alternatives and opponent responses are validated.

## 2026-12-25 | Rich public pre-turn feature lake

Extend the existing review timeline with observed state mechanics rather than infer hidden stats, damage, legal actions or optimality. Record only prior move/reveal history and recognized field effects; keep unknown stages and incomplete mechanic coverage explicit. Compute symmetric numerical public-board differences using native Spark expressions from typed Python event reconstruction, with an independent Python derivation and exact Parquet round-trip comparison. Persist a separate outcome table keyed by battle, side and turn; group chronological series as before. Two perspective rows per logged turn are correlated, not independent samples. Keep this new lake separate from the previously published preview snapshot; do not change cloud tables or claim a Spark speedup, new model performance, or completed orchestration until verified.

## 2026-12-25 | Fixed probability model benchmark

Keep the original five-feature logistic reference and compare fixed regularized extended logistic, shallow random forest and XGBoost on the same series-separated public-state rows. Train with mirrored, equal-series weighted examples and enforce complementary estimates at inference; evaluate once per physical turn. Use Brier and log loss to choose a provisional probability-display candidate rather than accuracy alone. Extended logistic is preferred provisionally; the reused holdout cannot be the final selection evidence. Shared field features cancel for additive symmetric logistic but can interact in trees. Pin CPU dependencies separately from the base parser; no managed compute or new AWS writes. Keep weights private and require a new evaluation window before claiming generalization. See [[Model Benchmark]].

## 2026-12-25 | Local replay viewer and portable inference

Choose a small loopback-only Python HTTP service and dependency-free web UI instead of starting a second React/Streamlit stack or public API. Reuse the exact turn-lake row function at inference rather than reconstruct a second feature implementation. Export trusted training coefficients, scaling parameters, ordered schema and provenance into versioned private JSON; serving never deserializes pickle or imports ML dependencies. Restrict probability output to the evaluated M-D BO3 format and show timeline-only mode otherwise. The plot labels start-of-turn estimates, without fabricating a terminal probability or attributing differences to one action. Keep uploads ephemeral in memory, refuse nonlocal Host/Origin and bound request sizes. Actual browser smoke remains to be done on a machine with Chromium. See [[Replay Interface]].

## 2026-12-25 | Handle speculative browser sockets

Replace serial HTTPServer with loopback-only ThreadingHTTPServer; browsers can open speculative TCP connections without sending a request, which stalled the original server. Set a ten-second read timeout at handler setup and keep the existing request size, Host, Origin and static-path guards. This is still a local single-user development app. No new dependencies.

## 2026-12-25 | Native downloaded Showdown HTML import

The common downloaded replay is an HTML container with an inert text/plain script named battle-log-data. Use Python HTMLParser to extract one complete, inline, unique data block without rendering the upload, executing scripts, fetching resources or unescaping raw script entities. Reject missing, ambiguous or executable blocks. Share the container decoder between CLI and HTTP; route .html/.htm in the file picker. Retain size, completion, supported-format, visibility and model-domain checks. The supplied BO1 is useful for timeline analysis but does not justify BO3 model probabilities.

## 2026-12-25 | BO1-specific probability pilot

Keep the fixed BO3 benchmark unchanged and avoid cross-domain predictions. Use the same pre-turn vector and outcome separation for BO1; a game rather than a known series is its grouping unit, with a fixed UTC temporal split and exact-log deduplication. Write typed private Parquet via PyArrow at this small scale and check exact round-trip before evaluating the fixed logistic estimator. Set a minimum 50 train / 25 holdout game gate plus lower probability loss and paired game-bootstrap Brier improvement over chance. A passed gate allows an explicitly labeled exploratory display; it is not independent final validation. Keep model artifacts private and route with a separate --bo1-model flag. Fix escaped HP fractional separators narrowly in the HP parser; preserve raw uploaded HTML.

### Selected-turn probability boundaries (2026-12-25)

Show the existing pre-turn model probability immediately alongside the next observed turn start, not a newly fitted post-turn estimate. The interval includes all intervening recorded events and replacements; it is not a causal action score. The last logged turn shows the observed result, without an artificial terminal probability or delta. The chart highlights both boundaries and the board remains explicitly pre-turn. No model or server changes required.


### Grouped probability explanations (2026-12-25)

Use exact grouped Shapley decomposition on the existing symmetric logistic inference in probability space. Neutral reference uses two all-zero vectors, producing exactly 50%; change reference uses the prior observed vectors. Seven groups fully cover the 45-feature allowlist; enumerate only groups with nonzero logit changes. Contribution sums reconcile to actual estimates and changes, model weights and feature contract unchanged. This was chosen over raw coefficient ranking (which ignores standardization and probability nonlinearity) or a paid language model (which could invent explanations). Model attribution is not a counterfactual move evaluator: mixed states need not be legal, and information-count correlations are not strategic causes. No species/type matchup model or independent validation introduced.

## 2026-12-25: Local Champions calculator before counterfactual modeling

Use pinned open-source @smogon/calc 0.12.0 via an optional Node subprocess rather than reimplementing complex Champions damage arithmetic or introducing a hosted LLM. Stat Points differ from standard EVs. Keep the existing fitted model unchanged, and label zero-SP neutral no-item/no-ability scenarios as hypothetical. Report base type-chart coverage and conditional speed, and show only disclosed or observed moves; this provides transparent context before any validated legal move search. Costs: local dependency only, no cloud charges. See [[Mechanics Review]].

## 2026-12-25: Browser-local team profiles and supplied-set scenarios

Accept Showdown text exports plus replay JSON/HTML/log. Persist named profiles in browser localStorage only on explicit save, rather than a new database, account or cloud service; simple offline workflow, with browser/port-specific persistence and a user-managed backup tradeoff. Validate against the pinned Champions calculator, reject mismatched preview or exposed sheet fields, and preserve unknown missing allocations and opponent sets. Imported set attributes are starting-set scenario inputs, not verified dynamic state. Do not modify model predictions. See [[Team Profiles]].

## 2026-12-25: Regulation M-D catalog supplement

The pinned generation 0 dex lacks December additions. Keep its Champions formulas and use a narrow, source-verified reference-data supplement shared by team and replay mechanics rather than a blanket Gen 9 fallback or unsupported names. Recognize the eight new items, Heatran and related entries, and Magma Storm. The calc's Champions item mechanics are not all updated; avoid numeric imported Choice Band/Specs scenarios pending verified implementation. Preserve unknown SP and allow stray blank lines in pasted sets. See [[Mechanics Review]].

## Mechanics phase 1: additive observed-state and conditional Mega/priority scenarios

Keep the ML feature contract independent of new mechanics. An opt-in Timeline pass captures observed current items and ability evidence; no extra fields enter existing training rows. Unknown items remain null, observed absence is empty, and held-item evidence persists by side/species across entries (the supported format assumes distinct team species). Unburden is a conditional speed modifier only on current-entry logged loss with the assumed/observed ability; ability changes and switching reset it. A compatible imported Mega stone gates nature/SP projection and hypothetical Mega previews before an earlier Mega activation. Display actual logged move order and compare base-priority brackets with retrospective opponent actions, not guaranteed legal actions. Partial builds use explicitly labeled zero-SP damage rather than hiding a known nature and ability. Retain the pinned Champions engine rather than adding a second generation or patching its defense formula without parity tests; Assault Vest defensive damage and dynamic priority remain outstanding.


### Parallel mechanics, matchup research and alternative-action pilot

Keep the three contracts independent: optional action-time replay snapshots for incoming damage; an offline matchup feature ablation with unchanged serving artifacts; and explicit fixed-damage alternative inputs separate from replay inference. The narrowly scoped Assault Vest adapter has rounding/stage parity tests against the pinned reference engine, not live game validation. The current model is retained because neither paired grouped confidence interval excludes zero and the holdouts have previously been examined. The standalone simulator does not infer legal moves or rank real play from rounded HP and hidden sets. This avoids silently treating uncertain inputs as known.


### Parallel development: bounded alternatives, Choice items, prospective models and UI

Replay-backed alternatives compare supported same-target moves under a shared conditional build and form, using only options known before the turn. A narrow recorded-attack Protect scenario is retrospective and assumes a successful legal Protect without bypass; it is not a full joint-action simulator. No candidate is assigned a counterfactual win probability. The Choice Band/Specs adapter covers the supported category, item-state and modifier conditions; unsupported interactions fail closed. Reference-calculator parity is not validation against live Champions battle results.

Keep the current serving models unchanged. Freeze the research-only baseline and matchup candidate before December 27 UTC and evaluate once after January 10 UTC on new games, with historical ID, normalized log and series exclusions and a minimum of 25 groups per format. Report overall and phase-specific calibration plus paired grouped uncertainty. Keep fitted parameters, prior record identifiers and the seal private. The frozen code must match; the seal's local digest is not a trusted timestamp. See [[Fresh Holdout]].

Use UI UX Pro Max for the local interface; preserve the offline dark theme, prioritize selected-turn outlook and evidence, disclose details on request, and include accessible chart values and keyboard navigation. No external fonts, scripts or paid services. See [[UI Design]].


### Parallel development: conditional priority, explicit paired scenarios and data readiness

Use separate conditional effective-priority and prevention details alongside the base move bracket. Uncertain grounding, modifiers, target state or unsupported moves cannot establish execution order or legal actions. Add weather/terrain speed multipliers only in bounded known-ability cases, retain observed order separately, and show assumptions in the UI. Keep model features untouched.

Implement a standalone joint-action sandbox that requires explicit eligible pair profiles, living roster IDs, current/max integer HP, fixed effects, effective order inputs and target-identity-specific discrete damage outcomes. Voluntary switches precede moves in the restricted hypothetical scenario; compare HP/KO envelopes separately for each supplied response. Retargeting, dynamic effects and legal replay action generation remain unsupported. No win estimates, rankings or probabilities are assigned to hypothetical actions. See [[Joint Action Scenarios]].

The review UI now surfaces observed event prompts and modeled shifts separately, with turn selection, accessible labels, and conditional reasoning, not blame or causal grades. The existing model remains unchanged. The local turn-level Spark Lake is a separate opt-in Airflow branch using the same frozen checkpoint and full independent PyArrow row verification, with no publication or retraining. The future model experiment uses a dedicated date-gated private collector, not the training pipeline. It fixes the bounded daily candidate selection and includes adjacent context; the full source list cannot be accessed before January 12 UTC. See [[Prospective Collection]].


### Pre-turn conditional decision evidence and replay bridge

Keep candidate generation separate from retrospective events and compare only explicitly supported actions in a coherent neutral hypothetical board. Do not mix imported exact stats with neutral HP or unknown opponent builds. Do not consume a current-turn or future move when proposing options. Conditional candidate evidence (including reserve evidence) is not legality; unavailable turns remain explicit. Bound profile enumeration and outcome work, keep the existing model unchanged, and use per-response envelopes rather than assigning win percentages or rankings. See [[Replay Decision Scenarios]].


### Light replay dossier visual direction

Make the turn-start battle board the primary workspace, with the estimate chart/turn navigation alongside and progressively disclosed analytical evidence below. Use an original light visual identity, local system fonts and original textual emblems rather than reproducing game art. Only slot/species-aligned catalog evidence can add types or complete base stats; never infer missing HP or copy prior turn data. Base stat bars represent species metadata, not current boosted or imported allocated stats. This is a display-only change; the model seal, probability inference and mechanics behavior remain untouched.

### Editorial workspace rather than stacked dashboard cards

Use the installed UI/UX Pro Max design-system guidance to prioritize a unified stage and compact navigation over repeated nested panels. Preserve every upload, team, turn, review and conditional scenario control; make unavailable model state explicit without reserving empty chart space. Use original visual treatments and local assets only. Require a browser visual review before claiming polish; DOM regression tests alone are not visual validation.

### Figma visual references, not copied assets

Use the supplied reference designs to guide the original profile-led layout, colored type medallions and typography. Do not import Pokémon character artwork, branding or copied icon vectors from the reference files. Keep local-only abstract geometric marks and explicitly labeled type information. A matching catalog entry supplies the theme; an unavailable or invalid type uses a neutral profile.

### Local sprite import and game-style battle arena

Keep the arena independent of external sprite hosts and third-party artwork.
Support explicitly user-selected PNG/WebP files through session-scoped object
URLs, exact species/form matching, bounded input sizes and fallback monograms.
Allow blob URLs in the image CSP directive only; do not upload or persist
sprite files. The game-style layout replaces permanent sidebar navigation
without changing the model or reconstruction contract.

### Illustrated replay first, analytics on demand

Adopt the developer-approved woodland mockup as a distinct game companion
interface. The forest illustration is an original local asset; the viewport
shows observed active state rather than simulating a game or asserting exact
positions. Keep evidence prompts brief and preserve all detailed analysis
behind native disclosures. Playback advances only recorded turn-start states;
roster strips show observed preview only. Keep original artwork separate from
user-authorized, session-scoped sprite imports and avoid third-party requests.

### Optional local sprite pack rather than a bundled artwork mirror

Use explicitly authorized sprites from the developer's local sparse checkout.
No transitive asset download during replay analysis, no hotlinking, no external
asset requests, and no third-party sprite artwork added to the public index.
Match observed species/forms exactly, serve only indexed local raster assets,
and preserve manual imports as overrides. The startup index avoids one HTTP
404 per missing species and keeps the browser's restrictive CSP unchanged.

### Arena-relative sprite sizing and grounding

Use responsive CSS rather than pixel coordinates, image editing or scripted
battle positioning. Scale sprite slots to the arena width, bottom-align the
original sprites and keep the foreground modestly larger than the opponent.
Inset each formation from the forest trunks and compact HUD rows where space
permits. Preserve natural content flow for base-stat disclosures and narrow
viewports rather than hiding overflow. Grounding depends on the source art
and transparent margins; visual QA remains required.


### Recorded event playback, not battle simulation

Use original CSS sprite cues and a cancellable sequence of recorded public
events; model and mechanics calculations never consume the presentation-only
frame. Update only observed slot/species/HP fields, omit unsupported interim
status/boost assumptions, and reconcile at the next observed snapshot. A
logged target does not establish a hit or explain later damage. Native dialog
for one species' base stats avoids arena reflow, retains keyboard dismissal and
focus management, and pauses playback. No new external assets or dependencies.

### Terminal playback and missing artwork

Do not treat the last turn's start as the end of playback. Allow a final
one-turn action sequence, render the observed end snapshot and label the
actual result separately from estimates. Use a question mark for absent or
failed exact-form artwork, not an unrelated species or a remote lookup.

### Nonmodal contextual stat inspector

The developer rejected the modal overlay as visually separate from the battle.
Use a compact anchored popover with no page dimming or layout reflow instead.
Preserve stat provenance, dismissal, and keyboard access; invalidate the
popover on board replacement rather than displaying stale species details.

### Move-aware presentation motion

Reuse the pinned Champions move catalog in the optional mechanics adapter
rather than maintain a second move dictionary or fetch assets. Align metadata
to the original ordered move event with exact slot/species/move identity.
Treat missing metadata conservatively. Use visually distinct original
CSS effects without attributing HP changes to a target or guessing spread
coverage. Add an accessible idle toggle and respect reduced motion.

### Stable replay DOM and compositor-friendly effects

Reconcile four observed slots instead of replacing the arena on every
damage event. This removes unnecessary sprite source assignments and
animation resets while preserving exact forms and snapshot-based state.
Prefer transform/opacity keyframes and avoid forced layout except for
restarting an identical consecutive effect. Keep hidden chart draws out
of the normal selection path.

### Independent stat modifiers and reserve-switch scenarios

Compose supported Choice Specs and Assault Vest adjustments before a single
calculator clone, applying each independent stat's rounding and stage logic.
Validate paired modifiers against the pinned reference; withhold unsupported
interactions rather than approximate them silently.

Allow a hypothetical switch only to an earlier-observed identity-stable living
reserve with supported last-known status and HP fraction. Recompute fixed damage
for every supported incoming recipient; discard duplicate entrants. Deduplicate
identical HP successors without changing the outcome envelope, and enforce a
bounded transition count. Do not mistake this for a legal-action search.
The historical sample still has two paired-scenario turns.

### Prospective readiness without opening the window

The collector status command verifies the private frozen seal and completed
source checkpoints without writing, making network requests or scoring outcomes.
The fixed collection schedule and single-use evaluation remain unchanged.

### Unresolved recorded effects are not absence

Keep an independent optional mechanics-only context tracker outside the
frozen parser and model features. Track scoped persistent effects and observed
temporary effects with conservative lifetime boundaries; withhold conditional
damage, effective priority, speed, action evidence and pairs when context is
incomplete. Factual species and recorded events remain visible. This guard
cannot recover hidden or entirely omitted effects.

### Exclude guaranteed stat-drop spreads; add Aura Sphere (December 30)

Do **not** allowlist Snarl or other opponent-only spreads whose successful
hits always lower an opponent stat stage. The replay joint engine conditions
optional secondaries on not triggering and does not model guaranteed same-turn
stat changes before later attacks; approximating those effects as random or
absent would misstate damage envelopes. Add **Aura Sphere** to the fixed
direct allowlist instead (pinned Champions 80 BP special, no guaranteed
battle effect). Allied-target spreads stay excluded. No model-feature or
prospective-evaluation change.

### Conditional fixed-hit expansion and terrain

Extend only the replay-linked neutral paired engine with explicitly
allowlisted attacks. Optional secondary effects are conditioned on no proc;
include a distinct no-damage miss outcome for selected inaccurate moves.
Do not infer outcome probabilities or propagate unmodeled stat/status/flinch
changes. Use pinned calculator terrain interactions for each original and
hypothetical switched recipient. No change to frozen model features.

### Guarded prospective evaluation workflow

Keep frozen evaluation code and its seal unchanged. Add an operational
wrapper in the collector that requires all 34 source receipts and adjacent
context close, serializes evaluation against collection, and passes only
those exact source paths to the frozen evaluator. The legacy evaluator is
not hardened until after the prospective window; the wrapper is the
required workflow, not a security boundary.

### Preserve bounded simulations as mechanics expand

Spread multiplicity increases possible outcomes. Use the pinned doubles
reference separately for one and two living recipients, with independent
roll branches and recipient-specific switch maps. When expanded deterministic
sampling exceeds the transition cap, retry only the original non-spread
profiles. Count omitted eligible profiles across both sets and withhold
incomplete optional spread actions. Do not increase the global budget,
truncate actual outcomes in included profiles, or rank moves.

### Coaching evidence and full-prefix checks

Display factual moves and interruptions separately from a conditional
pre-turn comparison; no inferred misplay or causal change in win probability.
Validate every historical turn with an available paired simulation against its
raw earlier prefix, plus one fixed midpoint per replay. Prefix equality is a
targeted anti-hindsight check, not a guarantee of legality or simulator accuracy.

## Bounded fallback search and separate mixed-build scenario (December 28)

Keep the original sampled rectangle and non-spread retry to preserve existing
comparisons. When neither fits, use cached conservative computational bounds
on a small deterministic subset, choose a feasible shared opponent-response
rectangle, and grow by action diversity. Exhaustive enumeration is too costly;
policy-based response ranking is not yet validated. A bounded computational
selection can favor cheap outcomes and is not representative of play.

Do not silently replace neutral scenarios with actual-set arithmetic. Expose
a separate optional imported-vs-neutral scenario, fail closed for missing
stat allocations and unsupported effects, and label assumptions distinctly.
Do not use prospective outcomes to tune the probability model or selections.

## December 28 — Keep new mechanics separate from frozen inference

Add only evidence-gated Helping Hand, narrow replacement Fake Out and
neutral paralysis branches to paired simulations, with bounded computation
and no assigned likelihood. Dynamic Tailwind requires in-turn reordering,
so it remains unsupported. Add discrete opponent stat-allocation examples
as a separate direct-damage sensitivity result instead of inferring unseen
opponent stats or assigning a distribution. The coach may contrast two
included actions only under the same opposing response, selected in
report order, not by outcomes. Existing model artifacts, feature contract,
prospective seal and AWS resources remain unchanged.

## December 28 — isolated review metadata and exact dynamic ordering

Use a small local review overlay for independently verified Latias/Latios
species, stones and signature moves. Keep the sealed inference catalog and
features untouched. For neutral Tailwind profiles, retain the original
static solver for all other cases and require exact speeds, a per-state
side mask, priority-consistent orders and pre-paralysis speed rounding.
Expand the conservative branch-work estimate (factorials of priority
groups) without raising the transition cap. Conditional interruption and
successful activation remain discrete, unweighted hypotheses.

## 2026-12-30 | Container packaging for private staging

Ship the replay-review MVP as a **small OCI image** (Python 3.12 + Node 22 copied from the official `node:22-bookworm-slim` image, pinned `npm ci --prefix mechanics`) rather than ad hoc host installs, curl-pipe shell NodeSource bootstraps, or a second web framework. Default **loopback** binding auto-configures exact trusted `Host` and `Origin` values; binding `0.0.0.0` in the container **does not** disable checks — operators must set `VGC_TRUSTED_HOST` / `VGC_TRUSTED_ORIGIN` to the host-facing published loopback port (compose wires `REVIEW_PORT`). Add minimal **`GET /api/health`** (`{"status":"ok"}` only, same gate as other routes) and **`python -m src.deploy_smoke`** for synthetic `demo.log` upload verification with matching headers. Never bake models, private replays, sprite artwork or credentials into the image; mount authorized JSON at runtime only. Document remaining gaps (no auth, no rate limits, not production-hardened) instead of implying public readiness. See [[Staging Deployment]].

## December 30 — replay selection is not section navigation

Do not jump the viewport when selecting a turn from the analytical roadmap.
Keep the selected button focused and preserve its position when content above
the selection changes layout. Reserve playback-caption space beneath the
controls so entering or pausing a recorded action does not displace the
toolbar. Explicit analytical navigation opens the relevant disclosure,
pauses playback, focuses with preventScroll, then performs one deliberate
scroll with reduced-motion support. This avoids browser-fragment history and
automatic focus-scroll side effects without introducing routing or a new UI
framework. Keep uncertainty visible in compact summaries and all technical
assumptions accessible in native disclosures; never discard scenario evidence
or model caveats to achieve a smaller UI. See [[UI Design]].

## December 30 — neutral Electroweb Speed-drop spread

**Decision:** Admit Electroweb only as a neutral Speed-drop spread, reusing
the verified Icy Wind exact-speed path. Keep Snarl excluded.

**Why:** Champions Electroweb always drops Speed by one stage on a connected
hit and does not change later damage through Sp. Atk. The existing Speed
stage engine can represent that drop. A guaranteed Sp. Atk drop cannot be
approximated as absent without misstating later special-damage envelopes.

**Alternative:** Treat Electroweb as an optional no-secondary-proc spread, or
add Snarl with a no-drop branch. Both would invent outcomes the engine does
not simulate.

**Tradeoff:** Mixed imported builds, standalone sensitivity, item/ability
interactions and later-turn Speed stages remain withheld. Electric
immunities and Charge are refused rather than modeled, including on known
eligible reserves that a hypothetical switch could expose. Reserve ability
evidence is sticky for a side-scoped identity: an ever-known Electric
conflict or an observed differing or uncertain ability change withholds
Electroweb rather than treating the latest label as the return-state
ability. Publicly unknown abilities stay a neutral assumption, not inferred
identities. See [[Replay Decision Scenarios]].

## December 31 — neutral Rock Tomb Speed-drop direct attack

**Decision:** Admit Rock Tomb only as a neutral single-target Speed-drop
attack, reusing the verified Icy Wind/Scary Face exact-speed path. Keep
Snarl, Low Sweep and other guaranteed Speed-drop attacks excluded.

**Why:** Champions Rock Tomb always drops Speed by one stage on a connected
hit and does not change later damage. The existing Speed-stage engine can
represent that drop on one selected recipient. Treating it as an optional
no-secondary-proc attack would invent a no-drop branch the published rule
does not allow.

**Alternative:** Add Low Sweep at the same time, or model Rock Tomb as a
fixed-hit direct move with the Speed drop omitted. The first widens scope
beyond one verified scenario; the second would misstate later turn order.

**Tradeoff:** Mixed imported builds, standalone sensitivity, item/ability
interactions and later-turn Speed stages remain withheld. A known conflict
on one current target withholds that recipient only. Known eligible
reserve conflicts, including Weak Armor, use side-scoped sticky evidence
and withhold Rock Tomb rather than modeling mid-turn Defense or Speed
triggers. Publicly unknown abilities stay a neutral assumption, not
inferred identities. See [[Replay Decision Scenarios]].

## December 31 — neutral Mud Shot Speed-drop direct attack

**Decision:** Admit Mud Shot only as a neutral single-target Speed-drop
attack, reusing the verified Rock Tomb exact-speed path. Keep Snarl, Low
Sweep and other guaranteed Speed-drop attacks excluded.

**Why:** Champions Mud Shot always drops Speed by one stage on a connected
hit and does not change later damage. The existing Speed-stage engine can
represent that drop on one selected recipient. Treating it as an optional
no-secondary-proc attack would invent a no-drop branch the published rule
does not allow. Flying Ground immunity is already a pinned calculator
zero-damage outcome.

**Alternative:** Add Low Sweep at the same time, or model Mud Shot as a
fixed-hit direct move with the Speed drop omitted. The first widens scope
beyond one verified scenario; the second would misstate later turn order.

**Tradeoff:** Mixed imported builds, standalone sensitivity, item/ability
interactions and later-turn Speed stages remain withheld. A known conflict
on one current target withholds that recipient only. Known eligible
reserve conflicts, including Levitate, Earth Eater, Air Balloon, Assault
Vest, Stamina, Berserk, Disguise, Shuca Berry and Focus Sash, use
side-scoped sticky evidence and withhold Mud Shot rather than modeling
Ground immunity, special-damage reduction, survival items or mid-turn
threshold triggers. Weak Armor is physical-only and is not treated as a Mud
Shot conflict. Mid-turn item reveals are retained from the strict earlier
event prefix, including after the holder switches out; unbound, lost,
changed or ambiguous reserve item reports withhold Mud Shot rather than
inferring hidden item absence. Publicly unknown abilities stay a neutral
assumption, not inferred identities. See [[Replay Decision Scenarios]].

## December 31 — playback keeps catalog HUD after a recorded switch

**Decision:** When a playback frame shows a species that was not on that
slot at turn start, reuse an exact species/form catalog record already
present in the same report. Prefer the current slot match, then any
same-species record. Do not copy another species’ types or stats.

**Why:** Turn-start `mechanics.boards` still describe the previous
occupant. Looking up only that slot and the new species dropped type
labels and the 44 px base-stat control, which shortened the arena by
70.39 CSS pixels on narrow viewports and moved the playback toolbar.

**Alternative:** Reserve empty HUD space without restoring catalog labels,
or rebuild catalog data in the playback frame itself. Empty space would
hide a real evidence gap; inventing a new catalog payload would duplicate
the existing report.

**Tradeoff:** Catalog facts remain species/form records, not hidden battle
information. If the report never observed that exact form, the slot still
shows no types or base-stat button. See [[UI Design]].

## December 31 — isolated stage-indexed neutral special damage

**Decision:** Add a separate internal 13×13 Aura Sphere damage table keyed
by exact current attacker Sp. Atk and recipient Sp. Def stages. Do not
wire it into replay decisions, joint scenarios, mixed builds, Snarl or
public ranking.

**Why:** The joint engine still reuses pre-turn damage rolls. A later
Sp. Atk or Sp. Def change would make those rolls stale. An exact
stage-indexed lookup is the bounded prerequisite for any future
same-turn special-damage update. Interpolating neighboring rows would
not be verified calculator math.

**Alternative:** Enable Snarl now, or recompute every joint-engine attack
from live stages. Both would change existing scenarios and widen scope
before the isolated table is verified.

**Tradeoff:** Only neutral Aura Sphere on an empty field is supported.
The adapter is synthetic-only and does not improve historical coverage.
Snarl and other guaranteed stat-changing moves remain excluded. See
[[Stage Special Damage]].

## December 31 — brand generated stage tables and reject forged inputs

**Decision:** Brand builder-generated Aura Sphere tables in a private
WeakSet, require exact own-key allowlists, and accept only dense bounded
roll arrays. Keep the adapter unwired.

**Why:** Independent probes cloned a table, mutated rolls, accepted
sparse HP arrays, extra build keys and a non-boolean completeness flag.
Those fail-open paths would treat forged damage as verified math.

**Alternative:** Re-scan every cell on each lookup, or leave cloned
tables usable. A full scan is unnecessary once only branded tables are
accepted; accepting clones would keep the fail-open path.

**Tradeoff:** Callers must keep the original generated table. Diagnostic
stale comparison and caller-marked prefix snapshots remain synthetic
helpers, not replay evidence. See [[Stage Special Damage]].

## Pin Dragon Pulse in the isolated stage table

The builder checks each exact move name against its own Champions ID,
type and power before calculating any cells. A general Special category
filter could admit secondary effects or alternate defensive stats.
Dragon Pulse shares Aura Sphere's neutral assumptions and table format.
The replay allowlist stays separate. See [[Stage Special Damage]].

## Bind stage tables to the expected current action

A private brand proves who built the table. Two genuine tables can still
describe different moves or different occupants of the same slot. Require
the consumer to supply an independent action and validate it under the
same neutral contract as the builder. Snapshot only primitive identities.
This sacrifices reuse across turns and switches to catch stale bindings.
Keep runtime integration pending the roster and stage inputs described in
[[Stage Special Damage]].

## Preserve opening evidence separately from simulated state

An active ID in replay joint scenarios names a slot. It can refer to a
different occupant after a switch. For an uninterrupted opening, preserve
the observed form, preview position and exact Special stages separately
on the normalized scenario. Bind the evidence once by object identity to
avoid sharing records across battles with identical teams. Withhold later
turns until stable entry tracking is available. This keeps the public
roster and damage enumeration unchanged. See [[Stage Special Damage]].

## Verify Aura Sphere only before any preceding action

Without switches, the first scheduled move sees the same occupants and
Special stages as the verified opening. This gives the joint engine one
safe point to apply a branded Aura Sphere row. Requiring exact agreement
with the existing independently computed set preserves the transition
budget and the damage evidence returned to callers. The extra calculator
work is bounded to one table per ordered pair per eligible opening.
Later moves cannot rely on this proof. See [[Stage Special Damage]].

## Separate opening damage tables by move

Lucario can have both Aura Sphere and Dragon Pulse in the same supplied
choices. A cache keyed only by the two slots would return the first
move's table for the second move and invalidate the comparison. Key the
opening cache by exact move and ordered slots. Both moves share the same
execution guards and independent roll check. See [[Stage Special Damage]].

## Limit Seed Bomb to verified neutral openings

A fixed-power noncontact hit can use existing direct damage and Protect
resolution. The bullet flag and Grass typing make ability evidence material.
Require the existing uninterrupted opening binding at normalization and
withhold the move if any active build indicates item or ability effects.
This rules out switch recipients and imported scenarios without extending
the simulator to model ability-triggered immunities or boosts.
See [[Replay Decision Scenarios]].
