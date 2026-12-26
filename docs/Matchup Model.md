# Matchup-aware win probability experiment

Standalone research-only ablation: `src/matchup_model.py` and `mechanics/matchup_catalog.cjs`. No deployed artifacts, live serving contract or existing feature/label schemas changed. The catalog uses the pinned generation-0 Champions dex plus the targeted M-D supplement.

## Method

Add eleven signed directional pre-turn features to the existing fixed 45-feature regularized logistic baseline: innate STAB type pressure, super-effective type fractions, HP-weighted STAB pressure, conditional speed non-overlap and midpoint (stage, paralysis, Tailwind, Trick Room), active base Attack/Defense/Special Attack/Special Defense differences, public six-member preview pressure and unknown-dex coverage difference. These are proxies, not observed move effectiveness, speed guarantees or actual damage. Missing catalog entries are not guessed. No later move reveals, decisions, outcomes or exact hidden sets enter the new features.

Compare on the same previously explored chronological holdouts as the existing baseline, preserving series weighting for BO3 and game weighting for BO1. Train and assess the two formats separately. Paired grouped bootstrap intervals use 2,000 replicates.

| Format | Train games | Holdout games | Baseline Brier | Matchup Brier | Baseline log loss | Matchup log loss |
|---|---:|---:|---:|---:|---:|---:|
| BO3 | 268 | 147 | 0.18137 | 0.18335 | 0.54269 | 0.54189 |
| BO1 | 60 | 28 | 0.17807 | 0.16897 | 0.51966 | 0.49988 |

BO3 holdout: 78 known series, 1,053 physical turns, December 19 cutoff. BO1 holdout: 28 independent game groups, 268 physical turns, December 24 cutoff. BO3 accuracy 72.24% → 72.13%; BO1 accuracy 71.24% → 73.92%. Paired Brier difference (candidate minus baseline) 95% grouped interval: BO3 [-0.00719, +0.01224]; BO1 [-0.03144, +0.01426]. Both intervals include zero. Holdout active-pair dex coverage: 3,384/3,777 BO3 and 770/913 BO1. These results do not establish reliable improvement; do not promote the candidate.

## Reproduce locally

```sh
python -m src.matchup_model \
  --bo3-lake data/processed/turn-lake-md-450 \
  --bo1-source data/raw/reg_md.json \
  --bo1-source data/raw/reg_md_bo1_older.json \
  --bo1-source data/raw/reg_md_bo1.json \
  --bo1-cutoff 2026-12-24 \
  --output data/processed/matchup-research-next.json
```

Requires the existing optional model dependencies, pinned Node calculator and private checkpoints. Output is an aggregate research report in the ignored processed-data directory, never a serving model. Use a fresh output filename. No network or AWS resources. Next improve Champions dex coverage and reserve an untouched chronological test window before deciding whether to train/deploy a new portable model and explanation schema.
