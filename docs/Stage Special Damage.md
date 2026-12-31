# Stage-indexed neutral special damage

`mechanics/stage_special_damage.cjs` is an isolated internal table for two
verified ordinary Special attacks. It exists so later work can look up exact
current attacker Sp. Atk and recipient Sp. Def stages instead of reusing
stale pre-turn rolls. It is **not** wired into the replay decision path,
joint-action engine, mixed imported builds, Snarl, or public ranking.
Existing neutral and mixed scenarios are unchanged. Historical paired
coverage is not improved by this adapter.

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
- Ghost immunity is the exact zero-damage row with boolean `immune`.
  Remaining HP is `max(0, current HP − roll)` for 1 to 32 dense
  nonnegative integer rolls (0–10000). Only plain arrays with the local
  `Array.prototype`, own indices and no extra keys are accepted. This
  excludes subclasses that override `every` or `map`.
- Current-prefix lookup uses only a caller-marked `scope: "current"`
  snapshot. That helper is not proof of an observed replay prefix. Prior
  prefixes, later-turn fields and current-turn events are refused.
  `compareStaleAndCurrent` is a diagnostic roll comparison, not a ranking.

## Stale versus current example

On the synthetic Lucario versus Garchomp Aura Sphere table, Sp. Atk 0 /
Sp. Def 0 rolls differ from Sp. Atk −1 / Sp. Def 0. Reusing the pre-change
row after a one-stage Sp. Atk drop is stale. The current row matches an
independent pinned-calculator oracle.

## Validation

```sh
node --test mechanics/stage_special_damage.test.cjs
```

Synthetic tests compare all 169 stage pairs per move against the pinned
calculator for Garchomp and each immune target (Gengar for Aura Sphere,
Sylveon for Dragon Pulse). Additional checks cover stale rolls,
integer HP floor, invalid context, prefix controls, forged-table refusal
and the unchanged Snarl refusal. This is not live Champions validation, a
coverage claim, a probability, or a best-move result.

See [[Joint Action Scenarios]], [[Replay Decision Scenarios]] and
[[engineering-decisions]].
