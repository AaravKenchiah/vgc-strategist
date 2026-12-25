# Preview-only recommendation baseline

## Question

Can historical pre-battle information predict which two leads and two reserves players actually selected? This is a supervised choice prediction benchmark, not an estimate of the best selection or win probability.

## Candidate space and split

At team preview, six distinct own species produce 15 unordered lead pairs and six reserve pairs for each lead pair (90 joint choices). Rank only these legal, disjoint selections. Use both team previews but not turn events, outcomes, player names, or future games. Keep known BO3 series wholly on one side of a fixed UTC cutoff (2026-12-19); exclude BO1, unknown series, and series straddling the cutoff. Score leads on all eligible holdout sides and joint selections only where two reserves were actually observed. Incomplete reserve labels are unknown, not negatives.

Compare three fixed smoothed estimates: individual species selection rates, pair rates conditional on eligible exposure, and opponent species/lead-context adjustments shrunk toward pooled rates. Pair prior strength is six exposures; sparse opponent contexts are shrunk with twenty pseudo-exposures. These are heuristic relative ranking scores, not calibrated probabilities. Fit on training rows only. Use lexical tie-breaking for deterministic ranking. A uniform random selection gives exact top-one lead accuracy 1/15 and joint accuracy 1/90.

## Initial verified checkpoint (318 BO3)

442 training sides (383 complete), 194 holdout sides (166 complete), 49 holdout series. Percentages below are side-weighted retrospective holdout metrics; series-balanced averages are also emitted.

| Method | Lead top 1 | Lead top 3 | Joint top 1 | Joint top 3 | Bring-four exact |
|---|---:|---:|---:|---:|---:|
| Uniform random (expected) | 6.7% | 20.0% | 1.1% | 3.3% | 6.7% |
| Species | 16.0% | 34.0% | 4.8% | 9.6% | 10.2% |
| Pair | 13.4% | 39.2% | 4.2% | 9.0% | 12.7% |
| Context | 14.4% | 39.7% | 6.0% | 15.1% | 13.3% |

Exact lead accuracy is weaker on unseen own teams (110 sides; context 10.0%) than familiar ones (84; context 20.2%). Incomplete reserves and public-replay sampling keep the result exploratory. Repeated teams, sparse pair/exposure counts and partially observed series may inflate generalization. No hyperparameters tuned against this holdout; do not repeatedly tune to these metrics. Preserve a later independent test window for final model selection. More battles across dates and teams are needed.

## Run

```bash
python -m src.recommend_baseline --raw data/raw/reg_md.json --lake data/processed/lake-md-350
```

Snapshot is validated before reading features and labels. The baseline deliberately does not use OTS move/item data or outcome labels, even where available. The output consists of aggregate metrics, not private replay rows.

## Expanded local checkpoint (415 BO3)

536 training sides (464 complete), 294 holdout sides (250 complete) across 78 holdout series. The fixed baseline formulas and cutoff are unchanged; new samples were added to both partitions. This is an expanded **exploratory** benchmark, not a fresh untouched final test.

| Method | Lead top 1 | Lead top 3 | Joint top 1 | Joint top 3 | Bring-four exact |
|---|---:|---:|---:|---:|---:|
| Uniform random (expected) | 6.7% | 20.0% | 1.1% | 3.3% | 6.7% |
| Species | 14.3% | 34.7% | 3.2% | 10.4% | 8.0% |
| Pair | 16.0% | 41.2% | 6.4% | 12.8% | 14.4% |
| Context | 17.0% | 40.1% | 7.2% | 16.8% | 15.2% |

Context exact lead accuracy is 17.4% on 178 unseen-team sides and 16.4% on 116 seen-team sides; these strata differ from the pilot and are not independent. Forty-four incomplete holdout selections are included in lead metrics but excluded from joint metrics. No claim that the candidate with the best historical metric is optimal; expanded evaluation still indicates substantial uncertainty and weak exact selection prediction.
