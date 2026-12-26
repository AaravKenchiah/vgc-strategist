# Replay decision scenarios

A retrospective, conditional comparison at the start of the selected turn. This feature is not a legal-action search or game-winning policy. It does not alter the probability model or its sealed prospective evaluation.

## Contract

- `action_evidence.cjs`: only the turn-start state, user-imported team (when matched), reported team sheet and strictly earlier public events. Reports conditional, unsupported and conditionally blocked actions; known/possible restrictions may withhold candidates. Prior explicit living switch-outs can establish reserve evidence, but switches are not simulated by the replay adapter. The actual selectable move list and PP are unknown.
- `replay_joint.cjs`: use the current observed species/form, neutral Serious level-50 zero-SP builds on both sides, no item/ability effects, and rounded observed HP mapped to those hypothetical maximum HP values. The two sides share a coherent board. Only fixed direct attacks and Protect are compared; normal/critical damage rolls and Hydro Pump's miss branch are discrete possibilities, not probabilities. No dynamic retargeting, replacement, ability/item effects, recoil, secondary effects or end-of-turn effects. Known unknown/unsupported conditions withhold results. Other attacks assume connection.
- At most four deterministically sampled action profiles per side, reduced further for a conservative 20,000-transition per-turn bound. At least two own profiles and one opposing response required. Report how many eligible profiles are omitted, and compare HP/KO ranges separately for each included opponent response. No partial results when the budget is exceeded. These are scenario envelopes, not actual game forecasts or action rankings.
- `review.cjs` exposes both fields separately from the existing retrospective move order and damage review. No selected or future turn actions are provided to either function. UI discloses assumptions, coverage, comparison results and unavailable reasons; it never calls a move best.

## Validation and scope

Synthetic integration tests check successful paired comparison, current/future action invariance and closed-sheet move discovery only after the earlier event. The private ten-turn HTML smoke test returned action evidence on nine turns, no paired simulation results (unsupported field/status or insufficient supported actions). With a matched team import there was evidence on all ten turns, still no paired simulation. Its original probability report was exactly unchanged. This low coverage is an important engineering limitation, not a judgment of the replay or the player. Further work must expand verified mechanics and legal-action evidence before claiming useful actual decision analysis. No live game assistance.

The historical audit found only 2/199 turns supported paired comparisons despite 136/199 turns with at least one conditional candidate; see [[Decision Coverage Audit]].
