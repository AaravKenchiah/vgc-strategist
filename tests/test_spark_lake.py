from dataclasses import replace
from datetime import datetime, timezone
import os
from pathlib import Path
import tempfile
import unittest

from src.lake_features import (FEATURE_COLUMNS, LABEL_COLUMNS, check_tables,
                               label_split, reference_tables)
from src.replay_parser import parse_replay
from test_replay_parser import fixture

CUTOFF = datetime(2026, 12, 19, tzinfo=timezone.utc)


def sample():
    template = parse_replay("example", [1, fixture()], "synthetic.json")
    fmt = "[Gen 9 Champions] VGC 2026 Reg M-D (Bo3)"
    specs = (("a", "s1", 18, fmt), ("b", "s2", 19, fmt),
             ("c", "s3", 18, fmt), ("d", "s3", 19, fmt),
             ("e", None, 19, fmt), ("f", None, 18, fmt.replace(" (Bo3)", "")))
    return [replace(template, battle_id=b, series_id=s, regulation="M-D", format=f,
                    uploaded_at=datetime(2026, 12, day, tzinfo=timezone.utc),
                    result="tie" if b == "b" else "win",
                    winner_side=None if b == "b" else "p1")
            for b, s, day, f in specs]


class LakeFeatureTests(unittest.TestCase):
    def test_grouped_temporal_split(self):
        self.assertEqual(label_split(sample(), CUTOFF), {
            "a": "train", "b": "holdout", "c": "excluded", "d": "excluded",
            "e": "excluded", "f": "excluded",
        })

    def test_preview_allowlist_and_unknown_labels(self):
        features, labels = reference_tables(sample(), CUTOFF)
        self.assertEqual(check_tables(features, labels), {"train": 2, "holdout": 2, "excluded": 8})
        self.assertTrue(all(set(row) == set(FEATURE_COLUMNS) for row in features))
        self.assertTrue(all(set(row) == set(LABEL_COLUMNS) for row in labels))
        self.assertNotIn("outcome", features[0])
        self.assertNotIn("selection_complete", features[0])
        incomplete = [r for r in labels if not r["selection_complete"]]
        self.assertTrue(incomplete)
        self.assertTrue(all(len(r["observed_reserves"]) < 2 for r in incomplete))

    def test_reject_duplicate_keys_and_crossing_series(self):
        features, labels = reference_tables(sample(), CUTOFF)
        with self.assertRaisesRegex(ValueError, "duplicate"):
            check_tables(features + features[:1], labels)
        for table in (features, labels):
            for row in table:
                if row["battle_id"] in ("c", "d"):
                    row["split"] = "train" if row["battle_id"] == "c" else "holdout"
        with self.assertRaisesRegex(ValueError, "series leakage"):
            check_tables(features, labels)


@unittest.skipUnless(os.getenv("VGC_TEST_SPARK") == "1", "requires optional local Spark")
class SparkIntegrationTests(unittest.TestCase):
    def test_parquet_roundtrip_and_report_parity(self):
        from src.spark_lake import spark_build, spark_session
        spark = spark_session()
        spark.sparkContext.setLogLevel("ERROR")
        try:
            with tempfile.TemporaryDirectory() as tmp:
                report = spark_build(spark, sample(), CUTOFF, Path(tmp) / "lake", benchmark=True)
                self.assertEqual(report["split_sides"], {"train": 2, "holdout": 2, "excluded": 8})
                self.assertTrue(all(n > 0 for n in report["reports"]["descriptive"].values()))
                self.assertTrue(all(n > 0 for n in report["reports"]["train_only"].values()))
                self.assertEqual(report["benchmark"]["repetitions"], 3)
                self.assertGreaterEqual(report["benchmark"]["python_median_seconds"], 0)
                self.assertGreaterEqual(report["benchmark"]["spark_median_seconds"], 0)
        finally:
            spark.stop()
