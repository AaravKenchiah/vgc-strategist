---
title: Replay database schema
tags:
  - vgc
  - data-engineering
  - postgresql
status: designed
updated: 2026-12-22
---

# Replay database schema

## Objective

Store the information available at team preview separately from post-preview decisions and battle outcomes. This is a PostgreSQL relational schema for VGC replay ingestion; it is not a model or a legality database.

The local schema is defined in `sql/001_replay_schema.sql`. PostgreSQL was chosen to gain direct experience with relational constraints, joins, indexes and later database operations. A single local container avoids paid infrastructure. SQLite would have been easier to install but provides less practice with a client-server database.

## Entities and keys

```mermaid
erDiagram
    BATTLES ||--o{ BATTLE_SIDES : contains
    BATTLE_SIDES ||--o{ PREVIEW_MEMBERS : lists
    PREVIEW_MEMBERS ||--o| POKEMON_SETS : describes
    POKEMON_SETS ||--o{ SET_MOVES : contains
    PREVIEW_MEMBERS ||--o| OBSERVED_SELECTIONS : reveals
```

| Table | Grain | Primary key |
| --- | --- | --- |
| battles | One replay game | battle_id |
| battle_sides | One side in a game | battle_id, side |
| preview_members | One preview slot on one side | battle_id, side, preview_slot |
| pokemon_sets | One matched pre-start OTS set | battle_id, side, preview_slot |
| set_moves | One move slot in an observed set | battle_id, side, preview_slot, move_slot |
| observed_selections | One confirmed selected member | battle_id, side, preview_slot |

A six-member preview is not the same as the four selected members. No cross-game team identity is assumed. Species is a descriptive value, not a primary key: the original preview slot is the identity within a game and side. The parser must match sets and switches unambiguously to the preview.

### Provenance and grouping

The battles table preserves a source dataset/file identifier, replay ID, UTC upload timestamp, format and verified regulation if available. The source-log SHA-256 supports exact duplicate detection; it does not detect modified versions of the same battle. A known best-of-three series ID and game number are stored together. If no series marker exists, both remain NULL rather than claiming the game is a confirmed best-of-one. Split model data by known series rather than game to avoid leakage; unknown series membership remains a limitation.

### Preview information and outcome labels

| Event | Destination and rule |
| --- | --- |
| JSON key and timestamp | battles; preserve original replay ID, interpret epoch seconds as UTC upload time |
| tier | battles.format, parse regulation only when validated |
| uhtml bestof | battles.series_id and series_game_no where unambiguous |
| player | transient winner resolution; no player names persisted |
| poke | preview_members, numbered in original preview order |
| showteam | pokemon_sets and set_moves only for pre-start sheets matched to a preview member; identical repeats deduplicated |
| start / initial switch / turn 1 | observed_selections; positive lead evidence, first_seen_turn 0, positions 1/2 |
| subsequent switch | observed_selections; positive reserve evidence on first entry, without invented reserve order |
| detailschange / -mega | preserve existing preview identity; never create a new selected member solely from a form change |
| win / tie | battles.result and winner_side; unresolved result remains unknown or is quarantined by ingestion policy |

Open team sheet rows describe what was disclosed. An absent set or NULL field means information is missing, not a default. Do not interpret packed stat fields as traditional EVs; Champions stat point representation is not yet validated. The schema does not yet include stat allocations or complete legality rules.

### Selection semantics

For a complete VGC six-preview/four-selected side, exactly two leads and two reserves must be confirmed. The `side_selection_coverage` view calculates counts and completeness from observed rows. The `member_selection_status` view returns:

- lead or reserve: directly witnessed entering play.
- not_selected: a member not observed when all four actual selections have been confirmed and all six preview members exist.
- unknown: a member not observed in a partially revealed side.

For example, a short battle with two confirmed leads and one reserve leaves three members unknown, not unselected. Only lead/reserve status is a directly observed positive label; neither selection completeness nor outcomes may be used as pre-battle model input.

### Integrity

Primary and foreign keys tie every set, move and selection to a particular preview member. A deferred FK ties a known winner to a real side. Check constraints restrict positions, outcomes, and roles. Unique indexes prevent repeated exact logs, repeated known series game numbers, and repeated lead positions within a side. Ingestion still needs cross-row checks (e.g. both sides present, at most four selections, exactly two valid initial leads) and ambiguity handling before committing a game. Null/unknown outcomes are supported without inventing a winner.

## Verified source evidence

Local M-B sample: 324 games, 648 sides, all with six preview entries. Each side has one distinct open team sheet payload (16 sides repeat their identical payload). All 664 OTS events precede start. 62 games have a recognized best-of-three marker, covering 35 distinct series; 262 games have no such marker. This justifies the keys and nullable series fields, but does not yet validate the full set parser, later switch identity, selection completeness, or representativeness.

## Setup and validation

The Compose configuration creates a local PostgreSQL 16 instance bound only to loopback (default host port 5433), a persistent database volume, and the initial migration. Use a private local password in `.env`. The migration runs on first initialization of an empty volume, not every restart.

The schema is designed for the existing sample but ingestion is not implemented yet. The migration and SQL integrity checks passed against PostgreSQL 16 in GitHub Actions run [51221020213](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51221020213). All seven Python tests passed as well. The CI database is ephemeral and does not contain real replay records. Follow the repository README to initialize the container and run the SQL checks. Next: review schema, implement parsers and atomic game loading, test on synthetic cases and the raw sample, and report data quality.
