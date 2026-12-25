# Local Champions mechanics review

The replay interface has a separate, optional mechanics panel. It does not alter trained win probabilities. It is an analytical bridge from public battle state to later decision review, not a full simulator.

## Setup

From the repository root, with Node.js/npm installed:

```sh
npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund
python3 -m src.review_web --model ~/Downloads/review-model-extended-v1.json --bo1-model ~/Downloads/review-model-bo1-v1.json --mechanics
```

Omit model flags for mechanics-only review, or omit `--mechanics` for the original interface. No AWS or network calls are made during replay analysis. Node runs once per replay with a 12-second timeout and a 100-turn limit. Only Regulation M-D is currently supported.

## Provenance and scope

- Pinned MIT-licensed [@smogon/calc](https://github.com/smogon/damage-calc) 0.12.0, Champions generation 0. The repository contains the adapter and lockfile, not copied game assets or the dependency itself.
- Active species base stats and base type chart (dual-type multipliers, including immunities), conditional speed ranges at level 50, 0–32 Stat Points, hindering/boosting nature, observed speed stage, Tailwind and paralysis. Same-priority comparisons account for Trick Room; items, abilities and other ordering mechanics are not considered.
- Available move names come from imported player sets, pre-start team sheets or earlier public moves. Current-turn observed choices are labeled retrospective; no future reveals, no invented learnset options. Availability and target legality are not established.
- For an allowlist of fixed-power moves, compute non-critical damage conditional on a hit, neutral nature, zero SP, no items or abilities, supported weather/terrain/screens and observed stages/status. Percentage of full target HP, not actual damage or KO chance. Unsupported conditions or moves return unavailable. Spread scenarios require multiple potential targets; damage to allies, secondary effects, accuracy, protection, redirection and special type rules are not modeled.
- Optional imported sets now supply the player's starting stats, nature, moves, ability and item for labeled hypothetical calculations against an unknown neutral opponent. Actual item/ability activation, changed typing, hidden Pokémon, exact legal choices and counterfactual opponent responses are not reconstructed. See [[Team Profiles]].

## Tests

```sh
node --test mechanics/*.test.cjs tests/test_review_frontend.js
VGC_TEST_MECHANICS=1 python -m unittest discover -s tests -p test_review_mechanics.py -v
```

Next: validate more mechanics, against known results, including changing item/ability state and opponent-set uncertainty; add pre-turn matchup features and independent calibration; then compare legal paired actions across plausible opponent sets and responses. Keep outcome leakage out of features. No automatic misplay rankings yet.
