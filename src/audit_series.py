"""Assess time coverage, repeated teams and a series-safe BO3 holdout."""

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import json
from pathlib import Path

from src.collect_replays import load_checkpoint
from src.replay_parser import ROOT, key, parse_dataset


def composition(members):
    """Order-independent species composition; not proof of team identity."""
    return tuple(sorted(key(member.species) for member in members))


def disclosed_signature(members):
    """Compare only observed OTS fields, not undisclosed stat allocations."""
    if any(member.set_data is None for member in members):
        return None

    def field(value):
        return None if value is None else key(str(value))

    return tuple(sorted(
        (key(m.species), field(m.set_data.held_item), field(m.set_data.ability),
         field(m.set_data.nature), m.set_data.level, field(m.set_data.gender),
         tuple(sorted(key(move) for move in m.set_data.moves)))
        for m in members
    ))


def series_audit(replays, cutoff):
    if cutoff.tzinfo is None:
        raise ValueError("cutoff must include a timezone")
    bo3 = [r for r in replays if r.regulation == "M-D" and r.format.endswith("(Bo3)")]
    grouped = defaultdict(list)
    compositions = defaultdict(set)
    signatures = defaultdict(set)
    for replay in bo3:
        if not replay.series_id:
            continue
        grouped[replay.series_id].append(replay)
        for members in replay.sides.values():
            compositions[composition(members)].add(replay.series_id)
            sig = disclosed_signature(members)
            if sig is not None:
                signatures[sig].add(replay.series_id)
    partition = {"train": [], "holdout": [], "crossing_excluded": []}
    for games in grouped.values():
        first = min(g.uploaded_at for g in games)
        last = max(g.uploaded_at for g in games)
        if last < cutoff:
            label = "train"
        elif first >= cutoff:
            label = "holdout"
        else:
            label = "crossing_excluded"
        partition[label].extend(games)

    counts = {}
    signatures_by_partition = {}
    compositions_by_partition = {}
    for label, games in partition.items():
        counts[label] = {
            "games": len(games),
            "series": len({r.series_id for r in games}),
        }
        signatures_by_partition[label] = {
            sig for replay in games for members in replay.sides.values()
            if (sig := disclosed_signature(members)) is not None
        }
        compositions_by_partition[label] = {
            composition(members) for replay in games for members in replay.sides.values()
        }

    return {
        "bo3_games": len(bo3),
        "series_known": len(grouped),
        "games_without_series_excluded": sum(r.series_id is None for r in bo3),
        "upload_day_utc": dict(sorted(Counter(r.uploaded_at.astimezone(timezone.utc).date().isoformat() for r in bo3).items())),
        "observed_games_per_series": dict(sorted(Counter(len(games) for games in grouped.values()).items())),
        "series_without_observed_game_1": sum(not any(r.series_game_no == 1 for r in games) for games in grouped.values()),
        "distinct_species_compositions": len(compositions),
        "compositions_in_multiple_series": sum(len(ids) > 1 for ids in compositions.values()),
        "distinct_disclosed_signatures": len(signatures),
        "disclosed_signatures_in_multiple_series": sum(len(ids) > 1 for ids in signatures.values()),
        "cutoff_utc": cutoff.astimezone(timezone.utc).isoformat(),
        "candidate_time_split": counts,
        "train_holdout_composition_overlap": len(compositions_by_partition["train"] & compositions_by_partition["holdout"]),
        "train_holdout_disclosed_signature_overlap": len(signatures_by_partition["train"] & signatures_by_partition["holdout"]),
    }


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--input", type=Path, default=ROOT / "data/raw/reg_md.json")
    cli.add_argument("--cutoff", required=True, help="UTC date YYYY-MM-DD; cutoff begins at 00:00 UTC")
    args = cli.parse_args()
    try:
        cutoff = datetime.strptime(args.cutoff, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        cli.error("cutoff must be YYYY-MM-DD")
    raw, _ = load_checkpoint(args.input, args.input.with_name(args.input.stem + "_manifest.json"))
    replays, quality = parse_dataset(raw, args.input.name, "Pokemon Showdown")
    print(json.dumps({"parse_quality": dict(quality), **series_audit(replays, cutoff)}, indent=2))


if __name__ == "__main__":
    main()
