"""Resumable local-only BO3 expansion, with one immutable checkpoint per batch."""
import argparse
from dataclasses import asdict
from datetime import datetime, timezone
import fcntl
import json
from pathlib import Path
import re
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

from src.collect_replays import CollectionError, atomic_json
from src.pipeline import (DEFAULT_CUTOFF, DEFAULT_SOURCE, MAX_NEW, RunConfig,
                          audit, freeze, frozen_checkpoint, manifest_path, raw_path, run_path)
from src.replay_parser import ROOT, parse_dataset

# UTC search boundaries: first sample gaps in the existing checkpoint, then revisit
# sampled dates. A search can spill into earlier dates; these are not date filters.
DEFAULT_DAYS = ("2026-12-17", "2026-12-19", "2026-12-22", "2026-12-25",
                "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12",
                "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16",
                "2026-12-18", "2026-12-20", "2026-12-21", "2026-12-23", "2026-12-24")


def checkpoint_summary(run, cfg):
    raw = frozen_checkpoint(run, cfg)
    report = audit(run, cfg)
    games, _ = parse_dataset(raw, "reg_md.json", "Pokemon Showdown")
    return {"raw": report["games"], "accepted": report["accepted"],
            "accepted_bo3": sum(g.format.endswith("(Bo3)") for g in games),
            "train_bo3": report["train_games"], "holdout_bo3": report["holdout_games"]}


def export_checkpoint(run, destination):
    with tempfile.NamedTemporaryFile(dir=destination.parent, suffix=".zip", delete=False) as f:
        temporary = Path(f.name)
    try:
        with ZipFile(temporary, "w", ZIP_DEFLATED) as archive:
            for path in (raw_path(run), manifest_path(raw_path(run))):
                archive.write(path, path.name)
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)


def expand(name, batches=1, target=1000, days=DEFAULT_DAYS,
           source=DEFAULT_SOURCE, cutoff=DEFAULT_CUTOFF, root=ROOT):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,60}", name):
        raise ValueError("name must be a short safe identifier")
    if type(batches) is not int or not 1 <= batches <= 8 or not 1 <= target <= 1000:
        raise ValueError("batches must be 1–8 and target 1–1000")
    days = list(days)
    if not days or len(days) > 60 or len(set(days)) != len(days):
        raise ValueError("provide 1–60 unique UTC boundaries")
    for day in days:
        if datetime.strptime(day, "%Y-%m-%d").date().isoformat() != day:
            raise ValueError("boundary must be YYYY-MM-DD")
    base = RunConfig(source=source, cutoff=cutoff)
    settings = {"source": source, "cutoff": cutoff, "days": days, "target": target}
    directory = root / "data/processed/expansions" / name
    directory.mkdir(parents=True, exist_ok=True)
    # One invocation per expansion name; released automatically after process exit.
    with (directory / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        state_file = directory / "state.json"
        if state_file.exists():
            state = json.loads(state_file.read_text())
            if state["settings"] != settings:
                raise ValueError("expansion settings changed; use the same settings or a new name")
        else:
            initial = run_path(f"expansion:{name}:0", root)
            freeze(initial, base, root)
            state = {"settings": settings, "history": [
                {"index": 0, "config": asdict(base), "summary": checkpoint_summary(initial, base)}]}
            atomic_json(state_file, state)
        for _ in range(batches):
            last = state["history"][-1]
            previous = run_path(f"expansion:{name}:{last['index']}", root)
            cfg_previous = RunConfig(**last["config"])
            summary = checkpoint_summary(previous, cfg_previous)
            if summary != last["summary"]:
                raise ValueError("latest checkpoint no longer matches its receipt")
            export_checkpoint(previous, directory / "checkpoint.zip")
            if summary["accepted_bo3"] >= target:
                break
            index = last["index"] + 1
            day = days[(index - 1) % len(days)]
            before = int(datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())
            cfg = RunConfig(source=str(raw_path(previous).relative_to(root)), cutoff=cutoff,
                            collect_limit=min(MAX_NEW, target - summary["accepted_bo3"]), before=before)
            run = run_path(f"expansion:{name}:{index}", root)
            freeze(run, cfg, root)
            new = checkpoint_summary(run, cfg)
            if new["accepted_bo3"] < summary["accepted_bo3"]:
                raise ValueError("accepted BO3 count decreased; investigate before proceeding")
            state["history"].append({"index": index, "config": asdict(cfg), "summary": new})
            atomic_json(state_file, state)
            export_checkpoint(run, directory / "checkpoint.zip")
            print(json.dumps({"batch": index, "before_utc": day, **new,
                              "target": target, "new_accepted_bo3": new["accepted_bo3"] - summary["accepted_bo3"]}),
                  flush=True)
            if new["accepted_bo3"] in (summary["accepted_bo3"], target):
                break
        return {"latest_source": str(raw_path(run_path(f"expansion:{name}:{state['history'][-1]['index']}", root)).relative_to(root)),
                **state["history"][-1]["summary"], "target": target,
                "private_checkpoint": str((directory / "checkpoint.zip").relative_to(root))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--name", default="winter-break")
    parser.add_argument("--batches", type=int, default=1)
    parser.add_argument("--target", type=int, default=1000)
    parser.add_argument("--before-day", action="append")
    parser.add_argument("--source", default=DEFAULT_SOURCE)
    parser.add_argument("--cutoff", default=DEFAULT_CUTOFF)
    args = parser.parse_args()
    try:
        print(json.dumps(expand(args.name, args.batches, args.target,
                                args.before_day or DEFAULT_DAYS, args.source, args.cutoff), indent=2))
    except (CollectionError, ValueError, BlockingIOError) as exc:
        parser.exit(1, f"Expansion stopped: {exc}. Last validated checkpoint is preserved; do not retry throttling automatically.\n")


if __name__ == "__main__":
    main()
