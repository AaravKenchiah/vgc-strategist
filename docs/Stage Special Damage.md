# Stage-indexed neutral special damage

`mechanics/stage_special_damage.cjs` builds a neutral table for Aura Sphere
or Dragon Pulse. Both moves can use it in the joint engine under
the opening conditions below. Building a standalone table confers no
replay authority.

## Contract

- Mode `stage-indexed-neutral-special-v1`.
- Neutral confirmation and a fixed empty doubles field are required.
- Only **Aura Sphere** (Fighting, 80 BP) and **Dragon Pulse** (Dragon,
  85 BP) are accepted by exact name. Both pinned Champions entries are
  direct Special attacks with ordinary priority and no secondary.
  Snarl, Dragon Breath, Psyshock and Mud Shot remain excluded.
- Builds are catalog species only: level 50, Serious, zero Stat Points, no
  item or ability. Mixed builds, items, abilities, weather, terrain and
  screens are rejected before calculation. Build input, nested context and
  `side_effects` use exact own-key allowlists. Optional
  `mechanics_context_complete` is accepted only as boolean `true`.
- The table is 13 attacker Sp. Atk stages by 13 recipient Sp. Def stages
  (−6 through +6), 169 cells. Each cell stores the exact distinct pinned
  calculator rolls for ordinary and critical hits. Lookup selects that row.
  Non-integer or out-of-range stages are refused; neighboring rows are not
  interpolated.
- Lookup accepts only a builder-generated table held in a private WeakSet.
  Cloned, forged, sparse or malformed tables are refused. Returned cells
  and roll arrays are frozen.
- Ghost or Fairy immunity, as applicable, is the exact zero-damage row with boolean `immune`.
  Remaining HP is `max(0, current HP − roll)` for 1 to 32 dense
  nonnegative integer rolls (0–10000). Only plain arrays with the local
  `Array.prototype`, own indices and no extra keys are accepted. This
  excludes subclasses that override `every` or `map`.
- Current-prefix lookup uses only a caller-marked `scope: "current"`
  snapshot. That helper is not proof of an observed replay prefix. Prior
  prefixes, later-turn fields and current-turn events are refused.
  `compareStaleAndCurrent` is a diagnostic roll comparison, not a ranking.

## Action identity at lookup

Build with a current action and call
`lookupStageSpecialDamage(table, spa, spd, expectedAction)`. The fourth
argument is mandatory for both lookup and the stale comparison. Derive it
independently from the current scenario. Copying expectations from the
table defeats the check.

Both inputs require the same exact move, `scope: "current"`, turn (1–1000),
neutral and empty-field confirmations, and two plain records named
`attacker` and `defender`. Each contains only a distinct stable roster
`id`, opposing active `slot` (p1a, p1b, p2a or p2b) and canonical catalog
`species` including form. A replacement with the same species in the same
slot still needs a different ID. The frozen table snapshots those values.
The synthetic on-hit fixture checks the prefix turn before applying rolls.

## Neutral opening evidence

The mechanics timeline marks only an uninterrupted first deployment of
four active slots. Before turn one it allows plain initial switches,
timestamps, separators and tracked boost, unboost or setboost events.
Repeated entries, form changes, swaps, unsupported events and later turns
leave the marker absent. Initial stages come from the timeline's switch
state. Missing or invalid Special stages in the snapshot are refused.

For a marked opening the action producer requires six distinct canonical
preview entries per side, an exact form match and no Illusion ambiguity.
The neutral joint normalizer retains a frozen internal `opening` by slot
with side-local preview index, species/form, SpA and SpD. Its identity is
local to one decision. Single-use object bindings tie it to the original
turn, occupants, evidence and scenario. A copied scenario cannot carry it.
The Python producer is trusted to supply the timeline. The JSON marker
alone cannot authenticate an external log.

## Opening Aura Sphere or Dragon Pulse

Only the neutral joint adapter can supply a verified opening. It requires
empty weather, field and side effects, no context gaps, no status, and
zero stages outside Sp. Atk and Sp. Def. Item and ability sources must be
unknown for all four actors, with no observed item loss or ability
uncertainty. The neutral scenario explicitly assumes no items or abilities.
This does not establish the actual hidden builds.

Both moves require priority zero, no switches and no Helping Hand. Either
can use the first scheduled position. Both can use the second
after a different occupant executed Protect. Each feasible order
starts with one state. Without paralysis, the only successors of that
first Protect differ by the guard bit. Neither changes occupants, stages
or field. A successful guard blocks damage to its user before lookup.
Failure exposes the user and either outcome leaves its partner exposed.
The execution marker belongs to one order.

Both moves can also use position two after a sole neutral Seed Bomb
between the other two occupants. The existing opening checks pin the
80 BP noncontact Grass bullet without secondary effects. With a single
prior transition, lower but positive HP on that target proves a hit and
survival on this branch. All four resolved actor and target indices must
differ. That hit changes only the other target's HP, leaving both Special
stages, identities and damage context intact. Shared targets, KOs and other
preceding attacks keep the ordinary adapter rolls. Existing checks
for fainting and protection run before damage. The action uses preview
indices scoped to this opening, exact slots and canonical forms. The engine
builds at most one table per move and ordered slot pair within the opening.

For position three, the two other occupants must
each have executed priority +4 Protect. Neither may be the recipient,
even if its Protect failed. The first move can change only its own guard
bit, so the second protector is equally able to act in both branches.
Both must be free of paralysis. All four guard outcomes preserve the
original HP and stage arrays. Aura Sphere uses its table in all four
branches. Dragon Pulse uses its separate table only when both guard bits
confirm success. Otherwise it retains the ordinary adapter rolls.
The execution markers reset for each order.
For this case the engine requires exactly one candidate order and withholds
the entire comparison on a tie or other ordering ambiguity. The earlier
first and second position rules are unchanged.

Ordinary and critical rolls are calculated separately and combined as
distinct values. The selected row must exactly match the neutral adapter's
independent damage set. A lookup failure or difference withholds the entire
comparison. Otherwise the engine applies the row to current HP, merging
overkill outcomes at zero. Ghost immunity to Aura Sphere and Fairy immunity
to Dragon Pulse leave HP unchanged.

Other actions and unverified openings keep the existing scenario path.
No miss, Protect, mixed-build or move eligibility rules changed. Post-switch
and other later-action stage lookup still require live occupant and effect tracking.

## Stale versus current example

On the synthetic Lucario versus Garchomp Aura Sphere table, Sp. Atk 0 /
Sp. Def 0 rolls differ from Sp. Atk −1 / Sp. Def 0. Reusing the pre-change
row after a one-stage Sp. Atk drop is stale. The current row matches an
independent pinned-calculator oracle.

## Validation

```sh
node --test mechanics/stage_special_damage.test.cjs mechanics/replay_decision.integration.test.cjs
```

Synthetic tests compare all 169 stage pairs per move against the pinned
calculator for Garchomp and each immune target (Gengar for Aura Sphere,
Sylveon for Dragon Pulse). Additional checks cover stale rolls,
integer HP floor, invalid context, prefix controls, forged-table refusal
and the unchanged Snarl refusal. This is not live Champions validation, a
coverage claim, a probability, or a best-move result.

See [[Joint Action Scenarios]], [[Replay Decision Scenarios]] and
[[engineering-decisions]].
