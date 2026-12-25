# Regulation M-D best-of-one model

BO1 ladder replays are a different evaluation domain from BO3. The browser selects a separate model only when explicitly loaded; it never applies BO3 weights to BO1. Legacy portable artifacts without a domain remain BO3. The source and model data remain private.

## Collection and temporal split

Use the existing rate-limited resumable collector, with a separate BO1 checkpoint and manifest for each bounded batch. Keep the previous mixed M-D checkpoint unchanged, and use its eligible BO1 games alongside the new public BO1 collection. Do not use developer-uploaded replays as training data. Example for the pilot:

```bash
python -m src.collect_replays --format bo1 --limit-per-format 28 --output data/raw/reg_md_bo1.json
python -m src.collect_replays --format bo1 --limit-per-format 35 --output data/raw/reg_md_bo1_older.json --before 1797897600
python -m src.bo1_model --source data/raw/reg_md.json --source data/raw/reg_md_bo1_older.json --source data/raw/reg_md_bo1.json --cutoff 2026-12-24 --output data/processed/bo1-pilot
```

Collect the newer checkpoint separately before running the benchmark. The cutoff is a fixed UTC date; before the cutoff is train, on or after is holdout. No game crosses partitions. Exact log duplicates are removed by the current parser. Repeated players and teams may still occur in public ladder samples, and semantic duplicates are not fully audited. A single BO1 game is the evaluation group, not a player, turn, or BO3 series.

## Transform and evaluate

Use the same observed pre-turn state, feature extraction, symmetry and 45-input allowlist as the BO3 pipeline. Store strictly separate typed feature-vector and outcome-label Parquet files locally, validate their round-trip and key/split parity, then train fixed regularized extended logistic regression with mirrored perspectives and equal game weights. The small pilot uses PyArrow and the existing Python reference derivation instead of starting a Spark job for a tiny dataset. The existing Spark/BO3 pipeline and cloud snapshot are unchanged.

The provisional display gate requires 50 eligible training games, 25 eligible holdout games, better Brier and log loss than the constant 50% baseline, and a paired game-bootstrap Brier difference interval whose upper end is below zero. This gate is not a guarantee of calibration or generalization. No tuning on the holdout. The independent later test window is still required, particularly for ladder sampling bias and early turns.

If the gate passes, the private output includes review-model-bo1-v1.json; otherwise no serving artifact is written. Use fresh output directory for each run. To serve both models:

```bash
python3 -m src.review_web --model /path/to/review-model-extended-v1.json --bo1-model /path/to/review-model-bo1-v1.json
```

The browser displays the loaded model domain. Unsupported formats remain timeline-only. The model is for observed historical states, not counterfactual or causal decision quality.

## December 25 pilot results

The existing 350-record checkpoint supplied 25 accepted BO1 games. Two bounded batches added 63 public BO1 games: 35 older and 28 newer. All 88 BO1 games passed the review parser. Fixed cutoff: December 24 UTC. Train: 60 games, 425 physical turns. Holdout: 28 games, 268 physical turns. Both perspectives are stored (1,386 rows in each Parquet table). No user-uploaded replay was added to training.

| Metric (game-weighted) | 50% baseline | BO1 logistic |
| --- | ---: | ---: |
| Turn accuracy | 50.00% | 71.24% |
| Brier | 0.25000 | 0.17807 |
| Log loss | 0.69315 | 0.51966 |

The paired 2,000-replicate game bootstrap Brier difference is −0.07193, 95% percentile interval [−0.11553, −0.02568]. The predefined pilot display gate passed. Turns 1–3 accuracy is only 60.71%, illustrating why the small pilot is not a reliable early-game coach. The portable artifact matched holdout predictions within 1e-12. The uploaded HTML replay returned all ten probability estimates and all four opening HP values in an actual local HTTP request. Separate BO3 routing and complementary perspectives also passed. This is not an independent final model test or a causal evaluation. No AWS changes.
