"""Local, replayable orchestration stages. No Airflow or AWS imports at module load."""
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from src.aws_lake import digest, inspect_snapshot
from src.collect_replays import ReplayClient, atomic_json, collect, load_checkpoint
from src.lake_features import label_split
from src.replay_parser import ROOT, parse_dataset

DEFAULT_SOURCE = "data/raw/reg_md.json"
DEFAULT_CUTOFF = "2026-12-19"
MAX_NEW = 25
MAX_PAGES = 5


@dataclass(frozen=True)
class RunConfig:
    source: str = DEFAULT_SOURCE
    cutoff: str = DEFAULT_CUTOFF
    collect_limit: int = 0
    before: int | None = None
    cloud_publish: bool = False
    turn_lake: bool = False

    def __post_init__(self):
        if not isinstance(self.source, str) or Path(self.source).is_absolute():
            raise ValueError("source must be a relative private checkpoint path")
        if not isinstance(self.cutoff, str):
            raise ValueError("cutoff must be YYYY-MM-DD")
        if datetime.strptime(self.cutoff, "%Y-%m-%d").date().isoformat() != self.cutoff:
            raise ValueError("cutoff must be YYYY-MM-DD")
        if type(self.collect_limit) is not int or not 0 <= self.collect_limit <= MAX_NEW:
            raise ValueError("collect_limit must be 0–25")
        if self.before is not None and (type(self.before) is not int or self.before <= 0):
            raise ValueError("before must be a positive epoch timestamp")
        if type(self.cloud_publish) is not bool:
            raise ValueError("cloud_publish must be boolean")
        if type(self.turn_lake) is not bool:
            raise ValueError("turn_lake must be boolean")

    @property
    def cutoff_utc(self):
        return datetime.strptime(self.cutoff, "%Y-%m-%d").replace(tzinfo=timezone.utc)


def source_path(config, root=ROOT):
    source = (root / config.source).resolve()
    data = (root / "data").resolve()
    # Source may be the initial checkpoint or the frozen output of a prior run.
    if source.suffix != ".json" or not (
        source.is_relative_to(data / "raw") or source.is_relative_to(data / "processed" / "pipeline-runs")
    ):
        raise ValueError("source must be a private replay checkpoint under data/raw or pipeline-runs")
    return source


def run_path(run_id, root=ROOT):
    return root / "data/processed/pipeline-runs" / hashlib.sha256(run_id.encode()).hexdigest()[:32]


def raw_path(run):
    return run / "raw/reg_md.json"


def manifest_path(raw):
    return raw.with_name(raw.stem + "_manifest.json")


def frozen_checkpoint(run, config):
    raw = raw_path(run)
    meta = manifest_path(raw)
    receipt = json.loads((run / "raw/receipt.json").read_text())
    request = {"turn_lake": False, **receipt["request"]}  # pre-extension receipts
    if request != asdict(config) or receipt["raw_sha"] != digest(raw) or receipt["manifest_sha"] != digest(meta):
        raise ValueError("frozen checkpoint changed or run configuration conflicts")
    data, manifest = load_checkpoint(raw, meta)
    if not data or set(data) != set(manifest):
        raise ValueError("missing or incomplete checkpoint")
    return data


def freeze(run, config, root=ROOT):
    """Copy both source files, optionally collect, and atomically publish the run-local checkpoint."""
    run.mkdir(parents=True, exist_ok=True)
    if (run / "raw").exists():
        return {"games": len(frozen_checkpoint(run, config)), "reused": True}
    source = source_path(config, root)
    meta = manifest_path(source)
    hashes = (digest(source), digest(meta))
    with tempfile.TemporaryDirectory(dir=run, prefix=".raw-stage-") as tmp:
        stage = Path(tmp) / "raw"
        stage.mkdir()
        target = stage / "reg_md.json"
        target_meta = manifest_path(target)
        shutil.copyfile(source, target)
        shutil.copyfile(meta, target_meta)
        if hashes != (digest(source), digest(meta)) or hashes != (digest(target), digest(target_meta)):
            raise ValueError("source changed while freezing; stop collection and retry")
        before, _ = load_checkpoint(target, target_meta)
        if not before:
            raise ValueError("empty source checkpoint")
        if config.collect_limit:
            collect(ReplayClient(delay=2.0), ("bo3",), config.collect_limit,
                    MAX_PAGES, target, target_meta, config.before)
        after, _ = load_checkpoint(target, target_meta)
        if not set(before).issubset(after) or any(after[k] != v for k, v in before.items()):
            raise ValueError("collector changed existing replay data")
        if not 0 <= len(after) - len(before) <= config.collect_limit:
            raise ValueError("collection budget exceeded")
        atomic_json(stage / "receipt.json", {"request": asdict(config), "raw_sha": digest(target),
                                           "manifest_sha": digest(target_meta)})
        stage.rename(run / "raw")
    return {"games": len(after), "new_games": len(after) - len(before), "reused": False}


def audit(run, config):
    raw = frozen_checkpoint(run, config)
    games, quality = parse_dataset(raw, "reg_md.json", "Pokemon Showdown")
    if not games or any(g.regulation != "M-D" for g in games):
        raise ValueError("expected accepted M-D games")
    if len(games) * 10 < len(raw) * 9:
        raise ValueError("acceptance below 90%; investigate quarantined records")
    split = label_split(games, config.cutoff_utc)
    if not {"train", "holdout"}.issubset(split.values()):
        raise ValueError("both chronological partitions must contain known-series games")
    report = {"games": len(raw), "accepted": len(games), "quality": dict(quality),
              "train_games": sum(s == "train" for s in split.values()),
              "holdout_games": sum(s == "holdout" for s in split.values())}
    atomic_json(run / "audit.json", report)
    return report


def execute_module(module, args, root=ROOT):
    # Fixed argv, no shell interpolation. Child logs contain summaries, not data.
    env = os.environ.copy()
    env.setdefault("SPARK_LOCAL_IP", "127.0.0.1")
    subprocess.run([sys.executable, "-m", module, *map(str, args)],
                   cwd=root, env=env, check=True)


def transform(run, config, root=ROOT):
    frozen_checkpoint(run, config)
    if not (run / "audit.json").is_file():
        raise ValueError("run audit first")
    lake = run / "lake"
    if not lake.exists():
        execute_module("src.spark_lake", ["--input", raw_path(run), "--cutoff", config.cutoff,
                                          "--output", lake], root)
    # Spark atomically commits output; a retry revalidates rather than overwrites it.
    return validate(run, config)


def validate(run, config):
    frozen_checkpoint(run, config)
    meta = json.loads((run / "lake/manifest.json").read_text())
    if meta["cutoff_utc"] != config.cutoff_utc.isoformat():
        raise ValueError("lake cutoff disagrees with run")
    snapshot = inspect_snapshot(run / "lake", raw_path(run))
    summary = snapshot.summary()
    atomic_json(run / "validated.json", summary)
    return summary


def cloud_stage(run, config, action, root=ROOT):
    if action not in ("publish", "verify"):
        raise ValueError("invalid cloud action")
    if not config.cloud_publish:
        raise ValueError("explicit per-run cloud approval required")
    profile = os.environ.get("VGC_AWS_PROFILE")
    if not profile:
        raise ValueError("set local VGC_AWS_PROFILE to a scoped non-root profile")
    if action == "verify" and not (run / "published.json").is_file():
        raise ValueError("publish must succeed before cloud verification")
    summary = validate(run, config)
    if action == "verify" and json.loads((run / "published.json").read_text()) != summary:
        raise ValueError("published snapshot differs from the validated snapshot")
    marker = run / ("published.json" if action == "publish" else "cloud-verified.json")
    if marker.exists():
        if json.loads(marker.read_text()) != summary:
            raise ValueError("cloud stage receipt conflicts with snapshot")
        return summary
    execute_module("src.aws_lake", [action, "--raw", raw_path(run), "--lake", run / "lake",
                                    "--profile", profile, "--region", "us-east-2", "--apply"], root)
    atomic_json(marker, summary)
    return summary
