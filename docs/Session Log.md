---
title: Session Log
tags:
  - vgc
  - development
updated: 2026-12-22
---

# Session Log

## 2026-12-22 | Setup and initial inspection

### Completed

- Initialized the GitHub repository with a README, ignore rules, folders, exploration script, project plan, and decision log.
- Cloned the project into the development workspace.
- Created a Python 3.12 virtual environment.
- Downloaded the 324-battle historical M-B JSON sample.
- Ran `src/explore.py` successfully against the real dataset; the working tree was clean afterward.
- Confirmed the first battle contains team previews, OTS, leads, revealed backline and outcome.
- Identified M-D as the active target regulation, distinct from our parser test sample.
- Established this Obsidian-compatible documentation vault.

### Decisions

- Local-first before paid cloud infrastructure.
- No paid LLM API; prioritize team generation and matchup selection.
- Target a complete data pipeline, statistical recommendation system and tested software application.
- Keep durable project context in Git-backed Markdown notes.

### Next session

1. Read [[Home]], [[Replay Format]], and [[engineering-decisions]].
2. Review the raw sample and agree on the structured schema.
3. Implement a small parser with tests only after the design is agreed.
4. Audit dataset completeness and investigate current M-D data access.

> [!note] Status
> No replay parser, recommendation model, cloud pipeline or frontend has been implemented yet. The next technical decision is the schema.

## 2026-12-22 | Setup branch and opening-pair baseline

### Completed

- Created the development branch `setup/replay-data`.
- Implemented the narrow exploratory opening-pair report in `src/lead_pairs.py` and seven synthetic tests.
- All seven tests passed. The real sample produced 324 included games, 648 side observations, 324 wins and 329 distinct format/pair combinations.
- The generated CSV is at `data/processed/lead_pairs.csv` and remains ignored by Git.
- Recorded the reproducible command, quality checks and limitations in [[Lead Pair Report]].

### Next session

- Discuss and agree on the full replay schema, especially battle and series identifiers, player-side grain, preview members, OTS, confirmed selection and unknown reserves.
- Implement a general replay parser after the schema is agreed.
- Audit completeness, semantic duplicates, BO3 series and current M-D data sources before introducing models.
