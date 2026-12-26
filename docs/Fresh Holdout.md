# Prospective matchup validation

Research-only protocol `matchup-prospective-md-v1` reserves December 27, 2026 through January 10, 2027 inclusive (UTC) for a single future evaluation. The exclusive end is January 11 UTC. It does not recycle the already explored December 19 BO3 or December 24 BO1 holdouts as fresh evidence. The current production probability models and explanation contract stay unchanged.

## Freeze before new collection

```sh
python -m src.fresh_holdout freeze
```

The command requires the existing verified raw checkpoints, including the 450-game expansion archive, and records hashes of any prior pipeline raw checkpoints for exclusion. Supply other previously explored historical sources with `--additional-history` before sealing. It refuses to freeze after the test window starts or overwrite an existing seal. Both fixed logistic models (the 45-feature baseline and 56-feature matchup candidate) are refitted using eligible historical games, including the formerly explored holdouts, with group weighting, mirrored perspectives and train-only scaling. BO1 and BO3 stay separate. Parameters, protocol dates, feature/config definitions, source digests and relevant code digests are frozen in the ignored private seal, not a deployable model. Save that seal privately and preserve the matching code; its local checksum detects accidental changes, not deliberate resealing or privileged system-clock manipulation.

Initial freeze completed before the window with 88 BO1 games / 88 groups / 693 turns and 411 BO3 games / 216 series / 2,967 turns. These are training counts, not independent model performance. Reserve the full prospective window without using its outcomes for development or deciding when to stop.

## Collect and evaluate once

After the test window closes, use the normal checkpoint format with companion manifest; the audit validates timestamps and content hashes. Keep test logs private. Provide the full collected sample for the window, including any earlier/later siblings in the same source, rather than prefiltering individual games or dropping failures.

```sh
python -m src.fresh_holdout evaluate \
  --source data/raw/future-md-bo1.json \
  --source data/raw/future-md-bo3.json
```

The filenames above are examples and do not exist yet. Evaluation is blocked before the end date, for no unseen accepted games, or if either domain has fewer than 25 independent accepted groups after reconstruction. This minimum is only a floor, not a guarantee of reliable estimates. Only one aggregate report is created in ignored processed data; no metric is reported on the current historical checkpoints. No AWS or network operations are performed by this research command.

Exclusion checks reject all known historical IDs, normalized log fingerprints, and historical BO3 series markers, including markers recoverable from rejected old records. The audit excludes any supplied series with a historical member, a sibling outside the interval, parser/domain rejection, or duplicate/ambiguous game evidence. The fingerprint ignores chat, timestamps and BO3 markup so trivially rewrapped duplicate logs are also excluded. This is intentionally conservative; it cannot detect entirely omitted siblings, arbitrary edited/renamed logs or recurrent players/teams not marked as the same series.

Report fixed-group-weighted Brier score, log loss, accuracy, 5-bin calibration/ECE and paired group-bootstrap Brier uncertainty. Report phase-specific reliability separately for turns 1–3, turns 4–6 and turns 7 onward; reweight groups equally within each phase. Empty phases are explicitly unavailable. No calibration fitting on prospective outcomes, no promotion or hyperparameter selection from this report, no automatic deployment. Late-turn samples can be selective and small, and repeated participants/teams, evolving rules or uploaded-replay selection can reduce generalization.

## Tests

```sh
python -m unittest discover -s tests -p test_fresh_holdout.py -v
```

Synthetic tests cover historical ID/log/series exclusions, boundary dates, duplicate and malformed-sibling quarantine, manifest integrity, outcome-prefix independence, probability complementarity, phase metrics, seal tampering, and no-data/open-window failure.
