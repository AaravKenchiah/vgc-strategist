# Historical decision evidence coverage audit

Research-only smoke audit of the new `action_evidence` and replay-linked `joint_scenarios` integrations. This is not a probability benchmark, legality validation, coaching score, or independent test of predictive accuracy.

## Reproduce locally

```sh
python -m src.audit_replay_decisions
python -m unittest discover -s tests -p test_audit_replay_decisions -v
```

The read-only audit uses the three existing, manifest-checked M-D raw checkpoints, explicitly rejecting uploads on or after December 26 UTC. It does not use the prospective collector/window, frozen models, post-cutoff records, AWS, or external requests. Input: 413 unique raw records, 406 accepted by the existing parser. Select 12 completed games per format by a fixed salted replay-content SHA-256 order; use at most one game in each known BO3 series. Assess p1 only, no imported team; actual starting sheet evidence is preserved. Run the existing local Python review and Node calculator integration. Report only aggregate counts, categorical reasons and elapsed time. No IDs, logs, teams or outcomes are exported.

## Verified historical run

All 24 sampled games reconstructed with mechanics enabled. Wall time: 16.15 seconds in the development environment. Five synthetic audit tests passed.

| Measure | BO1 | BO3 |
|---|---:|---:|
| Games | 12 | 12 |
| Logged physical turns | 109 | 90 |
| Games with any conditional action evidence | 11 | 12 |
| Turns with any conditional action evidence | 49 (45.0%) | 87 (96.7%) |
| Turns with reserve evidence | 25 | 35 |
| Turns with joint scenarios | 0 (0.0%) | 2 (2.2%) |
| Earlier-prefix invariance checks matched | 12/12 | 12/12 |

Availability counts indicate the presence of at least one conditional candidate, **not** a complete or legal action list. Joint results have much stricter requirements: support for every living actor, supported field context and sufficient paired actions. Only 2 of 199 turns reached this stage. This low coverage is a useful development finding and must not be hidden by presenting the sandbox as a generally applicable replay analyzer.

| Joint scenario unavailable reason | BO1 turns | BO3 turns |
|---|---:|---:|
| Unsupported recorded field/weather/side context | 16 | 48 |
| No conditional pre-turn evidence | 60 | 3 |
| At least one active actor lacks supported direct attack/Protect | 25 | 19 |
| Active species or form missing from catalog | 5 | 14 |
| Missing active HP | 3 | 1 |
| Fewer than two supported own paired choices | 0 | 3 |

Candidate records include targets and repeated sightings across turns, so counts are not distinct moves or distinct decisions. BO1: 185 candidate records (124 conditional, 61 unsupported), plus 447 outside-allowlist move records. BO3: 328 candidate records (269 conditional, 59 unsupported), plus 978 outside-allowlist move records. Most withheld candidate records were associated with uncertain actor identity or catalog coverage (57 BO1, 54 BO3, with overlapping reasons possible).

## Prefix check and interpretation

For each integrated game, select the predetermined middle-index turn independently of mechanics results. Re-feed the raw protocol only up to its turn-start marker, building the same mechanics payload as production and retaining only pre-start team sheets, earlier logged events and the selected start snapshot. The selected turn has no events, and all subsequent turns are removed. Compare both evidence and joint output exactly against the full replay. All 24 matched, including one available joint scenario. The five synthetic tests additionally verify deterministic series selection, date rejection, selected/future/outcome mutation invariance of the raw prefix, aggregate reason censorship and joint/evidence consistency.

This is a targeted read-only invariance check, not a proof of leakage absence in every turn, all parser features, or the probability model. It does not validate the correctness of hypothetical damage, legality, action likelihoods or the chosen alternatives. The small convenience sample is not population-representative; BO1 and BO3 differ in public sheet availability, and imported roster context could change coverage. Prioritize expanding safely supported direct moves and field-effect handling, catalog/form fidelity and explicit uncertainty before considering broader paired-action claims. The frozen independent future model evaluation is unaffected.

## December 26 reserve-switch rerun

After adding hypothetical earlier-observed reserve switches, rerunning the exact historical audit on the same 24 games and 199 turns took 27.07 seconds (not a controlled performance benchmark). Conditional evidence coverage remained 49 BO1 and 87 BO3 turns; paired scenarios remained 0 BO1 and 2 BO3 turns. All 24 middle-turn prefix checks still matched, including the one available joint result. No coverage gain was demonstrated by this sample.

The main remaining paired-scenario declines were unsupported field effects (64 turns across formats), missing conditional pre-turn evidence (63), an actor without supported action (43), missing catalog form/species (19), missing HP (4), and fewer than two own choices (4). These counts are exclusive per-turn stop reasons, not a causal attribution of all mechanics limitations. Add commonly occurring field/move mechanics with parity tests before broadening or ranking simulated decisions.

## December 28 guarded mechanics and move expansion rerun

The same 24 historical games and 199 turns were re-audited after adding 26
explicit moves, terrain handling, selected miss branches, and the independent
guard for unresolved recorded effects. Elapsed time 39.64 seconds (not a
controlled performance benchmark).

| Measure | BO1 | BO3 | Total |
|---|---:|---:|---:|
| Conditional action evidence | 55/109 | 84/90 | 139/199 |
| Joint scenarios | 0/109 | 7/90 | 7/199 |
| Middle-turn prefix equality | 12/12 | 12/12 | 24/24 |

Paired coverage increased from 2 to 7 turns (3.5% of this sample). None of
the selected middle-turn prefixes had paired scenarios in this run; equality
checks therefore did not validate an available joint result. The leading
exclusive stop reasons were an actor without a supported action (82 turns),
no conditional evidence (45), missing catalog species/form (27), unsupported
field context (23), and unsupported status (8). Unresolved recorded effect
context withheld action evidence on 28 BO1 and 62 BO3 turns (may overlap with
stop reasons). This is more conservative, not necessarily more complete.
No prospective logs, predictive accuracy, legal move ranking, or live-game
parity were evaluated.

## December 28 spread expansion and full-available-prefix rerun

Same 24 games/199 physical turns, elapsed 38.98 seconds (not a controlled
performance benchmark). Added seven opponent-only spread moves. An initial
integrated run lost four available paired turns because the extra damage
branches exceeded the computation budget. A deterministic non-spread
fallback restored those four without increasing the limit.

| Measure | BO1 | BO3 | Total |
|---|---:|---:|---:|
| Conditional action evidence | 61/109 | 84/90 | 145/199 |
| Joint scenarios | 0/109 | 7/90 | 7/199 |
| Non-spread budget fallback | 0 | 4 | 4 |
| Earlier-prefix equality | 12/12 | 19/19 | 31/31 |
| Available joint prefix equality | 0/0 | 7/7 | 7/7 |

Compared to the preceding checkpoint, candidate evidence increased by six
physical turns; joint coverage stayed at 3.5%. The prefix test now covers
all available paired scenarios as well as predetermined midpoints. All
checks passed. It does not prove correctness of legal action lists, hidden
information, damage or opponent choices, or predictive performance. Remaining
stop reasons include missing supported actor actions (82), unavailable
conditional evidence (39), missing catalog entries (32), and unsupported
field context (23). No prospective outcomes were inspected.

## December 28 bounded profile search

On the same historical 24-game, 199-turn sample (no imported sets), 145
turns retained conditional action evidence and 11 supported paired scenarios
(previously 7): BO1 1/109, BO3 10/90. Four turns used the new bounded
diverse-profile selection and four the existing non-spread retry. All 34
raw-prefix checks matched, including all 11 supported paired turns.
Coverage is still low; this measures availability and independence from
current/future log actions, not move quality or model accuracy.

## December 28 support, interruption and build sensitivity

Same fixed historical sample (24 games, 199 physical turns), no imported
teams. The sample does not represent all players, sets or mechanics.

| Measure | BO1 | BO3 | Total |
|---|---:|---:|---:|
| Conditional action evidence | 61/109 | 84/90 | 145/199 |
| Paired scenarios | 1/109 | 12/90 | 13/199 |
| Opponent-build sensitivity | 21/109 | 64/90 | 85/199 |
| Sensitivity attack comparisons | 55 | 150 | 205 |
| Raw-prefix equality | 16/16 | 24/24 | 40/40 |
| Available paired prefix equality | 1/1 | 12/12 | 13/13 |
| Available sensitivity prefix equality | 7/7 | 21/21 | 28/28 |

Paired availability rose from 11 to 13 turns (6.5% of the sample);
20 conditional support action instances appeared. Most remaining exclusive
stop reasons are actors without a supported candidate (85), no evidence
(39), missing catalog species/forms (33), and unsupported context (23).
Elapsed time 48.50s, not a controlled performance benchmark. Prefix
checks include all paired turns, midpoint turns and at most one additional
sensitivity turn per game if needed. Neither coverage nor prefix equality
establishes correctness of strategic choices or probability calibration.

## December 28 review-only catalog follow-up

The same fixed historical sample with the verified Latias/Latios local
overlay gives 145/199 evidence turns, 17/199 paired turns (BO1 1, BO3 16),
86/199 sensitivity turns (BO1 21, BO3 65) and 212 sensitivity comparisons.
Missing-catalog declines dropped from 33 to 23; all 44 prefix checks
matched, including 17 paired and 32 sensitivity cases. Elapsed 43.17s
(not a controlled benchmark). No model catalog or holdout data changed.

## December 28 dynamic Tailwind follow-up

Same historical 24-game/199-turn sample:

| Measure | BO1 | BO3 | Total |
|---|---:|---:|---:|
| Conditional action evidence | 61/109 | 84/90 | 145/199 |
| Paired scenarios | 1/109 | 17/90 | 18/199 |
| Included dynamic Tailwind | 0 | 4 | 4 |
| Conditional Tailwind action instances | 2 | 8 | 10 |
| Opponent stat sensitivity | 21/109 | 65/90 | 86/199 |
| Sensitivity attack comparisons | 55 | 157 | 212 |
| Raw-prefix equality | 16/16 | 29/29 | 45/45 |
| Available paired prefix equality | 1/1 | 17/17 | 18/18 |
| Available sensitivity prefix equality | 7/7 | 26/26 | 33/33 |

Elapsed 61.93s alongside other tests, not a controlled benchmark.
Conditional paired coverage is still only 9.0% of physical turns; this is
not predictive accuracy or evidence of optimality. Candidate and included
counts are separate: computational selection can omit Tailwind profiles.
No prospective replay outcomes inspected.

## December 30 Aura Sphere fixed direct / Snarl exclusion (synthetic verification only)

Private M-D raw checkpoints are not present in this environment, so the
fixed 24-game historical sample was **not** rerun. Synthetic Node tests
verify Aura Sphere conditional evidence and joint feasibility, negative
refusal of guaranteed stat-drop spreads (Snarl), pinned-calculator spread
parity for existing allowlisted moves, allied-target spread refusal and
existing prefix-invariance fixtures. **Historical paired coverage was not
measured** for this change.

## December 30 replay-only direct priority extension (synthetic verification)

Add Ice Shard, Shadow Sneak and Vacuum Wave to the conservative replay-only
fixed-hit allowlist. All three are standard single-target +1 priority moves
with 40 base power, 100 base accuracy and no inherent secondary effect, checked
against the pinned Champions calculator and the Champions-specific move
reference ([Ice Shard](https://serebii.net/attackdex-champions/iceshard.shtml),
[Shadow Sneak](https://www.serebii.net/attackdex-champions/shadowsneak.shtml),
[Vacuum Wave](https://www.serebii.net/attackdex-champions/vacuumwave.shtml)).
This supports earlier-observed or provided move candidates, not arbitrary legal
moves. Retain existing neutral-build, prevention, field and eligibility
assumptions; moves with action-dependent or guaranteed secondary effects are
not added. Synthetic tests check pinned normal/critical rolls, grounded
Psychic Terrain prevention, and strict earlier-observation and selected-turn
prefix invariance. Private historical checkpoints are unavailable; **historical
coverage was not remeasured**. No prospective evaluation or frozen model changes.

## December 30 Thunder/Hurricane weather-dependent accuracy (synthetic only)

The replay-only direct candidate set now includes Thunder and Hurricane. The
pinned Champions calculator lists both as special 110-base-power direct
attacks, and the Champions move references confirm that each can miss outside
rain ([Thunder](https://www.serebii.net/attackdex-champions/thunder.shtml),
[Hurricane](https://www.serebii.net/attackdex-champions/hurricane.shtml)).
In the fixed recorded-weather scenario, include a zero-damage accuracy miss
outside rain, but not during RainDance. No branch probability is assigned.
Type immunities and Protect remain separate; increased accuracy does not
bypass either. Optional paralysis/confusion is explicitly conditioned on not
triggering, and weather-changing actions, unmodeled abilities, and unsupported
recorded context remain outside this scenario. Synthetic tests compare pinned
normal/critical damage in five weather states, rain immunity, rejection of
unknown weather, earlier-observed candidate admission, and selected-turn prefix
invariance. **Historical coverage was not remeasured**; the private checkpoints
and prospective models were not accessed.

## December 30 bounded neutral Grassy Glide priority (synthetic only)

Grassy Glide now has a replay-only conditional attack candidate. The pinned
Champions calculator supplies 55 base power and physical Grass damage; the
[Champions move reference](https://www.smogon.com/dex/champions/moves/grassy-glide/)
and existing priority-evidence adapter establish +1 priority when the user is
grounded in Grassy Terrain and ordinary priority otherwise. Neutral paired
scenarios require agreement between **known pre-turn** priority evidence
and the neutral no-ability/no-item species grounding calculation. Unknown
grounding or contradictory evidence is not substituted with a guess; the
mixed imported-build paired variant withholds Grassy Glide. The fixed terrain
assumption remains, and no terrain-change action is added. Synthetic tests
compare calculator rolls and execution order for grounded Rillaboom in
Grassy Terrain and outside it, refuse missing/conflicting priority evidence
and mixed scenarios, and test pre-turn evidence and suffix invariance.
Historical/private checkpoints were not accessed; **historical paired coverage
was not remeasured**. This is not reconstructed move legality.

## December 30 neutral Wide Guard side-support (synthetic only)

Wide Guard uses the pinned Champions status move at +3 priority and the
[Champions move reference](https://www.smogon.com/dex/champions/moves/wide-guard/).
Only a known pre-turn candidate at neutral base priority, targeting its own
side, is supported. If the user executes in time, the side is protected from
existing opponent-only spread attacks for that turn, including when only one
recipient remains; direct attacks are unaffected. Duplicate activation does
not stack protection; the last-action branch adds no protection. Existing
faint, flinch and paralysis interruption paths apply, and there is no inferred
PP, protection-chain odds, bypass, or future-turn state. The mixed-build
paired variant remains unsupported. No allied-target spread or Quick Guard is
added. Synthetic tests cover both allies, direct damage, a faster Fake Out,
duplicate setup, one recipient, wrong priority/side, suffix invariance, and
side-target UI labels. **Historical coverage was not remeasured**.

## December 30 neutral Quick Guard side-support (synthetic only)

The pinned Champions status move Quick Guard uses +3 priority; the
[Champions move reference](https://www.smogon.com/dex/champions/moves/quick-guard/)
confirms side protection against attacks with positive original or altered
priority after activation this turn, with no additional protection from a
duplicate or last-action attempt. The bounded neutral engine models this
separately from Wide Guard: supported opposing positive-effective-priority
attacks are blocked after execution, including conditional Grassy Glide priority
and Fake Out. Ordinary direct and spread damage are not blocked by Quick
Guard. Faster Fake Out, paralysis and faint interruption use existing branches;
no protection breakers, allied-target attacks, additional status moves or
future-turn protection counter are inferred. Only known +3 pre-turn support
targeting the setter's own side is admitted, and the mixed-build paired
variant remains excluded. Synthetic tests cover positive and ordinary priority,
faster interruption or successful prevention, duplicate and combined guards,
wrong side/priority, blocked/unknown context, prefix invariance and UI labels.
**Historical coverage was not remeasured**.

## December 30 neutral Feint protection break (synthetic only)

The pinned Champions catalog marks Feint as a 30-base-power physical Normal
attack at +2 priority with `breaksProtect` enabled. The
[Champions move reference](https://www.smogon.com/dex/champions/moves/feint/)
establishes conditional protection removal after a successful hit. The
replay-only neutral paired candidate bypasses modeled Protect/Quick Guard;
on positive damage it removes the hit recipient's Protect and its team's
Quick/Wide Guard for the remaining turn, **not** a partner's individual
Protect. Zero damage from immunity or priority prevention does not clear
protection. Faster Fake Out, fainting, and paralysis use the existing
interruption paths. This narrow extension includes only known pre-turn
opposing-target candidates with verified +2 priority and does not extend the
mixed-build scenario, standalone interval sandbox or additional protection
mechanics. Synthetic engine and replay tests verify partner follow-up,
separate individual/side protection, zero damage, Psychic Terrain,
Ghost immunity, pinned rolls, mixed exclusion and suffix invariance. UI labels
the conditional effect, not guaranteed execution.
**Historical coverage was not remeasured**.

## December 30 neutral Body Press (synthetic only)

The pinned `@smogon/calc@0.12.0` Champions move entry identifies Body Press
as 80-base-power physical Fighting with `overrideOffensiveStat: "def"`.
The installed Champions damage implementation (`calculateAttackChampions`)
uses the attacker's Defense stage/stat and the normal physical burn modifier;
normal and critical damage are independently calculated in the paired
scenario with supported recorded screens. Body Press is admitted only as a
known pre-turn opposing-target candidate in the neutral no-item/no-ability
scenario. Complete supported stat stages and field context are required.
The matched imported-build variant and standalone opponent-build sensitivity
withhold Body Press; no item/ability interactions or real Defense SP are
inferred. Synthetic tests show the candidate becomes available after earlier
move evidence, compare pinned calculator rolls, distinguish Defense stage
from Attack stage, verify burn, Reflect and type immunity, and reject
incomplete context. Current-turn events and subsequent turns cannot alter the
pre-turn result. Historical paired coverage was not remeasured.

## December 30 neutral Foul Play (synthetic only)

The [Champions move reference](https://www.smogon.com/dex/champions/moves/foul-play/)
and pinned calculator identify Foul Play as a 95-base-power physical Dark
attack with 100% accuracy, ordinary priority, and the **recipient's** Attack
stat and stat stage as the offensive stat source. The user's burn applies;
the target's burn does not lower this attack's damage. This is supported
only for conditional opposing-target candidates in the neutral no-item/no-
ability paired scenario. The existing switch abstraction recalculates rolls
for confirmed prior reserve recipients with zero stages; Helping Hand uses
separately calculated boosted rolls. Imported-build pairs and standalone
opponent sensitivity remain excluded. No actual Attack SP, legality, damage
odds, or move quality are inferred. Tests use normal/critical calculator
parity, both users' status, positive/negative Attack stages, Reflect,
recipient-specific switch calculations, Helping Hand ordering, earlier-only
evidence and a synthetic loopback upload. Unknown context withholds the
scenario. Historical paired coverage was not remeasured.

## December 30 neutral Psyshock (synthetic only)

The [Champions move reference](https://www.smogon.com/dex/champions/moves/psyshock/)
and pinned calculator identify Psyshock as an 80-base-power, 100%-accurate
Special Psychic attack with ordinary priority and
`overrideDefensiveStat: "def"`. It uses the user's Special Attack but the
recipient's Defense stat and stage, not Special Defense. Its Special
category still means Light Screen, not Reflect, reduces noncritical damage;
physical burn damage reduction does not apply. Known pre-turn opposing-target
candidates are admitted in neutral paired scenarios only. Switch-recipient
rolls and separately calculated Helping Hand rolls follow the existing
bounded paths; imported-build and standalone opponent sensitivity remain
excluded. In particular, no Assault Vest or other build interaction is
inferred. Tests compare pinned normal/critical rolls, stage and screen
distinctions, burn, Dark immunity, switches, Helping Hand order, incomplete
context, prefix invariance, and a synthetic loopback replay upload. Historical
paired coverage was not remeasured.

## December 30 recorded neutral Gravity field (synthetic only)

The [Champions Gravity reference](https://www.smogon.com/dex/champions/moves/gravity/)
establishes grounding and the 0.6 evasion modifier. The pinned calculator
`Field.isGravity` path honors grounded terrain interactions and removes the
Ground immunity supplied by a Flying type. A complete **recorded pre-turn**
Gravity effect is now supported only in the neutral paired variant. With
zero accuracy/evasion stages, a separate verified list of existing attacks
with accuracy at least 60% loses the no-damage accuracy miss branch.
[Thunder](https://www.smogon.com/dex/champions/moves/thunder/) and
[Hurricane](https://www.smogon.com/dex/champions/moves/hurricane/) still may
miss in sun (50% before the Gravity modifier). Actual abilities/items,
Gravity setup or expiration during a hypothetical turn, and additional
actions remain outside the comparison. The field is held fixed; mixed and
standalone opponent sensitivity continue withholding Gravity.
Synthetic tests compare pinned normal/critical direct and spread rolls,
one/two target spread calculations, Psychic Terrain prevention, grounded
Grassy Glide priority evidence, missing stages/unsupported field refusal,
prefix invariance, and a synthetic HTTP upload with recorded Gravity start
and end. Historical paired coverage was not remeasured.

## December 31 neutral Weather Ball (synthetic only)

The [Champions Weather Ball reference](https://www.smogon.com/dex/champions/moves/weather-ball/)
establishes a 50-base-power Normal Special attack at ordinary priority and
100% accuracy in clear weather. Under ordinary Sun, Rain, Sandstorm, and
Snow the attack becomes Fire, Water, Rock, and Ice respectively, at 100
base power. The pinned calculator's Champions path supplies the effective
type and power; the adapter also checks the reported type and the power
for positive rolls against the verified fixed weather mapping before
accepting the candidate. Only the neutral no-item/no-ability paired
scenario is enabled. Weather changes during a hypothetical turn, weather
suppression or other ability/item effects, Hail/extreme/unknown weather,
mixed-build pairs and standalone opponent sensitivity remain unsupported
for Weather Ball. Existing recipient-specific switch/Helping Hand paths
use the same recorded weather. Synthetic tests compare pinned normal and
critical rolls, clear-weather Ghost immunity versus rain damage, protected
targets, recipient-specific switch calculations, Helping Hand ordering,
earlier-only evidence and a synthetic loopback HTTP replay with recorded
weather onset and end. Historical paired coverage was not remeasured.

## December 31 closed capability coverage counters (synthetic validation only)

The existing historical audit now additionally records once per **integrated
physical turn** (the existing p1-only review, examining both sides together)
the following fixed, closed-label counts for Fake Out, Feint, Grassy Glide,
Body Press, Foul Play, Psyshock, Weather Ball, Tailwind, Helping Hand, Wide
Guard and Quick Guard:

- `tracked_conditional_turns:<label>`: at least one pre-turn conditional
  candidate of that capability.
- `tracked_blocked_turns:<label>`: at least one candidate explicitly blocked.
- `tracked_unsupported_turns:<label>`: at least one unsupported candidate
  or unsupported declared/earlier-observed move; `tracked_withheld_turns`
  is the union of blocked/unsupported, not their sum.
- `tracked_joint_included_turns:<label>`: at least one compared joint own
  choice or shared opposing response actually contains that capability. This
  is an evaluated profile, not proof that the action executes, is legal,
  optimal, beneficial, or the only available alternative. A tracked included
  capability without any conditional pre-turn evidence fails the audit.

The denominator for these counters is `integrated_turns`; conditional and
included can also be compared to measure the represented fraction of
**offered capability-turns**, not unique decisions. Counters overlap between
statuses where multiple actors/targets have different evidence; repeated
actors, targets and profiles are not counted again for the same capability
and status on one physical turn. A missing count is zero. The separate
`recorded_gravity_turns` denominator counts integrated physical turns
with recorded Gravity at their start; `recorded_gravity_joint_available_turns`
counts the subset with any supported pair, not the number of attacks that
benefit from Gravity. Weather Ball unsupported-weather, verified neutral
metadata/priority, runtime budget and known recipient-damage declines map
to fixed refusal categories. Unknown and non-string refusal reasons still map to catch-all labels
without echoing input; malformed action name/kind values do not create keys.
Only exact display labels and their fixed packed Showdown ID aliases (for
example `Helping Hand` / `helpinghand`) map to capability labels and neutral
metadata reason categories. Malformed individual unsupported-move entries
retain their legacy length count but contribute no inferred tracked label;
malformed structural actor/action/profile/response shapes abort with a
generic error rather than report partial counts. Previous aggregate keys
remain available.

The deterministic three-turn **synthetic-only** production-path test calls
the actual parser, Node mechanics adapter and raw-prefix audit on fabricated
public-format inputs. It checks two conditional/included Weather Ball turns,
one withheld turn under an intentionally unsupported Hail context, and one
Gravity-context turn with an available pair. Two available joint prefix
checks matched. A second two-turn synthetic open-sheet fixture uses the packed ID
`helpinghand`: it verifies one conditional Helping Hand turn and one
unsupported turn after the partner faints, with no blocked turn. A separate
fixture checks repeated/blocked/unsupported/included counts, exact closed
reason mapping, malformed shapes and unknown-label censorship.
Use `VGC_TEST_MECHANICS=1 python -m unittest discover -s tests -p test_audit_replay_decisions.py -v`
after installing the pinned mechanics dependency to reproduce these checks.
No historical or prospective data was accessed or measured for this update;
this is a reporting/validation improvement, not an accuracy, historical
coverage-increase, or performance claim.

## Neutral Scary Face speed-stage alternative (synthetic only)

[Champions Scary Face](https://www.smogon.com/dex/champions/moves/scary-face/)
is a 100%-accurate ordinary-priority status move that lowers the selected
recipient's Speed by two stages. Protection prevents it. The pinned
Champions damage calculator identifies the Normal, non-damaging move but
does not encode the Speed drop; the reviewed rule is implemented explicitly,
not inferred from calculator damage metadata.

The bounded scenario admits **opposing targets only** from supported pre-turn
move evidence, ordinary priority 0, known Speed stages and zero accuracy/
evasion stages; no imported-build or standalone sensitivity support. The
explicit paired engine requires caller-confirmed neutral speed stages,
exact raw/effective Speed and starting Tailwind state. All other item/ability
and field effects remain excluded. Known indicated stat-drop prevention,
reflection or triggered effects withhold the affected candidate. Successful
execution on a living unprotected target lowers the stage by two, clamped at
-6. The branch state retains the stage for order calculation: recompute
effective Speed after stage modification, then Tailwind, then paralysis
rounding. Both tie orders are possible, Trick Room reverses the Speed
comparison, and priority brackets remain fixed. A paralyzed setter may fail
to act; a flinched or fainted setter cannot execute. Switching resolves the
actual hypothetical recipient, which cannot take another action this turn.
Reserve stages start at zero; irrelevant supplied reserve-stage fields are ignored.
The pinned Champions generation-0 calculator clamps effective Speed at 999.
Because the in-game cap is not independently verified, any Scary Face
scenario with current or potential Tailwind effective Speed above 999
is withheld before simulation, including under Trick Room. This is a
cross-check boundary, not a claim about the actual game.
No allied target, new speed-related ability/item interaction, speed-dependent
damage move, later-turn stage outcome, or action grade/probability is inferred.
Damage outcomes remain fixed under these restricted move allowlists;
optional secondary effects are still conditioned on not triggering.

The existing closed capability label `scary_face` counts integrated physical
turns with conditional, blocked, unsupported, withheld and selected-profile
inclusion evidence under the same denominator as other tracked capabilities.
A fabricated packed-sheet HTTP upload and raw-prefix audit verifies two
conditional/included physical turns, including a recorded -2 stage on a
later turn. Its high-Speed variant counts two offered turns, one included
turn and one `unsupported_speed_stage_range` joint refusal. No historical/
prospective coverage or accuracy measurement was
performed. Unit tests exercise the stage floor and repeated drops, ties,
Trick Room, Protect, interruption, switch routing, Tailwind/paralysis
interaction and exact pinned-calculator Speed parity.

## Neutral Icy Wind Speed-control spread alternative (synthetic only)

[Champions Icy Wind](https://www.smogon.com/dex/champions/moves/icy-wind/)
is Ice-type Special damage (55 BP, priority 0), 95% base accuracy,
opponent-only spread targeting, and a guaranteed one-stage Speed decrease
on a connected hit. The pinned Champions calculator confirms the damage,
targeting, wind flag and presence of a secondary effect; the published
move rule establishes its accuracy and guaranteed Speed drop. It is **not**
one of the optional no-secondary-effect branches.

The separate neutral-only allowlist admits a candidate with verified pre-turn
ordinary priority, living opponents, known stages and zero accuracy/evasion
stages. It withholds known secondary suppression, stat-drop prevention,
wind immunity or triggering, reflection, or related item/ability effects
(e.g. Sheer Force, Shield Dust, Wind Rider, Contrary, Competitive,
White Herb or reported Covert Cloak labels); reports of absent-in-pinned-
catalog effects are conservatively withheld rather than asserted to be
Champions-available. Known living opposing Flower Veil withholds Icy Wind
or the affected Scary Face target if a Grass recipient is present or a
previously observed living Grass reserve could enter while a different
known active protector remains. No preview-only participation or unknown
ability is inferred. Flower Veil is documented for [Champions Florges](https://www.smogon.com/dex/champions/pokemon/florges/);
[Shield Dust](https://www.smogon.com/dex/champions/abilities/shield-dust/)
prevents even guaranteed damaging-move secondaries, and [Sheer Force](https://www.smogon.com/dex/champions/abilities/sheer-force/)
suppresses them on the user (neither is applied as a status Scary Face
secondary-effect rule). Unknown builds are not inferred. The neutral
scenario assumes no abilities or items. The explicit paired engine requires
caller-confirmed neutral Speed stages and a zero-damage branch in each
recipient-specific roll table unless fixed Gravity is explicitly confirmed.
In the actual replay adapter fixed recorded Gravity with zero stages makes
the 95%-accurate move connect in this narrow scenario; otherwise each target
can miss independently. Zero damage, successful Protect and Wide Guard
do not decrease Speed; a fainted recipient has no Speed-dependent remaining
action. Retain the existing fixed one-/two-living-target normal/critical
damage rolls, including separately calculated Helping Hand rolls and
switch-entrant recipient rolls. All affected recipients resolve together
before the next move is ordered; each surviving positive hit drops only
that recipient's Speed stage, clamped at -6.

This uses the existing exact raw Speed, stage, Tailwind, paralysis, priority
and Trick Room ordering model, including ties and the conservative 999
verified cross-check bound, without claiming an in-game speed cap.
Neither imported-build paired simulation nor standalone opponent sensitivity
admits Icy Wind. No current-turn observations are used to construct choices,
no stage is carried into an inferred future turn, no branch receives odds,
and no Speed-dependent damage moves are added. Unsupported effects and
profiles outside the existing computation budget remain omitted/refused.

The closed label `icy_wind` follows the existing integrated physical-turn
denominator. Synthetic actual HTTP/Node/parser/audit tests verify two
conditional and included turns, including independent zero-miss roll values
before fixed Gravity and no miss values afterward; recorded later pre-turn
Speed is -1 for the hit opponent and unchanged for the protected opponent.
A known Competitive-ability variant withholds both turns; a high-Speed
variant offers two, includes one, and counts one
`unsupported_speed_stage_range` joint decline. Tests also compare exact
pinned normal/critical, one-/two-recipient and Helping Hand damage tables,
and exercise dynamic order in independent miss, protection, interruption,
KO, switch, stage floor, repeated drops, Tailwind, Trick Room and paralysis
branches. A full-HP fabricated board exceeds the conservative budget; the
constrained synthetic acceptance case uses low HP, not a claim that ordinary
battles now all support Icy Wind. No historical/prospective data, measured
historical coverage gain, or model-performance claim.

## Same-response comparison aggregate (synthetic only)

For available neutral joint scenarios, the optional
`same_response_comparisons` field is validated against the referenced
unique own choices, canonical identical opposing response actions,
and the original raw HP/KO endpoints. Validation checks the exact closed
public-action fields, canonical move name, priority, target/entry/Protect
metadata, opaque identity, unique semantic scopes, one starting
slot/actor board within the result, occupied target slots and complete
opposing spread targeting. Its contract is parity-tested against
the actual pinned Node validator (tests only; no runtime JS invocation).
Validation independently checks
the direction and positive separation gap, and fails closed for malformed
or duplicate scope. Legacy results with the field absent continue to count
as before. The audit does not echo choice or opponent response IDs.

- `joint_same_response_comparison_turns`: integrated physical turns with at
  least one unambiguous included comparison row (denominator:
  `integrated_turns`).
- `joint_same_response_comparison_rows`: total included own-pair × shared
  response rows. They are not unique legal choices or independent samples.
- `joint_same_response_hp_exchange:strict_separation`,
  `joint_same_response_hp_exchange:overlap_or_touch` and
  `joint_same_response_hp_exchange:unavailable` count the three closed
  HP interval categories across those rows.
- `joint_same_response_ko_exchange:strict_separation`,
  `joint_same_response_ko_exchange:overlap_or_touch` and
  `joint_same_response_ko_exchange:unavailable` do the same independently
  for KO exchange. First/second directions are intentionally not aggregated;
  report order is not an action ranking.

Synthetic actual HTTP uploads for both perspectives and a raw-prefix audit
verify the new rows are response-specific, bounded and unchanged by current
and later replay actions/winner. No historical or prospective data was
accessed, and no historical coverage or decision-performance change measured.

## Neutral Freeze-Dry (synthetic only)

[Champions Freeze-Dry](https://www.smogon.com/dex/champions/moves/freeze-dry/)
is a 70 BP Special Ice move, 100% accurate at base priority 0, with a
super-effective interaction against Water typing instead of the ordinary
Ice resistance. The other defensive type combines normally. The Champions
catalog does not list the earlier-generation freeze secondary; pinned
Champions move metadata confirms no secondary and the calculator has a
specific Water effectiveness rule. We admit only the matching neutral
direct move with known pre-turn action evidence and otherwise supported
context, including zero accuracy/evasion stages. Recipient-specific
normal/critical and Helping Hand rolls use the pinned calculator, including
a hypothetical earlier-observed switch recipient. Protect and existing
supported turn-order rules remain unchanged. No new status or later-turn
effects, imported-build paired comparisons or standalone sensitivity are
simulated for Freeze-Dry. A generic base-type matchup display is not the
move-specific damage multiplier.

Closed label `freeze_dry` counts conditional, withheld/blocked and selected
profile inclusion per integrated physical turn, using existing audit
denominators. The three comparison contracts recognize the neutral move
and their existing parity checks run against the pinned catalog. A synthetic
actual HTTP upload exercises Water versus Fire targets and confirms one
offered/included physical turn with no raw-prefix mismatch; synthetic tests
check metadata refusal, dual typing, critical ranges, switch routing and
Helping Hand. No historical/holdout coverage or accuracy measurement was made.

## Neutral Electroweb (synthetic only)

[Champions Electroweb](https://www.smogon.com/dex/champions/moves/electroweb/)
is Electric Special 55 BP, 95% accuracy, priority 0, all adjacent foes, and
always lowers Speed by one stage on a connected hit. It is not a wind move.
The closed label `electroweb` counts conditional, withheld/blocked and
selected-profile inclusion per integrated physical turn. Synthetic actual
HTTP/Node/parser/audit tests verify two offered and included turns, miss
values before fixed Gravity and none afterward, Lightning Rod withholding,
Competitive withholding, mixed-build and sensitivity exclusion, and
raw-prefix equality. A synthetic producer regression also withholds
Electroweb when a previously observed Lightning Rod, Motor Drive, Volt
Absorb or Electromorphosis reserve can switch in, while a publicly unknown
ability remains a neutral conditional scenario. Mirror-board tests keep
allied Lightning Rod from contaminating an opposing Static Raichu reserve.
An actual parser replay that reveals Lightning Rod mid-turn and then Volt
Switches the Raichu out withholds turn-2 Electroweb against that reserve.
A later parser replay that reveals Lightning Rod, then Skill Swap to Static,
then Volt Switch, also withholds turn-2 Electroweb; the later Static label
does not clear the earlier conflict. Public report serialization keeps
ability-reveal events to slot and reveal type only.
Separate Node tests compare pinned rolls, including Ground-type zero-damage
immunity. Snarl remains outside the allowlist. Historical/private
checkpoints were not accessed; historical paired coverage was not
remeasured.

## Neutral Rock Tomb (synthetic only)

[Champions Rock Tomb](https://www.smogon.com/dex/champions/moves/rock-tomb/)
is Rock Physical 60 BP, 95% accuracy, priority 0, selected target, and
always lowers Speed by one stage on a connected hit. The closed label
`rock_tomb` counts conditional, withheld/blocked and selected-profile
inclusion per integrated physical turn. Synthetic actual HTTP/Node/parser/audit
tests verify two offered and included turns, miss values before fixed
Gravity and none afterward, Competitive withholding, mixed-build and
sensitivity exclusion, high-Speed refusal, and raw-prefix equality. A
target-specific Shield Dust, Covert Cloak or evasion conflict withholds
only that recipient. Independent QA found that OTS-known Weak Armor
Armarouge still admitted Rock Tomb, including after that identity became
an eligible reserve; Clear Body, Competitive+White Herb and Mirror Armor
reserves were also unchecked. Rock Tomb now withholds those known
conflicts on the current target or a side-scoped eligible reserve, while
unknown abilities remain a neutral assumption and opposite-side mirrors
are not copied. Synthetic parser/HTTP fixtures cover surviving active
Weak Armor, reserve return plus partner physical targeting, known reserve
blockers, unknown abilities and suffix invariance. Snarl and Low Sweep
remain outside the allowlist. Historical/private checkpoints were not
accessed; historical paired coverage was not remeasured.

## Neutral Mud Shot (synthetic only)

[Champions Mud Shot](https://www.smogon.com/dex/champions/moves/mud-shot/)
is Ground Special 55 BP, 95% accuracy, priority 0, selected target, and
always lowers Speed by one stage on a connected hit. Flying typing is a
Ground immunity unless recorded Gravity is active. The closed label
`mud_shot` counts conditional, withheld/blocked and selected-profile
inclusion per integrated physical turn. Synthetic actual HTTP/Node/parser/audit
tests verify two offered and included turns, miss values before fixed
Gravity and none afterward, Flying zero-damage immunity, Levitate
withholding, mixed-build and sensitivity exclusion, Earth Eater reserve
refusal, unknown-ability allowance and raw-prefix equality. A
target-specific Shield Dust, Covert Cloak, Air Balloon, Assault Vest or
evasion conflict withholds only that recipient. Known Berserk, Disguise,
Shuca Berry and Focus Sash also withhold that recipient or a known
eligible reserve, including an earlier item reveal. Unknown abilities
remain a neutral assumption. Weak Armor does not by
itself withhold Mud Shot. A parser replay that reveals Air Balloon on
Arcanine and then switches that identity out withholds turn-2 Mud Shot
against the reserve; a known Leftovers reveal and an allied Air Balloon
reveal remain allowed. Lost or changed reserve item reports fail closed.
Snarl and Low Sweep remain outside the
allowlist. Historical/private checkpoints were not accessed; historical
paired coverage was not remeasured.

## December 31 isolated stage-indexed special damage (synthetic only)

Private M-D raw checkpoints are not present in this environment, so the
fixed historical sample was **not** rerun. Synthetic Node tests verify
the unwired Aura Sphere stage table against the pinned calculator,
including stale-versus-current Sp. Atk rows and Snarl refusal.
**Historical paired coverage was not measured** for this change.

## Seed Bomb opening check

The synthetic packed-sheet fixture in `test_seed_bomb_opening_from_packed_preview`
previously declined because Venusaur had no supported action. Its two
opposing targets now produce paired choices. The closed label `seed_bomb`
tracks conditional, withheld and included turns. A pre-turn ability reveal
instead produces `seed_bomb_opening_unverified` and no included Seed Bomb.
The raw-prefix joint check matches. No historical checkpoint was rerun.

## Which comparisons isolate a target change?

`joint_same_response_retarget_turns` counts an integrated physical turn
once if a validated comparison changes only the opposing target slot of one
own direct attack. The actor, move, other action fields, partner action (if
present) and hypothetical opposing response must match. Multiple responses
or qualifying attacks still count once. `tracked_retarget_turns:<label>`
counts once per tracked attack per turn. Untracked direct attacks contribute
only to the overall count. The existing comparison validator runs first.

`aura_sphere` and `dragon_pulse` now participate in all tracked counters.
A conditional candidate may be absent from joint profiles. A joint profile
may contain the move only on the opposing side or with no isolated target
choice. Investigate those gaps separately from blocked or unsupported
evidence. These overlapping counts cannot be subtracted to assign causes.
The public profiles do not certify execution order or stage-table usage.

### Synthetic acceptance example

Run from the repository root with the pinned calculator installed.

```sh
VGC_TEST_MECHANICS=1 python -m unittest discover -s tests -p test_audit_replay_decisions.py
```

The [[Public Demo]] uses one six-turn replay. Each perspective has its own
counter and raw-prefix checks. Never pool the two views as twelve turns.

| View | Integrated turns | Same-response turns | Comparison rows | Isolated target-change turns |
| --- | ---: | ---: | ---: | ---: |
| P1 | 6 | 3 | 11 | 3 |
| P2 | 6 | 5 | 34 | 1 |

Both views have one refusal for an actor without a supported action. P1
also has two turns with too few own choices. P2 now includes a turn-five switch versus
attack comparison under a single response. Separate synthetic openings after two Protects
exercise each Special move with one qualifying turn each. None of these
counts measures accuracy, strategic value or historical prevalence.
The historical command retains P1 only and the original exclusive cutoff.

## Locating budget refusals

Each `joint_unavailable:scenario_budget` turn increments one closed
`joint_budget_stage:` subcount. Keep the original denominator and do not
add subcounts to the total. The stages distinguish the replay selector
(`selection_bound`), engine input (`profile_pairs`), engine work
(`engine_transitions`, `intermediate_states`, `final_states`) and the
post-simulation replay check (`replay_transitions`). Unknown text remains
unclassified.

Before the order-aware bound, synthetic P2 turn 5 failed at `selection_bound`.
There are 24 own profiles and one shared Rock Slide / Protect response.
Removing spread profiles leaves no response. The cheapest two choices
each switch one slot. With one order apiece, the selector sorts the
distinct clipped branch counts largest first and sums prefix products
plus the final product again for outcome collection.

| Other action | Branch counts | Conservative work bound |
| --- | --- | ---: |
| Dragon Claw into P1A | 306 × 10 × 2 | 306 + 3,060 + 6,120 + 6,120 = 15,606 |
| Flamethrower into P1B | 324 × 11 × 2 | 324 + 3,564 + 7,128 + 7,128 = 18,144 |

A local trace of `profileBound` and exhaustive pair sums found the same
minimum of 33,750 across the 120 fallback pairs and all 276 possible
pairs. The replay cap is 20,000. These are bounds, not observed transition
counts. P1 still has only one own choice.

### Refining the work bound

After all prior selections fail, the same neutral bounded selector may
recheck its existing pool against a sole Rock Slide / Protect response.
See [[Replay Decision Scenarios]] for the preconditions. A local independent
enumeration counted incoming edges before merging HP states, then charged
one final visit per state including the guard bit. Exactly one pair fit
among all 276 pairs and the same pair fit among the 120 sampled pairs.

| P2 choice | Protect | Rock Slide | Flamethrower | Dragon Claw | Final visits | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 20, switch partner | 2 | 648 | 3,888 | — | 3,888 | 8,426 |
| 22, attack with both | 2 | 612 | 3,672 | 3,672 | 612 | 8,570 |

The simulator charged 16,996 transitions. Both choices target P1B with
Flamethrower. On failed Protect at most 41 HP remain, and Dragon Claw
does at least 64 damage. Its incoming transitions are still charged even
when they reach identical HP. On success both attacks are blocked.
Lowering the attacker's Special Attack by one stage before turn five
restores the budget refusal in the synthetic control.
