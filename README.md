# VGC Strategist

A data engineering and data science project for competitive Pokémon VGC preparation.

## Planned functionality

1. Generate a regulation-legal team of six with competitive sets, moves, abilities, items, and the applicable stat allocations.
2. Recommend two leads and two reserves against an opponent's team in practice or other settings where assistance is allowed.

No paid LLM API is required. Recommendations will be based on data, optimization, and game mechanics. Neither recommendation engine is implemented yet.

## Milestone 1: Data feasibility

We are learning the replay format and testing whether historical VGC data supports our planned features. See [project plan](docs/project-plan.md) and [engineering decisions](docs/engineering-decisions.md).

## Local setup (macOS/Linux)

```bash
git clone https://github.com/AaravKenchiah/vgc-strategist.git
cd vgc-strategist
python3 -m venv .venv
source .venv/bin/activate
curl -fL https://huggingface.co/datasets/cameronangliss/vgc-battle-logs/resolve/main/logs_gen9championsvgc2026regmb.json -o data/raw/reg_mb.json
python src/explore.py
```

Use `python src/explore.py --full` to inspect the entire first battle log. The script uses only Python's standard library.

### Opening-pair feasibility report

With the historical M-B sample downloaded, run:

```bash
python -m unittest discover -s tests -v
python src/lead_pairs.py
```

The report writes `data/processed/lead_pairs.csv` with format, sorted lead species, appearances, wins and win percentage, and prints game-quality counts. The input and generated report stay out of Git. The report is descriptive, not a recommendation model; small samples and repeated best-of-three games can distort win rates. See [the feasibility notes](docs/Lead%20Pair%20Report.md).

### Local PostgreSQL (schema setup)

Install Docker with the Compose plugin first. From the repository root:

```bash
cp .env.example .env
# Edit .env and replace the example password with your own.
docker compose up -d --wait
docker compose exec -T postgres psql -U vgc -d vgc -v ON_ERROR_STOP=1 < tests/test_replay_schema.sql
```

The local database is named `vgc`, listens on localhost port 5433 by default, and uses the private password in `.env`. Inspect the schema with:

```bash
docker compose exec postgres psql -U vgc -d vgc -c '\dt vgc.*'
```

Stop the server with `docker compose down`; the data volume remains intact. The SQL migration is run only on first initialization of a fresh volume. Never delete a volume containing needed data. See [the replay schema design](docs/Replay%20Schema.md) for the relationships and validation rules. The [GitHub Actions workflow](.github/workflows/replay-schema.yml) runs both the Python suite and the PostgreSQL integration checks in an ephemeral Compose database. The schema, parser, loader, historical reconciliation, and idempotent rerun checks passed in CI. Your local database remains separate and persistent.

### Parse and load the historical replays

From the repository root, with the downloaded sample and PostgreSQL running:

```bash
python -m src.replay_parser
python -m pip install -r requirements.txt
python -m src.load_replays
```

The parser-only command prints aggregate counts without any database. For loading, the CLI prompts for your private PostgreSQL password if `PGPASSWORD` is not set; connection parameters default to the Compose database and can be overridden with standard PostgreSQL environment variables (`PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`). One transaction per game makes partial inserts roll back. A repeat of an exact replay is a no-op; conflicting battle IDs or known series games are reported and never overwritten. See [ETL feasibility](docs/ETL%20Feasibility.md) for the sample audit and limitations.

### Project structure

- `data/raw/`: unchanged source files, excluded from Git.
- `data/processed/`: derived data, excluded from Git.
- `src/`: reusable source code.
- `sql/`: versioned PostgreSQL schema migrations.
- `compose.yaml`: local PostgreSQL container definition.
- `notebooks/`: exploratory analyses.
- `tests/`: automated checks as the parser develops.
- `docs/`: requirements and decision log.

## Data attribution

Initial source: [VGC-Bench battle logs](https://huggingface.co/datasets/cameronangliss/vgc-battle-logs), a research dataset derived from public Pokémon Showdown replays. The initial small Regulation M-B file contains 324 historical battles. This sample is not necessarily representative of current play. Source data is downloaded locally rather than redistributed here.

Pokémon and related names belong to their respective owners. This is an independent educational project, not affiliated with the official game or tournaments.
