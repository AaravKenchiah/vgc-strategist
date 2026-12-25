"""Test preview-only legal selections and separation of training and holdout."""
import unittest
from src.recommend_baseline import SelectionBaseline, evaluate, paired_rows
from src.lake_features import reference_tables
from src.replay_parser import parse_dataset
from test_pipeline import write_fixture
from pathlib import Path
import tempfile
from datetime import datetime, timezone


class RecommendationTests(unittest.TestCase):
    def setUp(self):
        self.own = tuple("ABCDEF")
        self.opp = tuple("GHIJKL")
        self.train = ("train", "one", self.own, self.opp, ("A", "B"), ("C", "D"))
        self.holdout = ("holdout", "two", self.own, self.opp, ("A", "B"), ("C", "D"))

    def test_rankings_are_legal_and_holdout_does_not_fit(self):
        model = SelectionBaseline().fit([self.train, self.holdout])
        altered = self.holdout[:4] + (("E", "F"), ("A", "B"))
        changed = SelectionBaseline().fit([self.train, altered])
        for method in ("species", "pair", "context"):
            leads, full = model.rank(self.own, self.opp, method)
            self.assertEqual((leads, full), changed.rank(self.own, self.opp, method))
            self.assertEqual(len(set(leads)), 15)
            self.assertEqual(len(set(full)), 90)
            self.assertTrue(all(len(set(a+b)) == 4 and set(a+b) <= set(self.own) for a,b in full))

    def test_incomplete_reserves_excluded_from_joint_only(self):
        result = evaluate([self.train, self.holdout, self.holdout[:1] + ("three",) + self.holdout[2:5] + (None,)])
        self.assertEqual(result["holdout_complete_sides"], 1)
        for method in result["methods"].values():
            self.assertEqual(method["lead_top1"]["sides"], 2)
            self.assertEqual(method["joint_top1"]["sides"], 1)
            self.assertEqual(method["lead_top1"]["series"], 2)

    def test_real_schema_and_series_leakage_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = write_fixture(Path(tmp))
            import json
            games, _ = parse_dataset(json.loads(path.read_text()), "reg_md.json", "Pokemon Showdown")
            features, labels = reference_tables(games, datetime(2026, 12, 19, tzinfo=timezone.utc))
            # Synthetic parser fixture may have a partial selection; count the joined preview rows.
            rows = paired_rows(features, labels)
            self.assertEqual(len(rows), 4)
            for label in labels:
                label["outcome"] = "loss" if label["outcome"] == "win" else "win"
            self.assertEqual(paired_rows(features, labels), rows)
            features[-1]["series_id"] = features[0]["series_id"]
            with self.assertRaisesRegex(ValueError, "series leakage"):
                paired_rows(features, labels)
