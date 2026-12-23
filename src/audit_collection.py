"""Audit public replay collection coverage by ladder format without player data."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path

from src.collect_replays import load_checkpoint
from src.replay_parser import ROOT, audit, parse_dataset


def summarize(raw, manifest, source_file):
    replays, quality = parse_dataset(raw, source_file, "Pokemon Showdown")
    groups = {}
    for fmt in sorted({m["format_id"] for m in manifest.values()}):
        ids = {i for i, m in manifest.items() if m["format_id"] == fmt}
        rows = [r for r in replays if r.battle_id in ids]
        times = [manifest[i]["uploadtime"] for i in ids]
        counts = audit(rows)["counts"]
        counts["sides_with_full_ots"] = sum(
            all(member.set_data is not None for member in members)
            for replay in rows for members in replay.sides.values()
        )
        groups[fmt] = {
            "collected": len(ids),
            "accepted": len(rows),
            "not_accepted": len(ids) - len(rows),
            "rating_present": sum(manifest[i]["rating"] is not None for i in ids),
            "earliest_upload_utc": datetime.fromtimestamp(min(times), timezone.utc).isoformat(),
            "latest_upload_utc": datetime.fromtimestamp(max(times), timezone.utc).isoformat(),
            **counts,
        }
    return {"input_games": len(raw), "quality": dict(quality), **audit(replays),
            "by_format": groups}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--input", type=Path, default=ROOT / "data/raw/reg_md.json")
    args = cli.parse_args()
    manifest_path = args.input.with_name(args.input.stem + "_manifest.json")
    raw, manifest = load_checkpoint(args.input, manifest_path)
    if not raw:
        cli.error("no collected replays; run the collector first")
    print(json.dumps(summarize(raw, manifest, args.input.name), indent=2))


if __name__ == "__main__":
    main()
