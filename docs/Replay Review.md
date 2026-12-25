# Post-battle replay review

## Product pivot

The desired product is a retrospective VGC replay review, not a general team generator or solely a winner predictor. It should eventually highlight decisions that may have reduced a player's prospects, explain alternatives, and distinguish randomness from choice. The first release is scoped to completed replay review with explicit evidence and exploratory probability estimates, not chess-style definitive blunder labels.

## Implemented

`src.replay_review` accepts a local downloaded Showdown HTML replay, replay JSON with a log field, a plain replay log, or a selected record in the project dataset. Choose p1 or p2. It requires a completed, parser-accepted doubles game with a resolved winner or tie. Visibility splits use only the public branch. It produces per-turn start/end active snapshots, observed move/entry/form/HP/status/faint signals and selected review points. Player display names, chat and slot nicknames are omitted. Unknown mechanics are counted; HP fractions are reported values and may be rounded. Replacements after a faint may appear within the preceding logged turn; the public log does not expose private decision requests. Unknown reserves and undisclosed information are not filled in.

Review points include unfavorable faint exchanges, misses, failed/prevented actions and received critical hits. They are observations, not misplays. A faint exchange can be intentional, a miss can be a reasonable risk, and a critical hit may be random. Move, HP and signal events are not automatically assigned causal relationships. No move grading, damage engine, field-state completeness, private opponent state or optimal-play claims.

```bash
python -m src.replay_review --input /path/to/replay.json --side p1
python -m src.review_model --input data/raw/reg_md.json --model-out data/processed/review-model.json
python -m src.replay_review --input /path/to/replay.json --side p1 --model data/processed/review-model.json
```

Use a new output filename when retraining. Model weights are derived private artifacts excluded from Git. User-supplied replays and review reports remain local and private; no network or AWS operation is needed to review a file.

## Exploratory model

The no-intercept logistic model uses five symmetric public-board differences: prior faint advantage, active reported HP advantage, known-HP coverage, active status disadvantage and active availability. It excludes results, future events, player IDs and final team selections from features; outcome is a separate training label. Both sides' estimates complement each other. The model uses fixed regularization and optimization settings; each series has equal total weight. This is a simple, reproducible reference, not a calibrated simulator. It estimates historical winning probability at the **start** of each logged turn; consecutive estimates span all events in between, not the isolated effect of a specific move.

### Checkpoint evaluation

All 440 previously parser-accepted records yielded a review timeline (3,157 logged turns from one perspective). Model training includes only known-series BO3 games with resolved winners. Chronological cutoff: 2026-12-19 UTC.

| Partition | Games | Series | Turn starts |
|---|---:|---:|---:|
| Train | 268 | 141 | 1,940 |
| Holdout | 147 | 78 | 1,053 |

| Baseline | Series-weighted turn accuracy | Brier score (lower is better) | Log loss |
|---|---:|---:|---:|
| Constant 50% | 50.0% | 0.2500 | 0.6931 |
| Faint-only | 66.2% | 0.2127 | 0.6156 |
| Public-board | 71.9% | 0.2040 | 0.5950 |

This is winner prediction from partially played games, not pre-game prediction, not a causal estimate, and not proof that probabilities are calibrated. It uses the already explored chronological partition, not an untouched final test. Later turns may be easier to predict; repeated teams and voluntary public uploads limit generalization. Use a later independent window and report metrics by turn horizon and calibration before making performance claims.

The separate BO1 pilot is described in [[BO1 Model]]. Downloaded HTML stores escaped fractional HP; the HP parser normalizes that field without modifying arbitrary protocol text.

## Next milestones

1. Local upload interface with player selection, timeline, evidence and exploratory probability visualization is implemented and HTTP-tested; real browser verification is pending. See [[Replay Interface]].
2. Richer observed turn features and separate private Parquet outcome tables are now implemented and validated; see [[Turn Lake]]. The fixed model comparison is complete (see [[Model Benchmark]]); the provisional estimator is integrated into the viewer via a data-only JSON export; integrate the turn transform with local orchestration. Keep old preview tables intact and do not publish without cost approval.
3. Expand capped sampling, audit semantic duplicates, evaluate reliability on a new temporal holdout.
4. Build and test richer state/legality/damage mechanics separately. Compare legal alternative actions against plausible opponent actions and randomness; verify counterfactual method before applying mistake labels.
