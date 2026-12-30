"""Local launcher: synthetic-only model fixtures and offline preflight."""
import json
from pathlib import Path
import os
import tempfile
import unittest
from unittest.mock import patch

from src import launch_review
from src.compare_models import FEATURE_NAMES
from src.review_inference import MODEL_NAME, MODEL_VERSION
from src.turn_lake import VERSION


def model(domain):
    n = len(FEATURE_NAMES)
    return {"version": MODEL_VERSION, "model": MODEL_NAME, "turn_schema": VERSION,
            "feature_names": list(FEATURE_NAMES), "mean": [0] * n,
            "scale": [1] * n, "coefficients": [0] * n,
            "lake_sha256": "0" * 64, "artifact_sha256": "0" * 64, "domain": domain}


class LauncherTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.paths = [self.root / item[0] for item in launch_review.MODEL_PATHS]
        for path in self.paths:
            path.parent.mkdir(parents=True, exist_ok=True)

    def test_fallback_missing_partial_invalid_and_domain_mismatch(self):
        self.assertEqual(launch_review.model_arguments(self.root)[0], [])
        self.paths[0].write_text(json.dumps(model("bo3")))
        self.assertEqual(launch_review.model_arguments(self.root)[0], [])
        self.paths[1].write_text("synthetic-invalid")
        self.assertEqual(launch_review.model_arguments(self.root)[0], [])
        self.paths[1].write_text(json.dumps(model("bo3")))
        self.assertEqual(launch_review.model_arguments(self.root)[0], [])

    def test_valid_pair_and_explicit_mechanics_only(self):
        for path, domain in zip(self.paths, ("bo3", "bo1")):
            path.write_text(json.dumps(model(domain)))
        flags, _ = launch_review.model_arguments(self.root)
        self.assertEqual(flags, ["--model", str(self.paths[0]), "--bo1-model", str(self.paths[1])])
        with patch.object(launch_review, "validate_model") as validate:
            self.assertEqual(launch_review.model_arguments(self.root, True)[0], [])
            validate.assert_not_called()

    def test_check_and_require_models_never_start_server(self):
        with patch.dict(os.environ, {"VGC_STAGING_PASSWORD": ""}), \
             patch.object(launch_review, "ROOT", self.root), \
             patch.object(launch_review, "check_mechanics", return_value=True), \
             patch.object(launch_review.os, "execv") as execute:
            self.assertEqual(launch_review.main(["--check"]), 0)
            self.assertEqual(launch_review.main(["--require-models"]), 1)
            execute.assert_not_called()

    def test_loopback_settings_take_precedence(self):
        with patch.dict(os.environ, {"VGC_STAGING_PASSWORD": "", "VGC_HOST": "0.0.0.0"}), \
             patch.object(launch_review, "check_mechanics", return_value=True), \
             patch.object(launch_review.os, "execv") as execute:
            launch_review.main(["--mechanics-only", "--port", "8765"])
            argv = execute.call_args.args[1]
            for pair in (("--host","127.0.0.1"), ("--port","8765"),
                         ("--trusted-host","127.0.0.1:8765"),
                         ("--trusted-origin","http://127.0.0.1:8765")):
                self.assertIn(pair, list(zip(argv, argv[1:])))
            self.assertNotIn("--model", argv)

    def test_unavailable_mechanics_refuses_to_launch(self):
        with patch.dict(os.environ, {"VGC_STAGING_PASSWORD": ""}), \
             patch.object(launch_review, "check_mechanics", return_value=False), \
             patch.object(launch_review.os, "execv") as execute:
            with self.assertRaises(SystemExit) as failure:
                launch_review.main([])
            self.assertEqual(failure.exception.code, 2)
            execute.assert_not_called()

    @unittest.skipUnless(os.environ.get("VGC_TEST_MECHANICS") == "1",
                         "requires installed pinned Node mechanics")
    def test_actual_bundled_mechanics_preflight(self):
        self.assertTrue(launch_review.check_mechanics(launch_review.ROOT))
