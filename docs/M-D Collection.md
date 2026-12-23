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
