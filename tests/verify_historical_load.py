"""Integration check for the verified historical sample on an empty test DB."""

import json
import os
from pathlib import Path

import psycopg

from src.load_replays import load_dataset
from src.replay_parser import parse_dataset, read_dataset


def main():
    path = Path("data/raw/reg_mb.json")
    replays, quality = parse_dataset(read_dataset(path), path.name)
    assert quality == {"accepted": 324}, quality
    expected = {
        "battles": 324,
        "battle_sides": 648,
        "preview_members": 3888,
        "pokemon_sets": 3888,
        "set_moves": 15534,
        "observed_selections": 2447,
    }
    with psycopg.connect(host="127.0.0.1", port=5433, dbname="vgc", user="vgc",
                         password=os.environ["PGPASSWORD"], autocommit=True) as conn:
        assert load_dataset(conn, replays) == {"inserted": 324}
        assert load_dataset(conn, replays) == {"duplicate": 324}
        with conn.cursor() as cursor:
            counts = {table: cursor.execute(f"SELECT count(*) FROM vgc.{table}").fetchone()[0]
                      for table in expected}
            assert counts == expected, counts
            status_counts = dict(cursor.execute("""
                SELECT selection_status, count(*) FROM vgc.member_selection_status
                GROUP BY selection_status
            """).fetchall())
            assert status_counts == {"lead": 1296, "reserve": 1151, "not_selected": 1072, "unknown": 369}, status_counts
            coverage = dict(cursor.execute("""
                SELECT selection_complete, count(*) FROM vgc.side_selection_coverage
                GROUP BY selection_complete
            """).fetchall())
            assert coverage == {True: 536, False: 112}, coverage
    print(json.dumps({"row_counts": counts, "selection_status": status_counts,
                      "complete_sides": coverage[True], "partial_sides": coverage[False],
                      "inserted": 324, "duplicate_rerun": 324}, indent=2))


if __name__ == "__main__":
    main()
