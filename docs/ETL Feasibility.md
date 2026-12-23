---
title: Historical replay ETL feasibility
tags:
  - vgc
  - data-engineering
  - postgresql
status: verified
updated: 2026-12-22
---

# Historical replay ETL feasibility

## Pipeline

Raw VGC-Bench JSON -> pure Python parser -> normalized table rows -> atomic PostgreSQL transactions -> relational coverage checks.

Run `python -m src.replay_parser` from the project root to reproduce the aggregate local audit. Run `python -m src.load_replays` after starting PostgreSQL and installing the driver. No replay logs, player names, raw team nicknames, or generated datasets are committed.

The sample file SHA-256 is `7711711fc19ec36eb7f9c46b4f18e3621e33ef8e3ec2757983bf4589fbae87dc`. CI downloads the public data and verifies this digest before attempting a real-data load and rerun. All table counts below were verified in the local parser and reconciled against live PostgreSQL in [GitHub Actions run 51222486853](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51222486853).

## Local parser audit

| Metric | Count |
| --- | ---: |
| Input and accepted games | 324 |
| Rejected games / exact duplicates | 0 / 0 |
| Player sides | 648 |
| Preview members | 3,888 |
| Matched disclosed sets | 3,888 |
| Disclosed moves | 15,534 |
| Confirmed selections | 2,447 |
| Leads | 1,296 |
| Reserves | 1,151 |
| Complete four-selection sides | 536 |
| Partial selection sides | 112 |
| Inferred not selected | 1,072 |
| Unknown selection status | 369 |
| Known outcomes | 324 |
| Games with known series markers | 62 |
| Distinct known series | 35 |

All games in this sample are M-B. Complete side coverage is 536/648 (82.7%); incomplete observations can bias reserve modeling if simply removed. Preserve the unknown status in the relational views. The distinct known series require grouped splitting; missing series markers do not prove independence.

## Scope and validation

The parser handles initial leads, later switches, forced switches, witnessed form changes and position swaps. OTS matches use species identity against the preview, not packed order or nicknames. Only pre-start OTS is used. Exact duplicate logs, malformed inputs, competing known series games, unsupported identity replacement and over-four observed selections are rejected or classified explicitly. Hidden stat allocations, ratings, semantic duplicates, current-regulation data and representativeness remain open.

Locally, 20 non-database tests passed. All 23 Python tests (including three database integration tests) passed in CI, along with the existing SQL integrity checks. The verified sample loaded 324 games on the first run and 324 no-op duplicates on the second. Database row counts and selection-status views matched the parser audit. The CI volume was removed afterward; no persistent local replay database exists yet.
