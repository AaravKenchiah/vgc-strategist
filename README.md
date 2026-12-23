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

### Project structure

- `data/raw/`: unchanged source files, excluded from Git.
- `data/processed/`: derived data, excluded from Git.
- `src/`: reusable source code.
- `notebooks/`: exploratory analyses.
- `tests/`: automated checks as the parser develops.
- `docs/`: requirements and decision log.

## Data attribution

Initial source: [VGC-Bench battle logs](https://huggingface.co/datasets/cameronangliss/vgc-battle-logs), a research dataset derived from public Pokémon Showdown replays. The initial small Regulation M-B file contains 324 historical battles. This sample is not necessarily representative of current play. Source data is downloaded locally rather than redistributed here.

Pokémon and related names belong to their respective owners. This is an independent educational project, not affiliated with the official game or tournaments.
