"""Reconcile a private replay checkpoint against PostgreSQL, including a repeat load."""

import argparse
from collections import Counter
from getpass import getpass
import json
import os
from pathlib import Path

from src.collect_replays import load_checkpoint
from src.load_replays import load_dataset, rows_for_replay
from src.replay_parser import ROOT, parse_dataset


# Explicit projected columns match rows_for_replay; never print actual rows.
COLUMNS = {
    "battles": "battle_id, source_dataset, source_file, replay_sha256, uploaded_at, format, regulation, series_id, series_game_no, result, winner_side",
    "battle_sides": "battle_id, side",
    "preview_members": "battle_id, side, preview_slot, species",
    "pokemon_sets": "battle_id, side, preview_slot, held_item, ability, nature, level, gender",
    "set_moves": "battle_id, side, preview_slot, move_slot, move",
    "observed_selections": "battle_id, side, preview_slot, selection_role, lead_position, first_seen_turn",
    "member_selection_status": "battle_id, side, preview_slot, species, selection_status, first_seen_turn",
    "side_selection_coverage": "battle_id, side, preview_count, observed_count, lead_count, reserve_count, selection_complete",
    "side_outcomes": "battle_id, side, outcome",
}


class VerificationError(RuntimeError):
    pass


def expected_rows(replays):
    tables = {name: [] for name in COLUMNS}
    for replay in replays:
        battle, children = rows_for_replay(replay)
        tables["battles"].append(battle)
        for name, rows in children.items():
            tables[name].extend(rows)
        for side, members in replay.sides.items():
            roles = Counter(m.selection.role for m in members if m.selection)
            total = sum(roles.values())
            complete = len(members) == 6 and roles == {"lead": 2, "reserve": 2}
            tables["side_selection_coverage"].append(
                (replay.battle_id, side, len(members), total, roles["lead"], roles["reserve"], complete)
            )
            outcome = ("win" if side == replay.winner_side else "loss") if replay.result == "win" else replay.result
            tables["side_outcomes"].append((replay.battle_id, side, outcome))
            for slot, member in enumerate(members, 1):
                selection = member.selection
                status = selection.role if selection else ("not_selected" if complete else "unknown")
                tables["member_selection_status"].append(
                    (replay.battle_id, side, slot, member.species, status,
                     selection.first_seen_turn if selection else None)
                )
    return tables


def reconcile(connection, replays):
    """Compare exact row multisets scoped to input IDs, not global table counts."""
    ids = [r.battle_id for r in replays]
    expected = expected_rows(replays)
    with connection.cursor() as cursor:
        for name, columns in COLUMNS.items():
            actual = cursor.execute(
                f"SELECT {columns} FROM vgc.{name} WHERE battle_id = ANY(%s)", (ids,)
            ).fetchall()
            if Counter(actual) != Counter(expected[name]):
                raise VerificationError(f"row reconciliation failed for {name}")
    return {name: len(rows) for name, rows in expected.items()}


def verify(connection, replays):
    if not replays:
        raise VerificationError("no accepted replays")
    first = load_dataset(connection, replays)
    if first["conflict"] or first["inserted"] + first["duplicate"] != len(replays):
        raise VerificationError("initial load conflicted or did not process all accepted replays")
    counts = reconcile(connection, replays)
    repeat = load_dataset(connection, replays)
    if repeat != {"duplicate": len(replays)}:
        raise VerificationError("repeat load was not entirely duplicate-safe")
    if reconcile(connection, replays) != counts:
        raise VerificationError("repeat load changed counts")
    return {"first_load": dict(first), "repeat_load": dict(repeat), "verified_rows": counts}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--input", type=Path, default=ROOT / "data/raw/reg_md.json")
    cli.add_argument("--require-both-formats", action="store_true", help="require accepted BO1 and BO3 replays")
    args = cli.parse_args()
    raw, manifest = load_checkpoint(args.input, args.input.with_name(args.input.stem + "_manifest.json"))
    replays, quality = parse_dataset(raw, args.input.name, "Pokemon Showdown")
    if not replays or any(r.regulation != "M-D" for r in replays):
        cli.error("expected nonempty accepted Regulation M-D data")
    formats = Counter(manifest[r.battle_id]["format_id"] for r in replays)
    if args.require_both_formats and len(formats) != 2:
        cli.error("smoke check requires accepted replays in both ladder formats")
    print(json.dumps({"input_games": len(raw), "parse_quality": dict(quality),
                      "accepted_formats": dict(formats)}, indent=2), flush=True)
    import psycopg
    password = os.getenv("PGPASSWORD") or getpass("PostgreSQL password: ")
    try:
        with psycopg.connect(host=os.getenv("PGHOST", "127.0.0.1"),
                             port=int(os.getenv("PGPORT", "5433")),
                             dbname=os.getenv("PGDATABASE", "vgc"), user=os.getenv("PGUSER", "vgc"),
                             password=password, autocommit=True) as conn:
            print(json.dumps(verify(conn, replays), indent=2))
    except VerificationError as exc:
        cli.exit(1, f"{exc}\n")
    except psycopg.Error as exc:
        cli.exit(1, f"PostgreSQL operation failed (SQLSTATE {exc.sqlstate or 'unavailable'}).\n")


if __name__ == "__main__":
    main()
