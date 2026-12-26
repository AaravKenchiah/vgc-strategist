# Turn-level feature lake

## Design

The replay review engine now records observed stat stages, weather, selected terrain/field and side conditions, previous executed move logs, publicly revealed ability/item names and observed Mega Evolution events. Start snapshots are copied before processing that turn's remaining events; outcome and later events cannot enter the start features. Normal switches reset stat stages; Baton Pass preserves previously observed stages, and explicit boost clears, swaps, copies and inversions update stages. Stages are clamped to the legal -6..6 range. Unresolved transfers retain unknown values rather than invent stage values.

This is **observed state**, not a full battle simulator. Field/side conditions are tracked by supported start/end events, not inferred durations or hazard layers. Public reveal lists are side-level histories, not current item ownership, valid move lists or ability state. Public preview includes species and disclosure flags, not inferred EVs, legal actions, damage or exact speed. Weather null means no recognized active weather tracked. Unknown or unmodeled mechanics remain limitations. A probability increase or decrease is not proof of a good or bad move.

## Build and verify

```bash
SPARK_LOCAL_IP=127.0.0.1 python -m src.turn_lake \
  --input data/raw/reg_md.json --cutoff 2026-12-19 \
  --output data/processed/turn-lake-md
```

Provide a verified private raw/manifest pair, stop collection during the read, and use a new private output directory. Python reconstructs structured timelines from the source log, then native Spark expressions calculate relative public state metrics and group chronological series. Spark writes separate typed Parquet tables, partitioned by regulation, ladder and split; no Python UDF is required. Every round-trip cell is checked against a Python reference prior to atomically committing the output. The manifest records source hashes, schema version, counts and elapsed time. Existing preview lake and cloud catalog remain unchanged; opt in to the separate local Airflow branch with `turn_lake=true` for independent Parquet/source verification and a private receipt. See [[Airflow Pipeline]].

- Grain: one row per battle ID, logged turn number and player perspective. Each physical turn produces two complementary rows; these are not independent observations.
- Feature table: 40 columns including metadata, recorded context (nested arrays and structs), and 14 derived numerical differences. The derived differences cover prior faint advantage, reported active HP, known HP, status, availability, prior move count, known stage coverage and seven stat stage differences.
- Label table: same keys and split metadata plus final outcome. No outcome or current/future action inside the feature table. Final winner is never a feature.
- Known BO3 series are grouped by all accepted replay upload timestamps; pre-cutoff groups are training, post-cutoff groups holdout, crossing/unknown-series and BO1 excluded. The game/series/side and turn metadata are not automatically model inputs. For predictive comparison, select one perspective or weight symmetric pairs and series appropriately; avoid random turn-row splits.
- Partial/unknown HP and stages are retained in nested snapshots, with separate coverage features. Numerical sums use observed values only (unknown stages contribute zero to the sum, not a claim of neutral stage). Reveal names are observed prior public event histories, never future selections.
- The original five-feature model has not been retrained or upgraded by this transformation; compare richer features and candidate models against fixed baselines in a later iteration, using a separate future test window.

## Verified checkpoint (December 25)

| Measure | Result |
|---|---:|
| Raw replays | 450 |
| Parser-accepted reviews | 440 |
| Logged turns | 3,157 |
| Turn-perspective feature rows | 6,314 |
| Separate turn-perspective outcome rows | 6,314 |
| Train turn-perspectives | 3,880 |
| Exploratory holdout turn-perspectives | 2,106 |
| Excluded BO1 turn-perspectives | 328 |
| Feature table columns | 40 |
| Derived numerical features | 14 |
| Parquet data bytes (both tables) | 321,228 |

Full local Spark build succeeded in 27.375 seconds, including source reconstruction, both writes, readback and exact Python parity. An independent PyArrow read also passed the table-key, perspective and split checks. Synthetic Spark integration test passed. 2,176 turn-perspective rows have observed weather active at start, 518 have Trick Room, and 484 have Tailwind on the focal side. These are coverage observations, not measures of those mechanics' strategic value. No new battles collected or cloud writes performed during this phase.
