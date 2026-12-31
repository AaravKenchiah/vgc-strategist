# Stage-indexed neutral special damage

`mechanics/stage_special_damage.cjs` is an isolated internal table for one
verified ordinary Special attack. It exists so later work can look up exact
current attacker Sp. Atk and recipient Sp. Def stages instead of reusing
stale pre-turn rolls. It is **not** wired into the replay decision path,
joint-action engine, mixed imported builds, Snarl, or public ranking.
Existing neutral and mixed scenarios are unchanged. Historical paired
coverage is not improved by this adapter.

## Contract

- Mode `stage-indexed-neutral-special-v1`.
- Neutral confirmation and a fixed empty doubles field are required.
- Supported move: pinned Champions **Aura Sphere** (Fighting Special, 80 BP,
  ordinary priority, no secondary). Other moves, including Snarl, Dragon
  Pulse, Psyshock and Mud Shot, are rejected.
- Builds are catalog species only: level 50, Serious, zero Stat Points, no
  item or ability. Mixed builds, items, abilities, weather, terrain and
  screens are rejected before calculation.
- The table is 13 attacker Sp. Atk stages by 13 recipient Sp. Def stages
  (−6 through +6), 169 cells. Each cell stores the exact distinct pinned
  calculator rolls for ordinary and critical hits. Lookup selects that row.
  Non-integer or out-of-range stages are refused; neighboring rows are not
  interpolated.
- Ghost immunity is the exact zero-damage row. Remaining HP is
  `max(0, current HP − roll)` for each verified integer roll.
- Current-prefix lookup uses only a `scope: "current"` snapshot. Prior
  prefixes, later-turn fields and current-turn events are refused.

## Stale versus current example

On the synthetic Lucario versus Garchomp Aura Sphere table, Sp. Atk 0 /
Sp. Def 0 rolls differ from Sp. Atk −1 / Sp. Def 0. Reusing the pre-change
row after a one-stage Sp. Atk drop is stale. The current row matches an
independent pinned-calculator oracle.

## Validation

```sh
node --test mechanics/stage_special_damage.test.cjs
```

Synthetic tests compare representative −6, −2, −1, 0, +1, +2 and +6 stages
against the pinned calculator, including recipient Sp. Def, immunity,
integer HP floor, invalid context, prefix controls and the unchanged Snarl
refusal. This is not live Champions validation, a coverage claim, a
probability, or a best-move result.

See [[Joint Action Scenarios]], [[Replay Decision Scenarios]] and
[[engineering-decisions]].
