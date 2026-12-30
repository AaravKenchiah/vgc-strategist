"""Orchestration contracts without network, Airflow or paid AWS queries."""
from datetime import datetime, timezone
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from src.collect_replays import digest
from src.pipeline import RunConfig, audit, cloud_stage, freeze, frozen_checkpoint, manifest_path, raw_path, run_path, source_path
from src.pipeline_turn_lake import transform_turn_lake, validate_turn_lake
from test_replay_parser import fixture


def write_fixture(root, filename="reg_md.json"):
    path = root / "data/raw" / filename
    path.parent.mkdir(parents=True, exist_ok=True)
    rows = {}
    for i, day in enumerate((18, 19)):
        log = fixture().replace("Reg M-B", "Reg M-D (Bo3)").replace("game-bestof3-example", f"game-bestof3-example-{i}")
        rows[str(i)] = [int(datetime(2026, 12, day, tzinfo=timezone.utc).timestamp()), log]
    path.write_text(json.dumps(rows))
    manifest_path(path).write_text(json.dumps({k: {"sha256": digest(v[1])} for k, v in rows.items()}))
    return path


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.src = write_fixture(self.root)
        self.cfg = RunConfig()
        self.run = run_path("manual__test", self.root)

    def test_path_and_request_guards(self):
        for cfg in ({"collect_limit": 26}, {"collect_limit": True}, {"cloud_publish": "true"},
                    {"turn_lake": "true"}, {"cutoff": "2026-2-1"}, {"source": "/tmp/elsewhere.json"}, {"before": 0}):
            with self.subTest(cfg=cfg), self.assertRaises(ValueError):
                RunConfig(**cfg)
        with self.assertRaises(ValueError):
            source_path(RunConfig(source="data/raw/../../README.json"), self.root)
        self.assertNotEqual(run_path("first", self.root), run_path("second", self.root))

    def test_freeze_audit_retry(self):
        before = self.src.read_bytes()
        with patch("src.pipeline.collect") as collector:
            self.assertEqual(freeze(self.run, self.cfg, self.root)["games"], 2)
            self.assertTrue(freeze(self.run, self.cfg, self.root)["reused"])
            collector.assert_not_called()
        self.assertEqual(self.src.read_bytes(), before)
        self.assertEqual(audit(self.run, self.cfg)["train_games"], 1)
        self.assertEqual(audit(self.run, self.cfg)["holdout_games"], 1)
        with self.assertRaisesRegex(ValueError, "conflicts"):
            freeze(self.run, RunConfig(cutoff="2026-12-20"), self.root)
        raw_path(self.run).write_text("{}")
        with self.assertRaisesRegex(ValueError, "changed"):
            frozen_checkpoint(self.run, self.cfg)

    def test_failed_collection_never_commits(self):
        cfg = RunConfig(collect_limit=2)
        original = self.src.read_bytes()
        with patch("src.pipeline.collect", side_effect=RuntimeError("transient")):
            with self.assertRaises(RuntimeError):
                freeze(self.run, cfg, self.root)
        self.assertFalse((self.run / "raw").exists())
        self.assertEqual(self.src.read_bytes(), original)
        with patch("src.pipeline.collect") as collector:
            freeze(self.run, cfg, self.root)
            freeze(self.run, cfg, self.root)
            collector.assert_called_once()
            self.assertEqual(collector.call_args.args[1:4], (("bo3",), 2, 5))

    def test_audit_fails_without_both_partitions(self):
        cfg = RunConfig(cutoff="2026-12-25")
        freeze(self.run, cfg, self.root)
        with self.assertRaisesRegex(ValueError, "both chronological"):
            audit(self.run, cfg)
        self.assertFalse((self.run / "audit.json").exists())

    def test_turn_lake_opt_in_and_retry(self):
        with patch("src.pipeline_turn_lake.execute_module") as call:
            with self.assertRaisesRegex(ValueError, "opt-in"):
                transform_turn_lake(self.run, self.cfg, self.root)
            call.assert_not_called()
            cfg = RunConfig(turn_lake=True)
            freeze(self.run, cfg, self.root)
            with self.assertRaisesRegex(ValueError, "preview snapshot"):
                transform_turn_lake(self.run, cfg, self.root)
            (self.run / "validated.json").write_text("{}")
            with patch("src.pipeline_turn_lake.validate_turn_lake", return_value={"turn_side_rows": 4}) as verify:
                self.assertEqual(transform_turn_lake(self.run, cfg, self.root), {"turn_side_rows": 4})
                self.assertEqual(call.call_args.args[0], "src.turn_lake")
                (self.run / "turn-lake").mkdir()
                transform_turn_lake(self.run, cfg, self.root)
                call.assert_called_once()
                self.assertEqual(verify.call_count, 2)

    def test_turn_lake_rejects_unrelated_manifest(self):
        cfg = RunConfig(turn_lake=True)
        freeze(self.run, cfg, self.root)
        lake = self.run / "turn-lake"
        lake.mkdir()
        (lake / "manifest.json").write_text('{"schema_version": 1, "raw_sha256": "unrelated"}')
        with patch.dict("sys.modules", {"pyarrow": None, "pyarrow.dataset": None}):
            with self.assertRaisesRegex(ValueError, "frozen source"):
                validate_turn_lake(self.run, cfg)
        self.assertFalse((self.run / "validated-turn-lake.json").exists())

    def test_cloud_opt_in_and_receipts(self):
        with patch("src.pipeline.execute_module") as call:
            with self.assertRaisesRegex(ValueError, "approval"):
                cloud_stage(self.run, self.cfg, "publish", self.root)
            call.assert_not_called()
            cfg = RunConfig(cloud_publish=True)
            with patch.dict("os.environ", {}, clear=True):
                with self.assertRaisesRegex(ValueError, "VGC_AWS_PROFILE"):
                    cloud_stage(self.run, cfg, "publish", self.root)
            self.run.mkdir(parents=True, exist_ok=True)
            with patch.dict("os.environ", {"VGC_AWS_PROFILE": "vgc"}), patch("src.pipeline.validate", return_value={"snapshot": "abc"}):
                with self.assertRaisesRegex(ValueError, "publish must"):
                    cloud_stage(self.run, cfg, "verify", self.root)
                cloud_stage(self.run, cfg, "publish", self.root)
                cloud_stage(self.run, cfg, "publish", self.root)
                cloud_stage(self.run, cfg, "verify", self.root)
                cloud_stage(self.run, cfg, "verify", self.root)
                self.assertEqual(call.call_count, 2)
                self.assertEqual([x.args[1][0] for x in call.call_args_list], ["publish", "verify"])


if __name__ == "__main__":
    unittest.main()
