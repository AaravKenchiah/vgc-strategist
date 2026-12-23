"""Load parsed replays into PostgreSQL with one atomic transaction per game."""

import argparse
from collections import Counter
from getpass import getpass
import json
import os
from pathlib import Path

from src.replay_parser import ROOT, audit, parse_dataset, read_dataset


INSERT_BATTLE = """
INSERT INTO vgc.battles (
    battle_id, source_dataset, source_file, replay_sha256, uploaded_at,
    format, regulation, series_id, series_game_no, result, winner_side
) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
ON CONFLICT DO NOTHING RETURNING battle_id
"""
CHILD_INSERTS = {
    "battle_sides": "INSERT INTO vgc.battle_sides (battle_id, side) VALUES (%s, %s)",
    "preview_members": """INSERT INTO vgc.preview_members
        (battle_id, side, preview_slot, species) VALUES (%s, %s, %s, %s)""",
    "pokemon_sets": """INSERT INTO vgc.pokemon_sets
        (battle_id, side, preview_slot, held_item, ability, nature, level, gender)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
    "set_moves": """INSERT INTO vgc.set_moves
        (battle_id, side, preview_slot, move_slot, move) VALUES (%s, %s, %s, %s, %s)""",
    "observed_selections": """INSERT INTO vgc.observed_selections
        (battle_id, side, preview_slot, selection_role, lead_position, first_seen_turn)
        VALUES (%s, %s, %s, %s, %s, %s)""",
}


def rows_for_replay(replay):
    battle = (replay.battle_id, replay.source_dataset, replay.source_file,
              replay.replay_sha256, replay.uploaded_at, replay.format, replay.regulation,
              replay.series_id, replay.series_game_no, replay.result, replay.winner_side)
    children = {table: [] for table in CHILD_INSERTS}
    for side, members in replay.sides.items():
        children["battle_sides"].append((replay.battle_id, side))
        for slot, member in enumerate(members, 1):
            identity = (replay.battle_id, side, slot)
            children["preview_members"].append((*identity, member.species))
            if member.set_data:
                s = member.set_data
                children["pokemon_sets"].append((*identity, s.held_item, s.ability, s.nature, s.level, s.gender))
                children["set_moves"].extend((*identity, i, move) for i, move in enumerate(s.moves, 1))
            if member.selection:
                s = member.selection
                children["observed_selections"].append((*identity, s.role, s.lead_position, s.first_seen_turn))
    return battle, children


def load_game(connection, replay):
    """Accept an exact repeat as a no-op; quarantine competing IDs/series games.

    An unexpected database exception is allowed to propagate: the transaction
    rolls back and the caller stops rather than silently dropping rows.
    """
    battle, children = rows_for_replay(replay)
    with connection.transaction():
        with connection.cursor() as cursor:
            cursor.execute(INSERT_BATTLE, battle)
            if cursor.fetchone() is None:
                cursor.execute("""
                    SELECT battle_id, replay_sha256 FROM vgc.battles
                    WHERE battle_id = %s OR replay_sha256 = %s
                       OR (series_id = %s AND series_game_no = %s)
                """, (replay.battle_id, replay.replay_sha256,
                      replay.series_id, replay.series_game_no))
                matches = cursor.fetchall()
                if len(matches) == 1 and matches[0][1] == replay.replay_sha256:
                    return "duplicate"
                return "conflict"
            for table, rows in children.items():
                if rows:
                    cursor.executemany(CHILD_INSERTS[table], rows)
    return "inserted"


def load_dataset(connection, replays):
    counts = Counter()
    for replay in replays:
        counts[load_game(connection, replay)] += 1
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=ROOT / "data/raw/reg_mb.json")
    parser.add_argument("--host", default=os.getenv("PGHOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.getenv("PGPORT", "5433")))
    parser.add_argument("--dbname", default=os.getenv("PGDATABASE", "vgc"))
    parser.add_argument("--user", default=os.getenv("PGUSER", "vgc"))
    parser.add_argument("--source-dataset", default="VGC-Bench")
    args = parser.parse_args()
    try:
        import psycopg
    except ImportError:
        parser.error("install the PostgreSQL adapter with pip install -r requirements.txt")
    data = read_dataset(args.input)
    replays, parse_quality = parse_dataset(data, args.input.name, args.source_dataset)
    print(json.dumps({"input_games": len(data), "parse_quality": dict(parse_quality),
                      "parsed": audit(replays)}, indent=2), flush=True)
    password = os.getenv("PGPASSWORD") or getpass("PostgreSQL password: ")
    try:
        with psycopg.connect(host=args.host, port=args.port, dbname=args.dbname,
                             user=args.user, password=password, autocommit=True) as conn:
            loaded = load_dataset(conn, replays)
    except psycopg.Error as exc:
        # Avoid printing SQL parameters or connection credentials.
        parser.exit(1, f"PostgreSQL operation failed (SQLSTATE {exc.sqlstate or 'unavailable'}). "
                       "Earlier fully committed games remain safe to retry.\n")
    print(json.dumps({"load_quality": dict(loaded)}, indent=2))
    if loaded.get("conflict") or any(k.startswith("rejected:") for k in parse_quality):
        parser.exit(2, "Some records were rejected or conflicted; inspect the aggregate quality report.\n")


if __name__ == "__main__":
    main()
