---
title: VGC Strategist
tags:
  - vgc
  - project
status: in-progress
updated: 2026-12-25
---

# VGC Strategist

> [!abstract] Project objective
> Build a data-driven VGC practice and preparation assistant that generates a legal six-Pokémon team with complete competitive sets, then ranks two leads and two reserves against an opponent's team. No paid LLM credits are needed.

## Resume here

**Current milestone:** Pipeline automation and leakage-safe recommendation baselines. Target MVP deadline: **2027-01-18**. See [[Winter Break Plan]].

Completed: repository setup, tested replay ETL, PostgreSQL relational model, analytical views, M-D collection, and local Spark/Parquet transformations. The latest private collection checkpoint contains 450 games (440 accepted, 415 BO3 across 219 known series and 17 UTC dates). The initial 350-replay checkpoint (343 accepted, 318 BO3) was verified with the normal Psycopg loader in a temporary PostgreSQL server and reconciled a duplicate-only rerun. Preview-only feature tables and separate outcome/selection labels use a chronological known-series split. See [[Spark Lake]] and [[M-D Collection]].

**Next action:** The initial private cloud lake is deployed, populated and verified (33 objects, 10 Glue tables and 18 successful Athena queries). The local Airflow DAG has passed a full private checkpoint run with AWS tasks skipped. A resumable local expansion runner and initial three-method recommendation benchmark are implemented. Four bounded batches added 97 accepted BO3 games; continue toward 1,000. The deployed AWS snapshot remains the original validated 350-replay snapshot. See [[AWS Lake]].

> [!warning] Sample limitations
> M-D public uploaded games are not representative of all play. Keep BO1 separate, quarantine unsupported Illusion and incomplete/ambiguous cases, and avoid outcome or within-series leakage.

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
- [[Spark Lake|Validated Spark and partitioned Parquet]]
- [[AWS Lake|Private cloud data lake and deployment runbook]]
- [[Airflow Pipeline|Local orchestration and safety gates]]
- [[Recommendation Baseline|Leakage-safe historical choice prediction]]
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
