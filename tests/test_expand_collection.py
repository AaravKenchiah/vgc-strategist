"""Expansion receipts, bounded requests, restart and private export."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from src.collect_replays import CollectionError, atomic_json, digest, load_checkpoint
from src.expand_collection import expand
from test_pipeline import write_fixture
from test_replay_parser import fixture


class ExpansionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.raw = write_fixture(self.root)
        self.original = self.raw.read_bytes()
        self.days = ("2026-12-20", "2026-12-21")

    def collect(self, client, formats, limit, max_pages, raw, manifest, before):
        self.assertEqual(formats, ("bo3",))
        self.assertLessEqual(limit, 25)
        self.assertEqual(max_pages, 5)
        rows, meta = load_checkpoint(raw, manifest)
        idx = len(rows)
        log = fixture().replace("Reg M-B", "Reg M-D (Bo3)").replace(
            "game-bestof3-example", f"game-bestof3-new-{idx}")
        rows[str(idx)] = [before - 1, log]
        meta[str(idx)] = {"sha256": digest(log)}
        atomic_json(manifest, meta)
        atomic_json(raw, rows)

    def test_resume_and_export(self):
        with patch("src.pipeline.collect", side_effect=self.collect) as call:
            first = expand("test", 1, 4, self.days, root=self.root)
            second = expand("test", 3, 4, self.days, root=self.root)
            third = expand("test", 1, 4, self.days, root=self.root)
        self.assertEqual(first["accepted_bo3"], 3)
        self.assertEqual(second["accepted_bo3"], 4)
        self.assertEqual(second, third)
        self.assertEqual(call.call_count, 2)
        self.assertEqual(self.raw.read_bytes(), self.original)
        with ZipFile(self.root / second["private_checkpoint"]) as archive:
            self.assertEqual(set(archive.namelist()), {"reg_md.json", "reg_md_manifest.json"})
            self.assertEqual(len(json.loads(archive.read("reg_md.json"))), 4)
        with self.assertRaisesRegex(ValueError, "settings changed"):
            expand("test", 1, 5, self.days, root=self.root)

    def test_throttle_preserves_checkpoint(self):
        with patch("src.pipeline.collect", side_effect=CollectionError("throttled")) as call:
            with self.assertRaisesRegex(CollectionError, "throttled"):
                expand("test", 3, 4, self.days, root=self.root)
            call.assert_called_once()
        directory = self.root / "data/processed/expansions/test"
        self.assertEqual(len(json.loads((directory / "state.json").read_text())["history"]), 1)
        self.assertTrue((directory / "checkpoint.zip").is_file())
        self.assertEqual(self.raw.read_bytes(), self.original)
        with patch("src.pipeline.collect", side_effect=self.collect):
            self.assertEqual(expand("test", 1, 4, self.days, root=self.root)["accepted_bo3"], 3)

    def test_empty_batch_stops(self):
        with patch("src.pipeline.collect") as call:
            result = expand("test", 8, 1000, self.days, root=self.root)
            self.assertEqual(result["accepted_bo3"], 2)
            call.assert_called_once()
