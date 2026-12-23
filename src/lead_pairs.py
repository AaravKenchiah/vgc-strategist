"""Generate an exploratory opening-pair report from VGC-Bench JSON logs."""

import argparse
from collections import Counter, defaultdict
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SIDES = ("p1", "p2")
FIELDS = ("format", "pokemon_1", "pokemon_2", "appearances", "wins", "win_pct")


def opening_pairs(log):
    """Return (format, pairs by side, winning side), or reject an ambiguous game.

    Use only initial switches between start and turn 1. Species come from
    switch details, not display nicknames or later in-battle forms.
    """
    names = {}
    preview = defaultdict(set)
    leads = {}
    formats = set()
    outcomes = []
    started = False
    opening = False
    first_turn = False

    for line in log.splitlines():
        parts = line.split("|")
        if len(parts) < 2 or parts[0]:
            continue
        event = parts[1]
        if event == "player" and len(parts) >= 4 and parts[2] in SIDES and parts[3]:
            names[parts[2]] = parts[3]
        elif event == "tier" and len(parts) >= 3:
            formats.add(parts[2])
        elif event == "poke" and len(parts) >= 4 and not started:
            preview[parts[2]].add(parts[3].split(",")[0].strip())
        elif event == "start":
            if started:
                raise ValueError("multiple starts")
            started = opening = True
        elif event == "turn" and opening:
            opening = False
            first_turn = len(parts) >= 3 and parts[2] == "1"
        elif event == "switch" and opening:
            if len(parts) < 4:
                raise ValueError("malformed opening switch")
            slot = parts[2].split(":", 1)[0]
            species = parts[3].split(",")[0].strip()
            if slot not in ("p1a", "p1b", "p2a", "p2b") or slot in leads:
                raise ValueError("invalid or repeated opening slot")
            if not species:
                raise ValueError("missing lead species")
            leads[slot] = species
        elif event == "win" and len(parts) >= 3:
            winners = [side for side in SIDES if names.get(side) == parts[2]]
            if len(winners) != 1:
                raise ValueError("unresolved winner")
            outcomes.append(winners[0])
        elif event == "tie":
            outcomes.append(None)

    if not first_turn or set(leads) != {"p1a", "p1b", "p2a", "p2b"}:
        raise ValueError("incomplete opening")
    if len(formats) != 1 or not next(iter(formats)).strip():
        raise ValueError("missing or conflicting format")
    if len(outcomes) != 1 or outcomes[0] is None:
        raise ValueError("no unique winner")

    pairs = {}
    for side in SIDES:
        pair = tuple(sorted((leads[side + "a"], leads[side + "b"])))
        if len(set(pair)) != 2 or not set(pair).issubset(preview[side]):
            raise ValueError("lead pair does not match preview")
        pairs[side] = pair

    return next(iter(formats)), pairs, outcomes[0]


def analyze(battles):
    """Return report rows and game-level quality counts."""
    appearances = Counter()
    wins = Counter()
    quality = Counter()
    seen_logs = set()

    for record in battles.values():
        if not isinstance(record, list) or len(record) != 2 or not isinstance(record[1], str):
            quality["malformed record"] += 1
            continue
        log = record[1]
        if log in seen_logs:
            quality["duplicate exact log"] += 1
            continue
        seen_logs.add(log)
        try:
            fmt, pairs, winning_side = opening_pairs(log)
        except ValueError as exc:
            quality[str(exc)] += 1
            continue
        quality["included"] += 1
        for side, pair in pairs.items():
            key = (fmt, *pair)
            appearances[key] += 1
            wins[key] += side == winning_side

    rows = []
    for key, count in sorted(appearances.items(), key=lambda item: (item[0][0], -item[1], item[0][1:])):
        fmt, first, second = key
        rows.append(dict(zip(FIELDS, (fmt, first, second, count, wins[key], round(100 * wins[key] / count, 2)))))
    return rows, quality


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=ROOT / "data/raw/reg_mb.json")
    parser.add_argument("--output", type=Path, default=ROOT / "data/processed/lead_pairs.csv")
    args = parser.parse_args()
    with args.input.open(encoding="utf-8") as file:
        battles = json.load(file)
    if not isinstance(battles, dict):
        parser.error("expected a JSON object mapping battle IDs to records")
    rows, quality = analyze(battles)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    print(f"Input games: {len(battles)}")
    for status, count in sorted(quality.items()):
        print(f"{status}: {count}")
    print(f"Unique format/pair combinations: {len(rows)}")
    print(f"Player-side appearances: {sum(row['appearances'] for row in rows)}")
    print(f"Player-side wins: {sum(row['wins'] for row in rows)}")
    print(f"Report: {args.output}")


if __name__ == "__main__":
    main()
