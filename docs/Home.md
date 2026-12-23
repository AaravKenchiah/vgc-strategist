---
title: VGC Strategist
tags:
  - vgc
  - project
status: in-progress
updated: 2026-12-22
---

# VGC Strategist

> [!abstract] Project objective
> Build a data-driven VGC practice and preparation assistant that generates a legal six-Pokémon team with complete competitive sets, then ranks two leads and two reserves against an opponent's team. No paid LLM credits are needed.

## Resume here

**Current milestone:** Data feasibility. Target MVP deadline: **2027-01-18**. See [[Winter Break Plan]].

Completed: repository initialization, local clone, Python virtual environment, download of 324 historical Regulation M-B battles, successful execution of the exploration script, and a tested opening-pair feasibility report covering all 324 games, and a normalized PostgreSQL schema with local Compose configuration. PostgreSQL schema checks passed in GitHub Actions. The replay parser and transactional loader are implemented; all 324 M-B games were parsed and loaded into PostgreSQL in CI, and the repeated load added no duplicates. See [[ETL Feasibility]] for the verified counts and remaining audit work.

**Next action:** Expand the current 250-game M-D snapshot toward 1,000 accepted BO3 games. The full 246 accepted games have been reconciled in isolated standalone PostgreSQL; the four analytical views pass SQL/Python parity. Next: investigate rejected identity replacements, implement leakage-safe training feature tables, and run the same private snapshot through the normal local Docker/Psycopg interface.

> [!warning] Current regulation versus test data
> As of 2026-12-22, the official Pokémon Champions regulation is M-D. The local M-B data is only for parser development. We have collected 250 M-D games, of which 246 passed parsing (221 BO3); the sample is not a representative training dataset yet. See [[Data Sources]].

## Knowledge map

- [[project-plan|Project plan and milestones]]
- [[Winter Break Plan|January 18 delivery target and AWS cost guardrail]]
- [[engineering-decisions|Engineering decisions and tradeoffs]]
- [[Data Sources|Datasets and feasibility]]
- [[Replay Format|Replay format and parsing notes]]
- [[Replay Schema|PostgreSQL schema and event mapping]]
- [[Lead Pair Report|Opening-pair feasibility results]]
- [[ETL Feasibility|Replay ETL and quality audit]]
- [[M-D Collection|Current-format collection and audit]]
- [[Analytical Views|SQL and Python analytical reports]]
- [[Session Log|Session checkpoints and progress]]

## Planned scope

- Team generator: six legal Pokémon, moves, held items, abilities, nature/stat alignment and applicable stat allocations; Showdown export.
- Matchup recommender: rank candidate combinations of two leads and two reserves against the opponent at team preview.
- Data platform: reproducible ingestion, validated transforms, versioned regulations and evaluation datasets.
- Software product: tested backend and a usable UI. Cloud services, caching and deployment will be selected when justified.

Out of scope for version one: conversational AI, live move coaching, and claims that historical choices are optimal. Only use recommendations in practice or settings where assistance is permitted.

## Learning workflow

For major technical changes, explain the problem, alternatives, decision, implementation, and tests. The developer should understand and participate in architecture decisions. Keep implemented functionality separate from proposed functionality.

## Source of truth

The tracked Markdown files in this folder and the Git history are durable project context. Start here in a new session, read relevant notes and inspect current code before making changes. Record substantive outcomes and next steps in [[Session Log]] and new design decisions in [[engineering-decisions]].

This repository is public. Do not store personal information, credentials, or private datasets here.
