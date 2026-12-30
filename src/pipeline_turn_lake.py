"""Opt-in, local-only pre-turn lake stage, independently verified on retries."""
import json

from src.aws_lake import digest
from src.collect_replays import atomic_json
from src.lake_features import label_split
from src.pipeline import execute_module, frozen_checkpoint, manifest_path, raw_path
from src.replay_parser import ROOT, parse_dataset
from src.spark_lake import canonical_rows
from src.turn_lake import (VERSION, FEATURE_COLUMNS, LABEL_COLUMNS,
                           DERIVED, check_tables, python_derived, source_rows)


def validate_turn_lake(run, config):
    """Read independent Parquet rows and compare every value to frozen-source expectations."""
    if not config.turn_lake:
        raise ValueError("explicit local turn lake opt-in required")
    raw = frozen_checkpoint(run, config)
    raw_file = raw_path(run)
    lake = run / "turn-lake"
    info = json.loads((lake / "manifest.json").read_text())
    expected_manifest = {
        "schema_version": VERSION,
        "raw_sha256": digest(raw_file),
        "manifest_sha256": digest(manifest_path(raw_file)),
        "cutoff_utc": config.cutoff_utc.isoformat(),
    }
    if any(info.get(k) != v for k, v in expected_manifest.items()):
        raise ValueError("turn lake manifest does not match the frozen source")
    # The manifest is independently checkable without optional Parquet dependencies.
    import pyarrow.dataset as ds

    games, parsed_quality = parse_dataset(raw, raw_file.name, "Showdown review")
    features, labels, quality = source_rows(raw, games)
    if not features or quality.get("review accepted", 0) * 10 < len(games) * 9:
        raise ValueError("turn review acceptance below 90% or empty")
    splits = label_split(games, config.cutoff_utc)
    expected_features = [{**r, **python_derived(r), "split": splits[r["battle_id"]]} for r in features]
    expected_labels = [{**r, "split": splits[r["battle_id"]]} for r in labels]
    counts = check_tables(expected_features, expected_labels)
    actual = {}
    for name, columns, expected in (("features", FEATURE_COLUMNS, expected_features),
                                     ("labels", LABEL_COLUMNS, expected_labels)):
        rows = ds.dataset(lake / name, format="parquet", partitioning="hive").to_table().to_pylist()
        if any(set(r) != set(columns) for r in rows) or canonical_rows(rows) != canonical_rows(expected):
            raise ValueError(f"turn lake content mismatch: {name}")
        actual[name] = rows
    if check_tables(actual["features"], actual["labels"]) != counts:
        raise ValueError("turn lake partition mismatch")
    summary = {**expected_manifest, "turn_side_rows": len(features), "label_rows": len(labels),
               "feature_columns": len(FEATURE_COLUMNS), "split_rows": counts,
               "derived_features": list(DERIVED), "review_quality": quality,
               "parser_quality": dict(parsed_quality)}
    if any(info.get(k) != v for k, v in summary.items()):
        raise ValueError("turn lake summary disagrees with independent verification")
    # Check source immutability again before persisting the receipt.
    frozen_checkpoint(run, config)
    atomic_json(run / "validated-turn-lake.json", summary)
    return summary


def transform_turn_lake(run, config, root=ROOT):
    if not config.turn_lake:
        raise ValueError("explicit local turn lake opt-in required")
    frozen_checkpoint(run, config)
    if not (run / "validated.json").is_file():
        raise ValueError("validate preview snapshot first")
    lake = run / "turn-lake"
    if not lake.exists():
        execute_module("src.turn_lake", ["--input", raw_path(run), "--cutoff", config.cutoff,
                                        "--output", lake], root)
    return validate_turn_lake(run, config)
