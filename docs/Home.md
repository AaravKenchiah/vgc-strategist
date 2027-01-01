---
title: VGC Strategist
tags:
  - vgc
  - project
status: in-progress
updated: 2026-12-31
---

# VGC Strategist

> [!abstract] Project objective
> Build a retrospective Pokémon Showdown replay analyzer that reconstructs public battle states, identifies review-worthy moments, estimates historical win probabilities, and ultimately compares alternative decisions with explicit uncertainty. No paid LLM credits are needed.

## Resume here

**Current milestone:** Post-battle replay review and turn-level modeling. Target MVP deadline: **2027-01-18**. See [[Winter Break Plan]].

Completed: repository setup, tested replay ETL, PostgreSQL relational model, analytical views, M-D collection, and local Spark/Parquet transformations. The latest private collection checkpoint contains 450 games (440 accepted, 415 BO3 across 219 known series and 17 UTC dates). The initial 350-replay checkpoint (343 accepted, 318 BO3) was verified with the normal Psycopg loader in a temporary PostgreSQL server and reconciled a duplicate-only rerun. Preview-only feature tables and separate outcome/selection labels use a chronological known-series split. See [[Spark Lake]] and [[M-D Collection]].

**Next action:** The initial private cloud lake is deployed, populated and verified (33 objects, 10 Glue tables and 18 successful Athena queries). The local Airflow DAG has passed a full private checkpoint run with AWS tasks skipped. A resumable local expansion runner and initial three-method recommendation benchmark are implemented. Four bounded batches added 97 accepted BO3 games. The replay review CLI, public-board model and richer local turn-state Parquet lake now run locally. The latter contains 6,314 turn-perspective rows in each of two separate feature/label tables. The fixed richer model comparison is complete: extended logistic has the lowest Brier score (0.18137), and random forest has the highest series-weighted turn accuracy (73.18%). Local replay upload interface (downloaded Showdown HTML, JSON or log) and portable extended-logistic inference are implemented and HTTP-tested; the developer confirmed HTML upload in a desktop browser. The escaped-HP parser fix and separate BO1 pilot passed local HTTP checks (60 training games, 28 later holdout games; 71.24% game-weighted turn accuracy and 0.178 Brier). See [[BO1 Model]]. Developer confirmed BO1 chart and HP display in Chrome. The selected turn now has a before/after estimate and net change alongside highlighted chart boundaries; developer confirmed the updated desktop layout. A local explainability panel now decomposes each starting probability against neutral 50% and its turn-to-turn change into signed model feature-group contributions; actual type matchups are not inputs to the fitted model. The optional local mechanics panel now shows species stats, type matchups, conditional speed, known moves and scenario damage; see [[Mechanics Review]]. The local team import and saved profile workflow now matches the selected player's preview and uses supplied sets for conditional damage and speed scenarios; see [[Team Profiles]]. A targeted M-D dex supplement fixes stale item and Heatran/Magma Storm imports without switching rulesets; mechanics coverage remains partial. Phase 1 now includes per-entry conditional Unburden, observed item evidence, compatible Mega preview/form scenarios, known nature with missing-SP range, and retrospective base-priority comparisons. Win-model features remain unchanged. Updated mechanics rendering and mobile layout still need developer browser verification. Parallel workstreams added incoming damage/Assault Vest scenarios, a research-only matchup model ablation ([[Matchup Model]]), and a standalone bounded alternative-action simulator ([[Alternative Simulation]]). The next parallel milestone adds bounded Choice Band/Specs damage support, conditional same-target known-move comparisons and a retrospective Protect scenario, with the probability model unchanged. The replay UI now prioritizes selected-turn evidence with keyboard navigation and progressive disclosure ([[UI Design]]). Pre-future baseline and matchup candidate are frozen for December 27–January 10 UTC ([[Fresh Holdout]]); the private seal is saved separately from the public repo. Collect untouched future games and wait until the window closes for prospective performance metrics; continue improving mechanics and UI independently. The latest sprint adds conditional priority, prevention and weather/terrain speed evidence, a retrospective coaching overview, and a standalone explicit paired-action sandbox for switches, Protect and discrete outcomes ([[Joint Action Scenarios]]). A dedicated bounded prospective collector is ready but date-gated; adjacent context means complete sources become available January 12 UTC or later ([[Prospective Collection]]). The optional local Airflow branch now builds and verifies the turn lake; the 350-replay private run produced 4,948 feature rows and matching labels. Replay-derived conditional candidate and paired action evidence is now integrated ([[Replay Decision Scenarios]]); actual coverage remains limited by missing/unsupported inputs. The interface now uses the approved illustrated woodland arena with minimal replay coaching, compact HP HUDs, playback controls, preview-roster strips and progressively disclosed analysis ([[UI Design]]). Optional authorized local sprite imports and a one-time ignored local Smogon checkout remain supported. The developer confirmed the local sprites render; responsive ground alignment, larger arena-relative sprites and compact wide-screen HUDs are implemented. Recorded action playback now animates logged moves, observed HP changes, faints and entries without changing analysis data. A separate native base-stat dialog prevents arena reflow. The revised visuals still need live desktop/mobile verification. Full replay-derived legal paired-action search, policy ranking, independently validated probability updates and causal coaching are not yet implemented. See [[Replay Interface]]. See [[Model Benchmark]]. Continue bounded expansion as needed. The deployed AWS snapshot remains the original validated 350-replay snapshot. See [[AWS Lake]].

> [!warning] Sample limitations
> M-D public uploaded games are not representative of all play. Keep BO1 separate, quarantine unsupported Illusion and incomplete/ambiguous cases, and avoid outcome or within-series leakage.

## Knowledge map

- [[project-plan|Project plan and milestones]]
- [[Winter Break Plan|January 18 delivery target and AWS cost guardrail]]
- [[engineering-decisions|Engineering decisions and tradeoffs]]
- [[Data Sources|Datasets and feasibility]]
- [[Replay Format|Replay format and parsing notes]]
- [[Replay Schema|PostgreSQL schema and event mapping]]
- [[Lead Pair Report|Opening-pair feasibility results]]
- [[ETL Feasibility|Replay ETL and quality audit]]
- [[M-D Collection|Current-format collection and audit]]
- [[Analytical Views|SQL and Python analytical reports]]
- [[Spark Lake|Validated Spark and partitioned Parquet]]
- [[AWS Lake|Private cloud data lake and deployment runbook]]
- [[Airflow Pipeline|Local orchestration and safety gates]]
- [[Recommendation Baseline|Leakage-safe historical choice prediction]]
- [[Replay Review|Retrospective analyzer and turn-state model]]
- [[Turn Lake|Versioned pre-turn feature and label tables]]
- [[Model Benchmark|Series-separated probability model comparison]]
- [[Replay Interface|Local upload and probability viewer]]
- [[Staging Deployment|Container packaging and private staging runbook]]
- [[BO1 Model|Separate best-of-one probability pilot]]
- [[Mechanics Review|Champions matchup, speed and damage scenarios]]
- [[Team Profiles|Showdown team import and saved local profiles]]
- [[Fresh Holdout|Frozen prospective matchup evaluation]]
- [[Prospective Collection|Date-gated private prospective collection]]
- [[Joint Action Scenarios|Explicit paired-action scenario sandbox]]
- [[Stage Special Damage|Isolated stage-indexed neutral special damage]]
- [[Replay Decision Scenarios|Conditional pre-turn replay comparison]]
- [[Decision Coverage Audit|Historical coverage and pre-turn invariance audit]]
- [[UI Design|Replay workspace design and accessibility]]
- [[Session Log|Session checkpoints and progress]]

## Latest checkpoint (December 26)

Supported simultaneous Choice Specs/Assault Vest scenarios, earlier-observed
reserve switch comparisons, and compact turn coaching are implemented.
Historical paired coverage is unchanged at 2 of 199 turns; the next priority is
common unsupported field/move mechanics and actual browser visual/performance
verification. The private model seal remains intact; read-only prospective
collection readiness checks are available. See [[Session Log]].

## December 28 checkpoint

QA fixes reset stale team-match status, provide a nonmodal stat-inspector
fallback, and reduce intermediate playback descriptor work. A separate
mechanics timeline now tracks unresolved recorded effects and withholds
conditional calculations while incomplete, without modifying the frozen
model parser. Replay scenarios support additional direct attacks, conditional
no-secondary-proc damage, supported miss branches, and four terrains.
Historical paired-action coverage rose to 7/199; the engine still does not
evaluate every legal action or grade moves. The guarded prospective evaluation
command requires all 34 verified checkpoints. Visual browser performance still
needs verification.

## December 28 coaching expansion

Added seven opponent-only spread moves with recipient-specific conditional
damage and an explicit computational fallback; paired scenario coverage
remains 7/199 while conditional action evidence rises to 145/199. All 31
historical raw-prefix checks match, including seven available paired turns.
Individual mechanics now incorporate conditional reported item/ability
damage effects and Choice Scarf, Iron Ball and Quick Feet speed handling.
The forest sidebar separates actual logged actions, random/interrupting
events and pre-turn conditional comparisons. The frozen probability models
remain unchanged. No further prospective checkpoint was due on December 28.
Live browser behavior and PostgreSQL integration remain unverified.

## December 28 support-action extension

Opening-turn conditional Fake Out, a bounded profile-search fallback, and a
separate optional complete imported-build comparison have been added. The
historical sample now supports paired scenarios on 11/199 turns with all 34
prefix checks matching. Tailwind-setting, Helping Hand, full dynamic statuses
and verified opponent build ranges remain future work. See [[Replay Decision Scenarios]].

## Planned scope

- Completed replay upload and player perspective selection, public turn timeline, event evidence and review opportunities.
- Turn-level win probability model with series-separated evaluation, uncertainty and later independent test window.
- Mechanics-aware alternative move comparisons only after validating state reconstruction, damage mechanics, legal actions, opponent responses and hidden information handling.
- Reproducible data platform and local UI. Preserve existing preview analytics and optional lead selection baseline; defer team generation.
- No live assistance, unvalidated mistake grades, guaranteed optimal moves or unsupported causal explanations.

## Learning workflow

For major technical changes, explain the problem, alternatives, decision, implementation, and tests. The developer should understand and participate in architecture decisions. Keep implemented functionality separate from proposed functionality.

## Source of truth

The tracked Markdown files in this folder and the Git history are durable project context. Start here in a new session, read relevant notes and inspect current code before making changes. Record substantive outcomes and next steps in [[Session Log]] and new design decisions in [[engineering-decisions]].

This repository is public. Do not store personal information, credentials, or private datasets here.

**Latest mechanics checkpoint (December 28):** Conditional Helping Hand, strictly proven later-entry Fake Out, neutral paralysis interruption, bounded opponent-build sensitivity and same-response coaching contrasts are implemented. See [[Replay Decision Scenarios]], [[Decision Coverage Audit]] and [[UI Design]]. The frozen inference and prospective holdout are unchanged. Next: broaden supported catalog/actions, dynamic turn ordering and browser verification.

**Follow-up:** Verified Latias/Latios review catalog and neutral dynamic
Tailwind are now supported. On the unchanged historical sample, paired
availability is 18/199, up from 11/199 before this work; sensitivity is
86/199, and all 45 tested earlier prefixes match. The next major gaps
are broader catalog support, dynamic imported-build mechanics, actual
legal-action reconstruction and browser/device validation.

**December 30 Electroweb:** Neutral Electroweb is now a Speed-drop spread
candidate beside Icy Wind. Snarl remains excluded. Known Electric immunities
on current targets or eligible opposing reserves are withheld, including
mid-turn ability reveals that survive a later switch-out. An observed
ability change on that reserve stays a conservative refusal; a later Static
label does not clear an earlier Lightning Rod conflict. Allied abilities
are not copied across sides. Publicly unknown abilities stay a neutral
assumption. Historical coverage was not remeasured.
See [[Replay Decision Scenarios]] and [[Decision Coverage Audit]].

**December 31 Rock Tomb:** Neutral Rock Tomb is now a single-target
Speed-drop attack beside Icy Wind, Electroweb and Scary Face. A positive
surviving hit drops the selected recipient’s Speed by one stage; misses,
Protect and KOs do not. Known Sheer Force, Shield Dust, Covert Cloak,
Flower Veil, Weak Armor and related prevention or trigger effects are
withheld on the current target or a known eligible reserve. Mixed builds
and standalone sensitivity stay excluded. Snarl and Low Sweep remain
unsupported. Historical coverage was not remeasured.
See [[Replay Decision Scenarios]] and [[Decision Coverage Audit]].

**December 31 Mud Shot:** Neutral Mud Shot is now a single-target
Speed-drop attack beside Rock Tomb, Icy Wind, Electroweb and Scary Face.
A positive surviving hit drops the selected recipient’s Speed by one
stage; misses, Protect, Flying immunity and KOs do not. Known Levitate,
Earth Eater, Air Balloon, Assault Vest, Stamina, Friend Guard, Berserk,
Disguise, Shuca Berry, Focus Sash and related Ground, special-damage,
survival or prevention effects are withheld on the current target or a
known eligible reserve. Mixed builds and standalone
sensitivity stay excluded. Snarl and Low Sweep remain unsupported.
A mid-turn Air Balloon reveal that later switches out stays sticky
reserve evidence and withholds Mud Shot. Historical coverage was not
remeasured.
See [[Replay Decision Scenarios]] and [[Decision Coverage Audit]].

**December 31 playback stability:** Recorded switch-ins during synthetic
Chromium playback now keep exact-form type labels and the base-stat
control. On 390×844 and 375×812 that removed a 70.39 CSS-pixel arena and
play-control jump after both player slots were replaced. This is a layout
check, not an FPS claim. See [[UI Design]] and [[Browser Smoke]].
Keyboard focus now follows automatic turn changes when the selected timeline button holds focus.

**Stage-indexed special damage** — A first scheduled Aura Sphere or Dragon Pulse on a
verified neutral opening uses a branded stage row after checking the
move, occupants and agreement with independently calculated damage.
Both moves qualify second after a single executed Protect or a nonlethal
Seed Bomb hit between the other two occupants.
Aura Sphere qualifies third only after both other occupants execute
Protect in an unambiguous order. Dragon Pulse additionally requires both
Protects to succeed. Other later actions and mixed builds retain the prior replay path.
Snarl remains unsupported. Historical coverage was not remeasured.
See [[Stage Special Damage]].

**Neutral opening Seed Bomb** — The paired review can compare either
opposing target under the narrow conditions in [[Replay Decision Scenarios]].
The synthetic regression is documented in [[Decision Coverage Audit]].
