# Turn-level win probability benchmark

December 25, 2026. Exploratory comparison on the existing Regulation M-D private checkpoint, not a final test or a causal move evaluator.

## Data and evaluation

The immutable local turn lake contains 6,314 feature rows and 6,314 separate outcome rows (two orientations of 3,157 physical turns). Only known-series, winner-resolved BO3 games enter this benchmark: 1,940 physical training turns from 268 games/141 series and 1,053 holdout turns from 147 games/78 series. The two partitions use the existing December 19 chronological cutoff and share no series. The remaining BO1 records do not enter modeling.

The original logistic baseline uses five public-board features. The extended models use 45 inputs: 14 numerical advantage features, five prior observation differences and 26 fixed weather, field and side-condition indicators. Only information recorded before a turn begins is used. IDs and outcome labels are not inputs. Shared field/weather indicators can interact with asymmetric features in trees, but cancel in the symmetric additive logistic estimate.

All new models use fixed configurations, fitted only on training data; scaling for logistic regression is fitted on the training partition. Mirrored training rows receive half-weight per orientation; each series has equal total weight. Predictions are symmetrized so complementary perspectives sum to one. Evaluation uses one orientation per physical turn with equal weight per series (ties earn half credit). Brier score and log loss assess probability quality; five equal-width bins provide a coarse calibration diagnostic.

## Measured results

| Model | Accuracy | Brier ↓ | Log loss ↓ | 5-bin ECE ↓ |
|---|---:|---:|---:|---:|
| Coin flip | 50.00% | 0.25000 | 0.69315 | 0.08140 |
| Original logistic | 71.91% | 0.20400 | 0.59500 | 0.10087 |
| Extended logistic | 72.24% | 0.18137 | 0.54269 | 0.07951 |
| Random forest | 73.18% | 0.18535 | 0.55008 | 0.07119 |
| XGBoost | 71.28% | 0.18492 | 0.54572 | 0.06812 |

Extended logistic has the best Brier and log loss (11.1% relative Brier reduction versus original); random forest has the best observed accuracy; XGBoost has the smallest coarse calibration error. No result establishes universally superior performance. Paired series bootstrap (2,000 replicates, 78 holdout series), Brier difference versus original: extended logistic −0.02263 (95% percentile interval −0.03932 to −0.00506), forest −0.01865 (−0.02757 to −0.00850), XGBoost −0.01908 (−0.02936 to −0.00733). These are exploratory sample uncertainty intervals, not corrections for model selection or upload bias.

| Turn band | Physical turns | Extended logistic accuracy | Extended logistic Brier |
|---|---:|---:|---:|
| 1–3 | 438 | 62.07% | 0.2231 |
| 4–6 | 391 | 79.62% | 0.1485 |
| 7+ | 224 | 83.94% | 0.1265 |

Later states are easier to classify in this sample. The overall metric should not be presented as pregame or early-turn accuracy.

## Reproduce locally

From the repository root, with the validated private lake available:

```bash
python -m pip install -r requirements-models.txt
python -m src.compare_models --lake data/processed/turn-lake-md-450 --output data/processed/model-benchmark-md-450-v2
VGC_TEST_MODELS=1 python -m unittest tests.test_compare_models
```

Use a new output directory for a repeat run. The report records feature names, fixed configurations, partition counts, package versions, lake fingerprints, reliability bins, turn-band metrics and bootstrap intervals. The joblib artifact and report remain private within ignored processed data. Never deserialize untrusted joblib files. The benchmark is CPU-only and needs no cloud deployment.

## Decision and limitations

Use the extended logistic estimator provisionally for the forthcoming replay viewer because its probability losses were lowest, it is inspectable, and the application needs probabilities rather than only winner labels. The holdout has been explored repeatedly; freeze the candidate before obtaining an independent later evaluation window. Calibration bins are coarse and the sample is voluntarily uploaded public games. Proper scoring on held-out observed states does not prove that a change in probability is caused by an individual move, nor that alternative actions would have performed better. Validate the mechanics and counterfactual approach separately before assigning mistake ratings. The benchmark itself did not publish to AWS. The later [[Replay Interface]] integrates the provisional model via a data-only JSON export with exact prediction parity; no new evaluation or cloud publication.
