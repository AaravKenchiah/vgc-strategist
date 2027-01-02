# Replay decision scenarios

A retrospective, conditional comparison at the start of the selected turn. This feature is not a legal-action search or game-winning policy. It does not alter the probability model or its sealed prospective evaluation.

## Contract

- `action_evidence.cjs`: only the turn-start state, user-imported team (when matched), reported team sheet and strictly earlier public events. Reports conditional, unsupported and conditionally blocked actions; known/possible restrictions may withhold candidates. Prior explicit living switch-outs can establish reserve evidence. A switch candidate must have stable identity, observed living HP, complete earlier-turn history, and no known switching restriction. The adapter adds a narrow switch scenario only if the reserve also has a known supported last status. The actual selectable move list and PP are unknown.
- `replay_joint.cjs`: use the current observed species/form, neutral Serious level-50 zero-SP builds on both sides, no item/ability effects, and rounded observed HP mapped to those hypothetical maximum HP values. The two sides share a coherent board. Fixed direct attacks, supported opponent-only spread attacks, Protect and verified-evidence conditional reserve switches are compared; normal/critical damage rolls and the named inaccurate moves' miss branches are discrete possibilities, not probabilities. No dynamic retargeting, replacement, ability/item effects, recoil, secondary effects or end-of-turn effects. Known unknown/unsupported conditions (including an explicitly incomplete persistent-effect context) withhold results. Other attacks assume connection.
- A switch is resolved before moves, with the hypothetical reserve replacing the outgoing slot. Its last observed HP is rounded against its own neutral max HP; its last known status is assumed unchanged (unknown and unsupported statuses are withheld), boosts reset to zero. The outgoing Pokémon retains its HP. No hazards, trapping, interception, entry/exit effects or other dynamic mechanics. Every attack is calculated separately for every possible reserve recipient, not reused from the outgoing Pokémon. No two active slots can choose the same reserve. A preview-only member is never a reserve candidate, and no current/future action is read.
- At most four deterministically sampled action profiles per side, reduced further for a conservative 20,000-transition per-turn bound. At least two own profiles and one opposing response required. Report how many eligible profiles are omitted, and compare HP/KO ranges separately for each included opponent response. No partial results when the budget is exceeded. These are scenario envelopes, not actual game forecasts or action rankings.
- `review.cjs` exposes both fields separately from the existing retrospective move order and damage review. No selected or future turn actions are provided to either function. UI discloses assumptions, coverage, comparison results and unavailable reasons; it never calls a move best.

## Extended fixed-hit coverage

The replay adapter and explicit conditional paired engine accept a shared expanded allowlist, separate from the older standalone interval sandbox. Fixed single-target additions: Kowtow Cleave, Dragon Pulse, Sacred Sword, Smart Strike, High Horsepower, Stone Edge and Aura Sphere. Also available **only conditional on their optional secondary effects not triggering**: Moonblast, Earth Power, Shadow Ball, Psychic, Thunderbolt, Ice Beam, Flamethrower, Energy Ball, Sludge Bomb, Play Rough, Liquidation, Ice Punch, Fire Punch, Thunder Punch, Flash Cannon, Scald, Poison Jab, Iron Head, Dark Pulse and Focus Blast. Secondary-trigger branches are not evaluated, not asserted impossible. Hydro Pump, High Horsepower, Stone Edge, Play Rough and Focus Blast include a discrete zero-damage miss outcome. The allowlist is not inferred from move names, damage power or an opponent's later actions.

One observed Electric, Grassy, Psychic or Misty Terrain can now enter the pinned calculator damage context, in addition to previously supported weather, stat stages, screens, Tailwind and Trick Room. Neutral Pokémon grounding uses species typing (no abilities or held items); for example, grounded-target Psychic Terrain priority prevention is evaluated separately for each possible switch recipient in this hypothetical damage context. Actual-evidence priority restrictions still withhold uncertain or blocked candidates. Terrain healing, status immunity, dynamic abilities, field duration and terrain-setting actions are not simulated. Unknown effects or conflicting terrains withhold paired calculations rather than silently assuming a clear field.

## Validation and scope

Synthetic tests additionally compare all four terrain damage interactions, named inaccurate-move miss outcomes and new fixed-hit damage to the pinned calculator; they verify grounded versus airborne priority handling and fail-closed incomplete context. Synthetic integration tests check successful paired comparison, current/future action invariance and closed-sheet move discovery only after the earlier event. Synthetic tests also verify switched recipient rolls, unchanged outgoing HP, missing/blocked reserve evidence refusal, and duplicate reserve exclusion. The earlier private ten-turn HTML smoke test returned action evidence on nine turns, no paired simulation results (unsupported field/status or insufficient supported actions). With a matched team import there was evidence on all ten turns, still no paired simulation. Its original probability report was exactly unchanged. This low coverage is an important engineering limitation, not a judgment of the replay or the player. Further work must expand verified mechanics and legal-action evidence before claiming useful actual decision analysis. No live game assistance.

The earlier historical audit found only 2/199 turns supported paired comparisons despite 136/199 turns with at least one conditional candidate; see [[Decision Coverage Audit]].

## December 28 opponent-only spread and bounded fallback

Dazzling Gleam, Hyper Voice, Rock Slide, Heat Wave, Muddy Water,
Blizzard and Air Cutter are available to the neutral paired engine.
**Aura Sphere** joins the fixed single-target direct allowlist (pinned
Champions 80 BP special, no guaranteed battle effect).
Opponent-only spreads with **guaranteed** Sp. Atk drops on successful hits
(for example Snarl) remain excluded; optional secondaries
are still conditioned on not triggering for allowlisted spreads.
Neutral Icy Wind and Electroweb are separate Speed-drop spread candidates,
neutral Rock Tomb and Mud Shot are separate single-target Speed-drop attacks.
None of these are members of the optional no-secondary-proc allowlist.
The damage reference uses a doubles field throughout, with the reduced
spread damage when two opposing occupants are alive at execution and
single-target power when only one remains. Protect does not reduce the
target count. Each recipient has independent discrete damage/miss branches
and its own switch-recipient damage array. Inaccurate named attacks include
a possible miss (Blizzard except in recorded snow/hail); secondary effects
are explicitly conditioned on not triggering. Ally-hitting Earthquake and
other non-allowlisted effects remain out of scope.

The expanded branch product can exceed the 20,000-transition replay bound.
If the standard deterministic expanded sample cannot fit, retry the original
non-spread profile subset and report the fallback plus omitted profile counts
against the entire eligible pool. This is computational selection, not a
ranking. Incomplete optional spread candidates are individually withheld;
their omitted count is disclosed separately from eligible profile counts.
There is no truncation of damage outcomes within an included comparison.

## Bounded support and imported-build extension

Opening-turn Fake Out is supported only when conditional pre-turn evidence
establishes an opening active actor and the move (from a matched import or
team sheet). A positive hit on an unprotected target prevents a later action
that turn in the neutral scenario. A miss/immunity, prior action, or Protect
does not imply cancellation. Later re-entry eligibility and flinch-preventing
abilities/items are not reconstructed. Other secondary effects remain
conditioned on no proc.

If the original profile sample and non-spread retry both fail, a third bounded
selection considers at most 16 evenly spaced candidate profiles per side.
It selects a feasible two-own/one-opponent rectangle using work bounds, then
expands by side balance and action-signature diversity subject to the same
20,000-transition limit and four-per-side ceiling. Every own choice is
evaluated against the same included opponent profiles; no outcome, inferred
likelihood or utility ranking is used. Omitted profiles remain unevaluated.

If that selection fails with one opposing profile, the neutral adapter
can refine at most 16 costs in the same pool. It requires Protect first,
Rock Slide into two surviving slots next, then one or two Flamethrower
or Dragon Claw attacks into the protector. Switches resolve first. The
bound uses the actual entrant rolls. Ties among attacks, Trick Room,
paralysis or possible Rock Slide KOs retain the original bound.

For each distinct spread HP pair, successful Protect leaves one path.
On failure let H be the maximum remaining HP. Clipping a fixed roll set
at a smaller HP can only merge values. Multiply the number of incoming
states by the distinct successor count at H to bound **edges**. Reduce H
by the minimum damage, floored at zero. Only the protector's HP varies
within this failure branch, so at most H + 1 integer states survive.
Charge final visits separately for both guard values. No simulated branch
is removed. See [[Decision Coverage Audit]] for the worked example.

An additional optional imported-vs-neutral result uses complete matched
level-50 active player builds (nature and all six Stat Points) only when
supported static held items/abilities and observed context permit it.
Opponent stats remain hypothetical neutral builds; earlier-observed opponent
reserve switches can be modeled, but own reserve switches, Fake Out, new Mega
choices and unsupported dynamic effects are excluded. This does not replace
the neutral baseline or alter fitted probability estimates. Missing/incomplete
builds are withheld with an explicit reason.

## December 28: conditional support, entry and paralysis

Helping Hand is admitted only for a living adjacent ally when the earlier
evidence does not withhold the action. The neutral fixed-hit engine applies
the modifier only to an executing ally attack after successful support.
Fake Out can also enter on a narrowly proven first-action-after-entry:
contiguous earlier history, distinct explicit opening switch or post-action
replacement of a recorded faint, no later action by the entrant, no drag,
swap, pivot or ambiguous identity. Opening-turn behavior is preserved.
Recorded paralysis permits a neutral proceeding/interrupted move branch
with half effective speed and no branch probabilities; switches are not
interrupted. The mixed imported-build variant does not simulate active
paralysis or these dynamic support/flinch effects.

A separate opponent-build sensitivity panel evaluates at most four
supported pre-turn single-target attack examples across neutral zero-SP,
offense/speed-invested, and HP/relevant-defense-invested hypothetical
opponents. Complete supported matched imports supply attacker stats;
otherwise the attacker is explicitly neutral. Opponents have no assumed
item or ability in all profiles. These are examples, not estimated hidden
sets, actual damage, probabilities, exhaustive limits or action rankings.
No current or later turn events determine candidates or comparison order.

## Dynamic Tailwind follow-up

Ordinary-priority own-side Tailwind is now an additional pre-turn candidate
when its source and context are supported. Existing same-side Tailwind,
uncertain ability/priority, incomplete field state and possible restrictions
withhold the candidate. The exact neutral speed path permits a hypothetical
successful activation to reorder remaining same-priority moves, while
interruption branches leave speed unchanged. See [[Joint Action Scenarios]].
No duration, actual activation odds, Prankster/Gale Wings alternative,
imported-build dynamic interaction or inferred legal choice is supplied.

## Same-response interval separation (conditional evidence only)

The paired engine now emits an additive `same_response_comparisons` array
derived from its existing discrete-outcome HP/KO exchange envelopes, without
running additional simulations. Each row identifies two distinct included
own-action profiles and one identical, uniquely named supplied opponent
response **within the same scenario and perspective**. Opponent profile
identity requires the exact canonical public action metadata (including
target, priority, entry/speed-effect and Protect outcome assumptions);
slot order, object-key order and set-like spread-target/Protect-outcome
order are normalized. Duplicate action selections with different IDs or
branch metadata, ambiguous duplicate response IDs, malformed profiles and
nonaligned opposing actions are omitted rather than compared. Different
starting slot/actor identities across own or opposing response profiles
refuse the comparison row set rather than compare different boards. Every
target must be a currently occupied slot; opponent spread targets must
cover exactly the starting opposing active slots, and a switch entrant
may not alias an active actor. These are structural checks, not legal-action
inference. No
cross-response extrema, cross-model comparison or random-draw pairing is used.

Raw net HP exchange and raw net KO exchange remain separate. Both are
opposing loss minus own loss. For each metric, only strict interval
separation is classified: if the first interval's lower endpoint is above
the second's upper endpoint, its range is entirely higher, with the
positive `minimum_gap`; the reverse direction is analogous. Equal, touching
and overlapping envelopes are labeled `overlap_or_touch`, without asserting
equal outcomes or a directional result. Missing, reversed, noninteger or
out-of-bound ranges are `unavailable`. These are endpoint comparisons,
not matched-randomness differences or outcome probabilities. More HP
exchange does not necessarily imply better position; conflicting HP/KO
directions are never combined into a score.

The maximum is 480 rows for the explicit-engine limit of 16 choices and
64 supplied joint profiles (normally at most 24 rows in the replay sample
of four choices per side). The existing report-order coaching pair selection
stays unchanged; only its already aligned response receives an interval
explanation if the row matches the displayed endpoints and perspective.
The browser independently validates exact closed public-action shapes,
semantic uniqueness across raw choices and response sets, starting identities,
and the row’s exact closed fields and original report-order orientation before remapping to a
recorded-anchor display. Older payloads, missing rows, or stale evidence
retain the original raw envelope display. Closed public-action contracts in the Node post-processor, Python audit and
browser annotation are parity-tested against every currently pinned admitted
move and malformed metadata. New supported mechanics must update these
contract tests and the two closed mirror catalogs before they can be annotated.
This is not a best-move recommendation, legality
reconstruction, causal mistake label or win-rate estimate. The synthetic
tests establish the contract only; no historical/holdout or decision-accuracy
claim follows.

## Neutral Electroweb Speed-control spread (synthetic only)

[Champions Electroweb](https://www.smogon.com/dex/champions/moves/electroweb/)
is Electric-type Special damage (55 BP, priority 0), 95% base accuracy,
opponent-only spread targeting, and a guaranteed one-stage Speed decrease
on a connected hit. It is not a wind move. The pinned Champions calculator
confirms the damage and targeting; published Champions references establish
accuracy and the guaranteed Speed drop. Ground typing remains an Electric
immunity with zero damage.

The separate neutral-only Speed-spread allowlist now admits Electroweb with
the same pre-turn Speed-stage, accuracy/evasion, Gravity-miss, Protect/Wide
Guard, interruption and exact-speed ordering rules as Icy Wind. Known Sheer
Force, Flower Veil, Clear Body-style prevention, Contrary, Defiant,
Competitive, Shield Dust, Covert Cloak and related items still withhold the
candidate. Electroweb additionally withholds known Lightning Rod, Motor
Drive, Volt Absorb or Electromorphosis on a current opposing target **or a
known eligible previously observed reserve**, because those abilities change
Electric immunity, redirection, healing, Speed or Charge and a switch can
bring that reserve onto the evaluated board. Reserve ability evidence is
bound to the opposing side and stable species identity. Earlier mid-turn
`|-ability|` reveals on that identity are retained in the mechanics-only
prefix after a later switch-out. An observed ability reveal whose value or
identity cannot be recovered, an explicit `-endability`, a later form
change, or an observed differing ability report on that reserve is treated
as unresolved and withheld. A later non-conflicting label does not clear an
earlier known Electric conflict or certify the reserve's return-state
ability. Repeated reports of the same non-conflicting ability, and a
neutral unknown ability with no observed change, remain allowed. Allied
abilities are never copied across sides. Uncertain ability reports are withheld. Publicly unknown
abilities are treated as absent under the neutral no-item/no-ability
assumption; that is not confirmed absence or reconstructed legality. Wind
Rider and Wind Power are not applied, because Electroweb is not a wind move.
Zero damage from immunity, miss or protection does not drop Speed.
Imported-build pairs and standalone opponent sensitivity remain excluded.
Snarl remains unsupported because a guaranteed Sp. Atk drop would change
later damage. This is not reconstructed move legality, a ranking or a
probability.

## Neutral Rock Tomb Speed-drop direct alternative (synthetic only)

[Champions Rock Tomb](https://www.smogon.com/dex/champions/moves/rock-tomb/)
is Rock-type Physical damage (60 BP, priority 0), 95% base accuracy,
selected-target, and a guaranteed one-stage Speed decrease on a connected
hit. The pinned Champions calculator confirms the damage and targeting;
published Champions references establish accuracy and the guaranteed Speed
drop. It is not a contact or wind move.

The separate neutral-only Speed-direct allowlist admits Rock Tomb with
verified pre-turn ordinary priority, living opponents, known Speed stages
and zero accuracy/evasion stages. Known Sheer Force, Shield Dust, Covert
Cloak, Flower Veil, Clear Body-style prevention, Contrary, Defiant,
Competitive, Weak Armor, Stamina and related items withhold the affected
candidate. A known conflict on one opposing target does not by itself
withhold Rock Tomb against a different current recipient. Known eligible
opposing reserves are checked with side-scoped stable identity and
prefix-only sticky ability/item evidence: an ever-known conflicting
ability or item, or an observed differing or uncertain change, withholds
Rock Tomb because that reserve can switch onto the evaluated board. A
later non-conflicting label does not clear an earlier conflict. Allied
abilities are never copied across sides. Publicly unknown abilities and
items stay a neutral assumption and are not inferred. The explicit paired engine requires
caller-confirmed neutral Speed stages and a zero-damage miss branch unless
fixed Gravity is confirmed. Zero damage, successful Protect and a KO do
not decrease Speed. Recipient-specific normal/critical and Helping Hand
rolls, including a hypothetical earlier-observed switch recipient, use the
pinned calculator. Remaining order is recomputed with the existing exact
Speed, Tailwind, paralysis, priority and Trick Room model, including the
conservative 999 cross-check bound.

Imported-build pairs and standalone opponent sensitivity remain excluded.
Snarl, Low Sweep and other guaranteed Speed-drop attacks are not added by
this change. This is not reconstructed move legality, a ranking or a
probability.

## Neutral Mud Shot Speed-drop direct alternative (synthetic only)

[Champions Mud Shot](https://www.smogon.com/dex/champions/moves/mud-shot/)
is Ground-type Special damage (55 BP, priority 0), 95% base accuracy,
selected-target, and a guaranteed one-stage Speed decrease on a connected
hit. The pinned Champions calculator confirms the damage and targeting;
published Champions references establish accuracy and the guaranteed Speed
drop. It is not a contact or wind move. Flying typing is a Ground immunity
with zero damage unless recorded Gravity grounds the recipient.

The separate neutral-only Speed-direct allowlist admits Mud Shot with
verified pre-turn ordinary priority, living opponents, known Speed stages
and zero accuracy/evasion stages. Known Sheer Force, Shield Dust, Covert
Cloak, Flower Veil, Clear Body-style prevention, Contrary, Defiant,
Competitive, Stamina, Levitate, Earth Eater, Air Balloon, Assault Vest,
Friend Guard, Berserk, Disguise, Shuca Berry, Focus Sash and related
Ground, special-damage, survival or trigger/prevention effects withhold
the affected candidate. Weak Armor is physical-only and
does not by itself withhold Mud Shot. A known conflict on one opposing
target does not by itself withhold Mud Shot against a different current
recipient. Known eligible opposing reserves are checked with side-scoped
stable identity and prefix-only sticky ability/item evidence: an ever-known
conflicting ability or item, or an observed differing or uncertain change,
withholds Mud Shot because that reserve can switch onto the evaluated
board. A later non-conflicting label does not clear an earlier conflict.
A mid-turn item reveal on that identity is retained from the strict
earlier event prefix even if the holder later switches out. Unbound,
lost, changed or ambiguous reserve item reports withhold Mud Shot rather
than inferring that the item is absent. Allied abilities are never copied
across sides. Publicly unknown abilities
and items stay a neutral assumption and are not inferred. The explicit
paired engine requires caller-confirmed neutral Speed stages and a
zero-damage miss branch unless fixed Gravity is confirmed. Zero damage,
successful Protect, Flying immunity and a KO do not decrease Speed.
Recipient-specific normal/critical and Helping Hand rolls, including a
hypothetical earlier-observed switch recipient, use the pinned calculator.
Remaining order is recomputed with the existing exact Speed, Tailwind,
paralysis, priority and Trick Room model, including the conservative 999
cross-check bound.

Imported-build pairs and standalone opponent sensitivity remain excluded.
Snarl, Low Sweep and other guaranteed Speed-drop attacks are not added by
this change. This is not reconstructed move legality, a ranking or a
probability.

## Opening Aura Sphere or Dragon Pulse

On verified neutral openings without switches, a first scheduled Aura
Sphere or Dragon Pulse can consume the exact Sp. Atk and Sp. Def row. A mismatch with
the independent pre-turn calculation withholds the comparison. Both moves
also qualify second after another occupant executes Protect or after a
nonlethal Seed Bomb hit between the other two occupants. Aura Sphere
qualifies third after those two occupants execute Protect in a unique
order. Dragon Pulse additionally requires both to succeed. Ambiguity
withholds that comparison. Other later
actions retain the existing rolls. Snarl remains unsupported.
See [[Stage Special Damage]] for the full conditions.

## Opening Seed Bomb

A team-sheet Seed Bomb can target either living opponent on an uninterrupted
four-slot turn-one board. The pinned Champions catalog marks it as an 80 BP
physical Grass bullet. The [Champions AttackDex](https://www.serebii.net/attackdex-champions/seedbomb.shtml)
confirms selected targeting, ordinary priority, 100 accuracy, no contact,
no secondary effect and Protect interaction.

This uses the neutral empty-field opening checks in [[Stage Special Damage]]
and ordinary direct damage, without a Special-stage table. Require exact
canonical preview matches, no status, zero Attack, Defense, Speed, accuracy
and evasion stages and no known or uncertain item or ability effects across
the board. Unknown builds are explicitly modeled without items or abilities.
Actual Bulletproof or Sap Sipper immunity cannot be inferred. Reported
abilities, including either immunity, withhold the move.

Use both ordinary and critical outcomes. Protect success prevents damage,
Protect failure allows the hit and an earlier KO skips the action. No
reserve, switch, later turn, mixed build or opponent sensitivity variant is
supported. The scenario makes no assertion about PP or move legality.
