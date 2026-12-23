"""Reference analytics over parsed replay data, and export of PostgreSQL views.

The reference implementation allows local audits without a database; the SQL
views are the production analytical interface. Both use identical grains.
"""
import argparse
from collections import Counter, defaultdict
import csv
from getpass import getpass
import json
import math
from decimal import Decimal
import os
from pathlib import Path

from src.collect_replays import load_checkpoint
from src.replay_parser import ROOT, parse_dataset

REPORTS = ("species_usage", "lead_pair_performance", "team_compositions", "species_matchups")


def rate(numerator, denominator):
    return numerator / denominator if denominator else None


def reference(replays):
    groups = defaultdict(list)
    for replay in replays:
        sides = {}
        for side, members in replay.sides.items():
            team = tuple(sorted(m.species for m in members))
            if len(team) != 6 or len(set(team)) != 6:
                continue
            roles = {m.species: m.selection.role if m.selection else None for m in members}
            leads = tuple(sorted(s for s, role in roles.items() if role == "lead"))
            complete = len(leads) == 2 and sum(role == "reserve" for role in roles.values()) == 2
            outcome = ("win" if side == replay.winner_side else "loss") if replay.result == "win" else replay.result
            sides[side] = (team, roles, leads, complete, outcome)
        for side, record in sides.items():
            opponent = next((v[0] for s, v in sides.items() if s != side), None)
            groups[(replay.regulation, replay.format)].append((*record, opponent))
    result = {r: [] for r in REPORTS}
    for (regulation, fmt), sides in groups.items():
        base = {"regulation": regulation, "format": fmt}
        total = len(sides)
        lead_total = sum(len(r[2]) == 2 for r in sides)
        species, pairs, teams, matchups = (defaultdict(Counter) for _ in range(4))
        for team, roles, leads, complete, outcome, opponent in sides:
            resolved, won = outcome in ("win", "loss"), outcome == "win"
            for member in team:
                c = species[member]
                c.update(preview_appearances=1, resolved_appearances=resolved, preview_wins=won,
                         lead_eligible_appearances=len(leads) == 2,
                         lead_appearances=len(leads) == 2 and member in leads,
                         bring_eligible_appearances=complete,
                         bring_appearances=complete and roles[member] in ("lead", "reserve"))
            counts = dict(appearances=1, resolved_appearances=resolved, wins=won)
            teams[team].update(counts)
            if len(leads) == 2:
                pairs[leads].update(counts)
            if opponent:
                for own in team:
                    for other in opponent:
                        matchups[own, other].update(counts)
        for name, c in species.items():
            result["species_usage"].append(dict(base, species=name, total_sides=total, **c,
                preview_usage_rate=rate(c["preview_appearances"], total),
                preview_win_rate=rate(c["preview_wins"], c["resolved_appearances"]),
                lead_rate=rate(c["lead_appearances"], c["lead_eligible_appearances"]),
                bring_rate=rate(c["bring_appearances"], c["bring_eligible_appearances"])))
        for report, label, data, denominator in (
                ("lead_pair_performance", "lead_pair", pairs, lead_total),
                ("team_compositions", "team", teams, total)):
            for key, c in data.items():
                result[report].append(dict(base, **{label: key}, eligible_sides=denominator, **c,
                    usage_rate=rate(c["appearances"], denominator),
                    win_rate=rate(c["wins"], c["resolved_appearances"])))
        for (own, other), c in matchups.items():
            result["species_matchups"].append(dict(base, own_species=own, opponent_species=other,
                **c, win_rate=rate(c["wins"], c["resolved_appearances"])))
    return result


def postgres(connection, regulation):
    from psycopg.rows import dict_row
    result = {}
    with connection.cursor(row_factory=dict_row) as cursor:
        for report in REPORTS:
            # REPORTS is a fixed allowlist, not user-provided SQL.
            result[report] = cursor.execute(
                f"SELECT * FROM vgc.{report} WHERE regulation = %s", (regulation,)
            ).fetchall()
    return result


KEYS = {
    "species_usage": ("regulation", "format", "species"),
    "lead_pair_performance": ("regulation", "format", "lead_pair"),
    "team_compositions": ("regulation", "format", "team"),
    "species_matchups": ("regulation", "format", "own_species", "opponent_species"),
}


def assert_parity(expected, actual):
    """Compare grains and values, allowing PostgreSQL numeric rounding."""
    def canonical(v):
        return tuple(v) if isinstance(v, list) else v

    for report in REPORTS:
        def index(rows):
            indexed = {tuple(canonical(row[k]) for k in KEYS[report]): row for row in rows}
            if len(indexed) != len(rows):
                raise ValueError(f"duplicate report key: {report}")
            return indexed

        left, right = index(expected[report]), index(actual[report])
        if left.keys() != right.keys():
            raise ValueError(f"report key mismatch: {report}")
        for key, row in left.items():
            other = right[key]
            if row.keys() != other.keys():
                raise ValueError(f"report column mismatch: {report}")
            for col, value in row.items():
                compared = other[col]
                if isinstance(value, (float, Decimal)) and isinstance(compared, (float, Decimal)):
                    equal = math.isclose(float(value), float(compared), rel_tol=1e-12, abs_tol=1e-12)
                else:
                    equal = canonical(value) == canonical(compared)
                if not equal:
                    raise ValueError(f"report value mismatch: {report}.{col}")


def write_reports(reports, destination):
    destination.mkdir(parents=True, exist_ok=True)
    for name, rows in reports.items():
        if not rows:
            raise ValueError(f"no rows for {name}; refusing to export incomplete report")
        fields = list(rows[0])
        with (destination / f"{name}.csv").open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fields)
            writer.writeheader()
            for row in sorted(rows, key=lambda r: (
                    r["format"], -r.get("preview_appearances", r.get("appearances", 0)),
                    repr(r))):
                writer.writerow({k: json.dumps(v, ensure_ascii=False) if isinstance(v, (tuple, list)) else v
                                 for k, v in row.items()})


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--backend", choices=("python", "postgres"), default="python")
    cli.add_argument("--input", type=Path, default=ROOT / "data/raw/reg_md.json")
    cli.add_argument("--regulation", default="M-D")
    cli.add_argument("--output", type=Path, default=ROOT / "data/processed/analytics")
    cli.add_argument("--check-parity", action="store_true", help="compare PostgreSQL reports with the entire input checkpoint for the regulation")
    args = cli.parse_args()
    if args.check_parity and args.backend != "postgres":
        cli.error("--check-parity requires --backend postgres")
    if args.backend == "python" or args.check_parity:
        raw, _ = load_checkpoint(args.input, args.input.with_name(args.input.stem + "_manifest.json"))
        replays, quality = parse_dataset(raw, args.input.name, "Pokemon Showdown")
        expected = reference([r for r in replays if r.regulation == args.regulation])
        reports = expected
        print(json.dumps({"parse_quality": dict(quality)}, indent=2))
    if args.backend == "postgres":
        import psycopg
        password = os.getenv("PGPASSWORD") or getpass("PostgreSQL password: ")
        with psycopg.connect(host=os.getenv("PGHOST", "127.0.0.1"),
                             port=int(os.getenv("PGPORT", "5433")),
                             dbname=os.getenv("PGDATABASE", "vgc"), user=os.getenv("PGUSER", "vgc"),
                             password=password, autocommit=True) as conn:
            reports = postgres(conn, args.regulation)
        if args.check_parity:
            assert_parity(expected, reports)
            print("Python/PostgreSQL analytical parity passed")
    write_reports(reports, args.output)
    print(json.dumps({"backend": args.backend, "report_rows": {k: len(v) for k, v in reports.items()}}, indent=2))


if __name__ == "__main__":
    main()
