"""Inspect the first record in a VGC-Bench JSON file.

This is exploratory code, not the final replay parser.
"""

import argparse
import json
from pathlib import Path


def main():
    project_root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--path",
        type=Path,
        default=project_root / "data" / "raw" / "reg_mb.json",
        help="Path to a downloaded VGC-Bench JSON file.",
    )
    parser.add_argument("--full", action="store_true", help="Print the full log.")
    args = parser.parse_args()

    # JSON objects load as dictionaries; each key is a battle ID.
    with args.path.open("r", encoding="utf-8") as file:
        battles = json.load(file)

    print("Total battles:", len(battles))
    if not battles:
        print("No battle records found.")
        return

    # Inspect one record before designing transformations for the whole file.
    battle_id = next(iter(battles))
    timestamp, battle_log = battles[battle_id]

    print("Battle ID:", battle_id)
    print("Timestamp (epoch seconds):", timestamp)
    print("Battle log type:", type(battle_log).__name__)

    print("\nBattle log:")
    if args.full:
        print(battle_log)
    else:
        # Limit the initial output to make manual inspection manageable.
        print("\n".join(battle_log.splitlines()[:60]))
        print("\nRun with --full to inspect the entire log.")


if __name__ == "__main__":
    main()
