"""Optional local mechanics integration without changing probability predictions."""
import os
from pathlib import Path
import unittest
from unittest.mock import patch

from src.review_web import analyze
from test_review_web import model_fixture

LOG = (Path(__file__).resolve().parents[1] / "web/demo.log").read_text()


class MechanicsTests(unittest.TestCase):
    def test_missing_node_preserves_review(self):
        payload = {"format": "log", "content": LOG, "side": "p1"}
        with patch("src.review_mechanics.subprocess.run", side_effect=FileNotFoundError):
            result = analyze(payload, model_fixture(), mechanics=True)
        self.assertFalse(result["mechanics"]["available"])
        self.assertTrue(result["probability_model"]["available"])
        self.assertNotIn("mechanics", result["turns"][0])

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_demo_mechanics_preserve_probabilities_and_future_moves(self):
        payload = {"format": "log", "content": LOG, "side": "p1"}
        baseline = analyze(payload, model_fixture())
        result = analyze(payload, model_fixture(), mechanics=True)
        self.assertTrue(result.pop("mechanics")["available"])
        first = result["turns"][0]["mechanics"]
        self.assertEqual(first["boards"][0]["species"], "Incineroar")
        choices = {m["species"]: m["options"] for m in first["choices"]}
        self.assertEqual([m["name"] for m in choices["Incineroar"]], ["Fake Out"])
        wood = choices["Rillaboom"][0]
        self.assertEqual(wood["name"], "Wood Hammer")
        self.assertEqual(next(t for t in wood["targets"] if t["species"] == "Milotic")["type_multiplier"], 2)
        for turn in result["turns"]:
            turn.pop("mechanics")
        self.assertEqual(result, baseline)
