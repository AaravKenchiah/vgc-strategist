---
title: Regulation M-D public replay collection
tags:
  - vgc
  - data-engineering
  - data-quality
status: pilot-verified
updated: 2026-12-22
---

# Regulation M-D collection

## Source and method

The VGC-Bench [file list](https://huggingface.co/datasets/cameronangliss/vgc-battle-logs/tree/main) currently provides M-A and M-B, not M-D. The [Showdown replay API documentation](https://github.com/smogon/pokemon-showdown-client/blob/master/WEB-API.md) describes search by format, replay JSON and timestamp pagination.

Verified live formats:

- BO1: `gen9championsvgc2026regmd`
- BO3: `gen9championsvgc2026regmdbo3`

The collector uses these exact format IDs, verifies public access and detail identity, pauses at least one second between completed requests, caps batches, retains exact-log SHA-256 and replay-level rating if present, and checkpoints after each replay. No private or password-protected replay is requested deliberately; stop on access or rate-limit errors. Timestamp pagination may miss records sharing the boundary second; it is not a claim of comprehensive coverage.

## Reproduce / extend

```bash
python -m src.collect_replays --limit-per-format 25
python -m src.audit_collection
python -m src.load_replays --input data/raw/reg_md.json --source-dataset "Pokemon Showdown"
```

The raw logs and manifest remain ignored by Git. A rerun resumes by ID, not by assuming every new request yields a new battle. Keep received logs private; they can contain player names or chat text. The manifest excludes names and raw chat. The PostgreSQL schema records source attribution; the manifest's rating stays outside model features until its semantics and coverage are validated.

## Verified pilot (December 22 Pacific time)

50 public replay logs collected directly from the live archive, 25 per format. The earliest/latest upload timestamps across this pilot are 2026-12-23 01:51:01–02:02:21 UTC, a narrow window. Raw dataset SHA-256: `a6116635a46626f3d96ab5e109ba4d56ba51e1184fc6e1ec5c2a4134f29a222a`; manifest SHA-256: `046fe35275d422538ffb6909adbf6805740476cc2e7b1343ffc08ad45f9f0b5e`.

| Measure | BO1 | BO3 | Total |
| --- | ---: | ---: | ---: |
| Collected and parser-accepted games | 25 | 25 | 50 |
| Player sides | 50 | 50 | 100 |
| Sides with full disclosed sets | 2 | 50 | 52 |
| Preview Pokémon | 300 | 300 | 600 |
| Matched OTS sets | 12 | 300 | 312 |
| Disclosed moves | 48 | 1,200 | 1,248 |
| With replay rating | 25 | 8 | 33 |
| Complete four-selection sides | 42 | 42 | 84 |
| Partial selection sides | 8 | 8 | 16 |
| Confirmed leads | 100 | 100 | 200 |
| Confirmed reserves | 90 | 92 | 182 |
| Unknown selection status | 26 | 24 | 50 |
| Known series markers | 0 | 25 | 25 |
| Distinct known series | 0 | 13 | 13 |

All 50 games had a resolved winner. No exact duplicate log or parser rejection occurred. Parser accepted the BO3 label while retaining M-D as the regulation. This pilot demonstrates source feasibility only: the sample is recent, deliberately balanced by requested format, and based on voluntarily uploaded public replays. BO3 is much better for observing complete sets in this pilot, but BO1 and BO3 are different distributions. Do not use 50 games to train a production recommender or interpret the replay rating as the rating of both players.

## Multi-date expansion (December 22 Pacific time)

Collected 75 additional BO3 replays in bounded batches before noon UTC on December 8, 15 and 22, with a two-second delay after a temporary request/response failure. Existing checkpoints were retained. Final snapshot: 125 unique raw records; 124 accepted (25 BO1, 99 BO3), one rejected for incomplete opening. Accepted records contain 1,488 previews, 1,200 disclosed sets, 4,800 disclosed moves, 209 complete selection sides and 39 partial sides. All 198 accepted BO3 sides have full OTS. Replay-level ratings are present on 62 raw records (25 BO1, 37 BO3).

```bash
python -m src.audit_collection
python -m src.audit_series --cutoff 2026-12-19
```

Accepted BO3 uploads cover four UTC dates: December 8 (25), 15 (25), 22 (24), and 23 (25). These represent 51 known series, with one observed game in 17 series, two in 20 and three in 14. Ten series lack an observed game one. Across series there are 61 distinct species compositions (12 repeated across series) and 152 distinct disclosed signatures (14 repeated across series).

The candidate December 19 UTC holdout partitions 50 games / 25 series into train and 49 games / 26 series into holdout; no known series crosses the cutoff. Four compositions and seven disclosed signatures occur in both sets. This demonstrates why series grouping alone is insufficient to measure generalization to unseen teams; report repeated-team and unseen-team results separately. The sample is still small and unevenly sampled, not representative of the full metagame. No models have been fit.

Snapshot SHA-256: raw `841bb229017b0159c803fe36656f2c2ed952d19d6d8161edd5101b7a8576b271`; manifest `c71d1a509e861397db76c0075a9325c39752489b2a14685f64c738d62b59703e`.

## Remaining work

- Continue bounded BO3 collection toward 1,000 accepted games across more dates, retaining BO1 as a separate matchup data slice.
- Audit ratings, repeated teams, semantic duplicates and incomplete series. Group train/test splits by known series.
- Load the collected M-D data into a persistent PostgreSQL instance (not yet executed for M-D). The M-B loader was already verified in CI.
- Add verified legality and Champions stat allocation sources; OTS omits stat allocations, which are not inferred from replay logs.

## PostgreSQL verification

The current-format smoke workflow [51232855680](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51232855680) directly collected five BO1 and five BO3 records, accepted all ten, inserted ten in PostgreSQL 16 and skipped all ten as duplicates on rerun. Exact row comparison verified 120 previews, 72 disclosed sets, 288 moves, 79 observed selections, and all three derived views. The runner removed the temporary database and raw files.

To verify the full private checkpoint (not the same sample used by CI), place both ignored JSON files in `data/raw/`, start the local Compose database, and run:

```bash
python -m src.verify_load --require-both-formats
```

The verifier prints only counts, scopes comparisons by input battle IDs, requires a duplicate-only second load, detects changed values even with equal counts, and fails on conflicting identities. Parser rejections remain visible in the report; rejected records are not inserted. Other datasets already in the database are not removed.

## Expanded checkpoint (December 22 Pacific time)

Collected 25 additional BO3 games before noon UTC on each of December 10 and December 17. No further collection errors occurred. Total: 175 raw records, 174 accepted (149 BO3, 25 BO1); one original incomplete opening remains rejected. Accepted records yield 348 sides, 2,088 previews, 1,800 matched OTS sets, 7,200 moves, 1,328 confirmed selections, 293 complete sides and 55 partial sides. All 298 accepted BO3 sides have full OTS. 82 raw records have a replay-level rating.

BO3 coverage: 76 known series, six UTC upload dates. The December 19 time split has 100 train games / 50 series and 49 holdout games / 26 series, with zero known crossing series. Six species compositions and 12 disclosed set signatures overlap across the split; report repeated-team and unseen-team evaluation separately. This is still a bounded, biased public sample, not a representative population.

Raw SHA-256: `2045027fa5b1474a1fbe481cd446f31215585cd553f18a53e58e8a8576194c96`; manifest SHA-256: `29169fad708361f56c5459c88f86c18f49a392e9c0a27dcac0faa0579725bc08`. The full checkpoint was audited in Python, not yet loaded into local PostgreSQL.

## Nine-date checkpoint (December 22 Pacific time)

Added 75 BO3 records in three batches before noon UTC December 12, 19 and 20. Total 250 collected (225 BO3 and 25 BO1); 246 accepted (221 BO3, 25 BO1). Four records are excluded: one incomplete opening and three unsupported identity replacements. All 442 accepted BO3 sides have full disclosed sets. 115 raw records have replay-level ratings. The accepted dataset has 111 known BO3 series, 492 sides, 2,952 preview members, 2,664 disclosed sets, 10,654 moves and 1,889 verified selected members. Complete sides: 425; partial sides: 67.

Candidate time split (Dec 19 UTC): 124 train BO3 games / 62 series, 97 holdout BO3 games / 49 series, no known crossing series. 14 compositions and 16 disclosed signatures occur in both splits. The intentionally bounded sample is not an exhaustive census. Preserve unknown selection and rejection categories.

Full checkpoint validated on PostgreSQL 16.2 standalone engine (no server socket): loaded 174 accepted games from the previous checkpoint, added 72 newly accepted games, and inserted zero rows on a subsequent repeat. Exact normalized rows and three outcome/selection views matched Python, and all four new analytical views agreed on every row. This is a separate SQL bulk-staging path; the normal Psycopg loader has been verified on historical and current smoke samples in CI but has not yet loaded all 246 M-D games on the Mac. See [[Analytical Views]].

Raw SHA-256: `948c75ced17ad66db521d86a888d0dab150d019487e8250716b050a91ece5109`; manifest SHA-256: `64d694844bbc800d7308186642897dff792675d373b8a41af03ed23842ecf04b`.

## Thirteen-date checkpoint (December 24 Pacific time)

Added 100 public BO3 records in four bounded batches before noon UTC December 9, 11, 13 and 14. Preserved all previous records and metadata unchanged. Total 350 raw (325 BO3 and 25 BO1); 343 accepted (318 BO3 and 25 BO1, 98% overall). Seven exclusions: three incomplete openings, three unsupported identity replacements (all involve Hisuian Zoroark Illusion), and one ambiguous/unmatched species. Keep these quarantined; guessing the apparent species would corrupt selection labels and bias analysis.

Accepted data: 686 sides, 4,116 previews, 3,828 disclosed sets, 15,310 moves, 2,631 observed selections, 591 complete sides and 95 partial sides. All 636 accepted BO3 sides have full OTS; 156 raw records have replay-level ratings. 163 observed BO3 series across 13 UTC upload dates; 33 series lack observed game 1. The Dec 19 cutoff has 221 train games / 114 series and 97 holdout games / 49 series; no known crossing series. 16 species compositions and 16 disclosed signatures overlap between partitions.

The full snapshot was loaded through the normal Psycopg loader on a temporary PostgreSQL 16.2 server: 343 insertions, 343 duplicates on repeat, exact row reconciliation across all six tables and three views. Temporary server removed after validation; persistent Mac Compose remains separate. No AWS resources created.

Raw SHA-256: `a524ecd42a0d671a12fa8849a057dd501d47f68ff74aa4f7e53b0d2909f8998d`; manifest SHA-256: `dcda699831596c12ed224d6d4617580f873ec07a6094989cf682f824cb7daa96`.

## Resumable expansion toward 1,000 accepted BO3

```bash
python -m src.expand_collection --name winter-break --batches 4
```

Each batch adds no more than 25 public BO3 replays via at most five search pages, with two seconds between requests. The first search boundaries prioritize gaps in dates sampled by the pilot, then rotate through earlier dates; a boundary is not a strict day filter. Runs are serial and local only, with no AWS calls. The original raw checkpoint is kept unchanged. Each run freezes a new immutable checkpoint and requires at least 90% total parser acceptance and both known-series chronological partitions before advancing the state. Track total accepted BO3 separately from eligible train and holdout counts; crossing-cutoff series can be excluded from modeling.

The private state and latest validated `checkpoint.zip` live in `data/processed/expansions/<name>/`. The ZIP contains only raw records and their manifest. Interruptions preserve the last audited batch; failed/throttled batches stop without an automatic retry. Repeat the same command to resume, or use a new name for distinct settings. Zero-growth batches stop and the next invocation advances the boundary. Pass the printed `latest_source` into the local Airflow DAG with collection disabled for a Spark rebuild; check validation before considering any separately approved cloud publish. Never add private outputs to Git.

### December 25 expansion checkpoint

Four live batches of 25 BO3 replays advanced the local checkpoint from 350 to 450 raw records, including 440 accepted (97.8%), of which 415 are BO3 and 25 are BO1. The 97 newly accepted BO3 games brought coverage to 17 UTC dates and 219 known BO3 series. The fixed cutoff yields 268 train games (141 series) and 147 holdout games (78 series), with no observed series straddling it. There are 230 distinct species compositions and 20 compositions overlap the two partitions; 51 known series have no observed game 1. Ten records were quarantined: three incomplete openings, three unsupported identity replacements, and four ambiguous species matches. Counts are observational, not proof of exhaustive or representative sampling. The private raw+manifest ZIP was preserved separately; no new data was loaded into AWS or PostgreSQL.
