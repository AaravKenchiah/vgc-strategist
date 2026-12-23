---
title: Analytical views
status: implemented
updated: 2026-12-22
---

# Analytical views

SQL migration `sql/002_analytics_views.sql` creates four reporting views plus one game-side helper. A view computes results over the normalized relational tables without copying the source data or requiring an extra refresh. This is preferable to materialized views while the dataset is small and growing; benchmark materialization if latency becomes a concern.

| View | Grain | Denominator and interpretation |
| --- | --- | --- |
| `species_usage` | Regulation, format, species | Preview usage = appearances among six-member sides / all eligible sides. Lead rate = leads / appearances with two verified leads. Bring rate = selections / appearances with all four selections verified. |
| `lead_pair_performance` | Regulation, format, unordered pair | Pair appearances / sides with two verified leads. |
| `team_compositions` | Regulation, format, unordered six-species combination | Composition appearances / all eligible sides. |
| `species_matchups` | Regulation, format, own species, opponent species | Directed preview co-occurrences across both sides (36 observations per eligible side), not a head-to-head combat estimate. |

Eligibility: complete six-member previews with six distinct species. Win rates use only resolved win/loss observations; ties and unknowns do not enter the denominator. Undefined rates are NULL, not zero. Every report retains sample counts. BO1/BO3 and regulations remain separate. BO3 games are correlated; these descriptive frequencies are not independent match estimates. No causal claim or recommendation is made. Do not use all-data outcome aggregates as model features: split by time and series first, then derive training-only features.

## Running

For an existing Docker volume initialized by migration 001, apply the new migration once (fresh volumes automatically apply both):

```bash
docker compose exec -T postgres psql -U vgc -d vgc -v ON_ERROR_STOP=1 < sql/002_analytics_views.sql
python -m src.verify_load --require-both-formats
python -m src.analytics --backend postgres --check-parity
```

The analytical CLI writes four ignored, private CSVs in `data/processed/analytics/`. The parity flag requires the entire selected regulation in the database to match the input checkpoint. Without a database use `python -m src.analytics` to run the independent Python reference over the private checkpoint.

Example SQL:

```sql
SELECT species, preview_appearances, preview_usage_rate, bring_rate
FROM vgc.species_usage
WHERE regulation = 'M-D' AND format LIKE '%Bo3%'
ORDER BY preview_appearances DESC
LIMIT 10;
```

## Validation

The 39-test suite includes denominator tests, tie handling, format isolation, directed matchup checks, and SQL/Python parity on synthetic records. [Schema CI](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51240488662) and [current-format smoke CI](https://github.com/AaravKenchiah/vgc-strategist/actions/runs/51240488648) passed; the latter loads ten M-D games with the normal Psycopg loader and independently checks the SQL analytical outputs against Python.

### Offline validation fallback

Use normal PostgreSQL/Docker for daily development. Where the sandbox prevents socket creation, PostgreSQL's single-user backend can run on an isolated initialized test cluster without starting a server. `src.offline_verify` uses private CSV staging, inserts only new battle IDs transactionally, compares exact values in six base tables and three existing views via symmetric EXCEPT ALL, repeats the load with zero new inserts, then checks all four report datasets against Python.

The offline validation is not a test of the normal Psycopg client-server interface; that interface is tested separately in CI. Never point this validation at a production database or a cluster that is running. Use a dedicated temporary test cluster.

```bash
# With PostgreSQL 16 binaries already available on PATH
DB_DIR="$(mktemp -d)"
initdb -D "$DB_DIR" --no-locale --encoding=UTF8
python -m src.offline_verify --postgres "$(command -v postgres)" \
  --data-dir "$DB_DIR" --initialize-schema
```

The helper validates all rows in that isolated database; it is not intended for mixed datasets. Existing Docker volumes and Mac-hosted databases remain untouched.

The full 250-record checkpoint (246 accepted games) passed offline SQL exact reconciliation and report parity. Report row counts across both M-D formats: 158 species usage, 204 lead pair, 153 team composition and 3,116 directed species matchup rows. The 221-game BO3 slice has 94 species, 162 distinct lead pairs, 120 team compositions and 2,089 directed matchup rows. Counts refer to aggregate rows, not independent battles.
