---
title: Data Sources
tags:
  - vgc
  - data-engineering
  - data-quality
updated: 2026-12-22
---

# Data Sources

## Verified initial sample

- [VGC-Bench dataset](https://huggingface.co/datasets/cameronangliss/vgc-battle-logs)
- File: `logs_gen9championsvgc2026regmb.json`
- Local path: `data/raw/reg_mb.json` (ignored by Git).
- Actual downloaded size: 2,334,303 bytes.
- Actual loaded count: 324 battles.
- Format: historical Pokémon Champions Regulation M-B.
- Python exploration confirmed a dictionary mapping battle IDs to a timestamp and a battle log string.
- The first inspected record has both team previews, open team sheets, four initial switches, later switches and a winner.

> [!warning] Limit of evidence
> Inspecting one battle does not establish the completeness, quality, diversity, or representativeness of the whole file. Measure those during the feasibility audit. Do not train a production recommender on this sample.

## Current target

Regulation M-D started December 2, 2026. [Victory Road regulation schedule](https://victoryroad.pro/champions-regulations/) lists its end as March 3, 2027. Recheck the official rules and competitive schedule when the application is updated.

The VGC-Bench [file list](https://huggingface.co/datasets/cameronangliss/vgc-battle-logs/tree/main) contains M-A and M-B but not M-D. The current collection implementation uses Showdown's [documented public replay API](https://github.com/smogon/pokemon-showdown-client/blob/master/WEB-API.md), with separate M-D BO1 and BO3 format IDs, timestamp pagination, and bounded requests. See [[M-D Collection]].

Other candidate current sources, not yet integrated:

- [Smogon usage statistics](https://www.smogon.com/stats/) for aggregated sets and usage when available.
- [Limitless](https://play.limitlesstcg.com/) for published tournament teams and standings when available.
- [Pikalytics](https://www.pikalytics.com/team/) as an independent, current metagame reference; verify data access and reuse permissions before ingestion.
- [Pokémon Showdown simulator](https://github.com/smogon/pokemon-showdown) for mechanics and team legality.
- [Smogon damage calculator](https://github.com/smogon/damage-calc) for candidate matchup features, pending compatibility tests.

Champions uses stat points instead of traditional EV training. Team legality and stat allocation must depend on the selected game and regulation.

## Audit checklist

- [ ] Audit duplicate battles and series beyond exact duplicate log checks (no exact duplicate logs were excluded in the opening-pair report).
- [x] Count initial lead labels and outcomes: 324 of 324 games included in the opening-pair report.
- [x] Audit preview and OTS presence: all 648 sides have six preview entries and one distinct pre-start OTS payload.
- [x] Validate supported OTS fields and unique preview matching: 3,888 matched sets, 15,534 moves; stat allocation fields remain deferred.
- [x] Measure confirmed selections: 536 complete sides and 112 partial sides out of 648.
- [ ] Determine rating availability and representativeness.
- [x] Identify explicitly marked BO3 series: 62 games across 35 distinct series IDs; 262 games lack a recognizable marker.
- [x] Check recognized series game numbers for duplicates in this sample (none).
- [ ] Account for potential train/test leakage when splitting known series and unknown membership.
- [x] Test bounded current-format collection with provenance and reproducible parser audit: 50 accepted public M-D replays.
- [ ] Scale across dates and test persistent M-D database ingestion.
- [ ] Establish minimum viable baselines before committing to models.

Related: [[Replay Format]], [[engineering-decisions]], [[Lead Pair Report]], [[ETL Feasibility]].
