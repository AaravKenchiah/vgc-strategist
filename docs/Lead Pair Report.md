---
title: Opening-pair feasibility report
tags:
  - vgc
  - data-quality
status: verified
updated: 2026-12-22
---

# Opening-pair feasibility report

## Reproduce

From the repository root, with the local M-B sample present:

```bash
python -m unittest discover -s tests -v
python src/lead_pairs.py
```

Input: `data/raw/reg_mb.json` (VGC-Bench M-B historical sample; see [[Data Sources]]).

Output: `data/processed/lead_pairs.csv` (ignored by Git). Columns: format, pokemon_1, pokemon_2, appearances, wins, win_pct.

## Verified results

| Measure | Count |
| --- | ---: |
| Input replay games | 324 |
| Included replay games | 324 |
| Excluded replay games | 0 |
| Side observations | 648 |
| Side wins | 324 |
| Unique format/pair combinations | 329 |

A game contributes two observations, one per side, and exactly one win. A sorted pair is order-independent. Species are taken from initial switch details and checked against the side's preview. Later switches and form changes do not enter the report.

### Most common lead pairs in this sample

| Lead pair | Appearances | Wins | Win rate |
| --- | ---: | ---: | ---: |
| Staraptor + Whimsicott | 16 | 8 | 50.00% |
| Archaludon + Pelipper | 15 | 10 | 66.67% |
| Pelipper + Swampert | 13 | 7 | 53.85% |
| Grimmsnarl + Staraptor | 12 | 6 | 50.00% |
| Raichu + Whimsicott | 11 | 3 | 27.27% |

## Limitations

This is a historical M-B sample, not current M-D training data. Multiple observations from a player or BO3 series can be correlated. Exact log duplicates are excluded, but semantic duplicates and series grouping remain unaudited. Small pair counts and differences in team composition or player skill make the win rates unsuitable for ranking optimal choices. No recommendations or prediction model are implemented.

The report establishes lead extraction only. It does not validate the reliability of full team sheets, reserve selection, or other future model inputs. See [[Replay Format]] and [[project-plan]] for the remaining schema and feasibility work.
