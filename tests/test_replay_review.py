"""Review only public observed events; no labels of optimality or names."""
import copy
import json
import tempfile
from pathlib import Path
import unittest

from src.replay_parser import ParseError
from src.replay_review import public_log, read_log, review
from src.review_model import FEATURES, annotate, fit, metrics, probability, turn_features
from test_replay_parser import fixture


def example():
    return fixture().replace("|turn|1", "\n".join([
        "|turn|1", "|c|Player One|PRIVATE CHAT", "|move|p1a: Nick|Example Move|p2a: Hidden nickname",
        "|-miss|p1a: Nick|p2a: Hidden nickname",
        "|move|p2a: Secret|Example Move|p1a: Nick",
        "|-crit|p1a: Nick", "|-damage|p1a: Nick|0 fnt", "|faint|p1a: Nick",
    ])).replace("|detailschange|p1a: Nick|Alpha-Mega, L50", "")\
      .replace("|switch|p1b: Nick|Alpha-Mega, L50|100/100", "|switch|p1b: Nick|Alpha, L50|30/100 par")


class ReviewTests(unittest.TestCase):
    def test_timeline_and_privacy(self):
        result = review(example(), "p1")
        self.assertEqual(result["result"], "win")
        self.assertEqual(result["turn_count"], 3)
        self.assertEqual(result["turns"][0]["start"]["p1a"]["hp_fraction"], 1)
        self.assertEqual(result["turns"][1]["start"]["p1a"]["species"], "Gamma")
        self.assertEqual(result["turns"][2]["start"]["p1b"]["status"], "par")
        categories = result["review_point_counts"]
        self.assertEqual(categories["unfavorable_faint_exchange"], 1)
        self.assertEqual(categories["missed_move"], 1)
        self.assertEqual(categories["critical_hit_received"], 1)
        serialized = json.dumps(result)
        for phrase in ("PRIVATE CHAT", "Player One", "Hidden nickname", "Secret", "Nick"):
            self.assertNotIn(phrase, serialized)
        self.assertEqual(review(example(), "p2")["result"], "loss")

    def test_downloaded_html_escaped_hp(self):
        log = example().replace("100/100", r"100\/100").replace("30/100 par", r"30\/100 par")
        a, b = review(example(), "p1"), review(log, "p1")
        self.assertEqual(a, b)

    def test_public_split(self):
        log = example().replace("|-damage|p1a: Nick|0 fnt",
                                "|split|p1\n|-damage|p1a: Nick|17/123\n|-damage|p1a: Nick|0 fnt")
        report = review(log, "p1")
        damage = [e for e in report["turns"][0]["events"] if e["kind"] == "damage"]
        self.assertEqual(len(damage), 1)
        self.assertEqual(damage[0]["hp_fraction"], 0)
        with self.assertRaises(ParseError):
            public_log("|split|p1\n|-damage|p1a: Nick|17/123")

    def test_reject_unfinished_and_unsupported(self):
        with self.assertRaisesRegex(ParseError, "completed"):
            review(example().replace("|win|Player One", ""), "p1")
        with self.assertRaisesRegex(ParseError, "identity"):
            review(example().replace("|turn|2", "|replace|p1a: Nick|Gamma\n|turn|2"), "p1")
        with self.assertRaises(ValueError):
            review(example(), "p3")

    def test_json_and_raw_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "example.json"
            p.write_text(json.dumps({"log": example()}))
            self.assertEqual(read_log(p), example())
            p.write_text(json.dumps({"example": [0, example()]}))
            self.assertEqual(read_log(p, "example"), example())
            p = p.with_suffix(".log")
            p.write_text(example())
            self.assertEqual(read_log(p), example())


class ModelTests(unittest.TestCase):
    def test_pre_turn_features_are_symmetric_and_future_independent(self):
        a = review(example(), "p1")
        b = review(example(), "p2")
        x, y = list(turn_features(a)), list(turn_features(b))
        for (t, first), (u, second) in zip(x, y, strict=True):
            self.assertEqual(t, u)
            self.assertEqual(first, tuple(-v for v in second))
        self.assertEqual(x[0][1][0], 0)
        self.assertEqual(x[1][1][0], -0.25)
        changed = copy.deepcopy(a)
        changed["result"] = "loss"
        changed["turns"][-1]["events"].append({"kind": "faint", "side": "p2"})
        self.assertEqual(list(turn_features(changed)), x)

    def test_fixed_model_and_annotation(self):
        rows = [("s1", "g1", (1,0,0,0,0), 1), ("s2", "g2", (-1,0,0,0,0), 0)]
        weights = fit(rows, (0,))
        self.assertGreater(weights[0], 0)
        self.assertLess(metrics(rows, weights)["brier"], 0.25)
        self.assertAlmostEqual(probability(weights, rows[0][2]) + probability(weights, rows[1][2]), 1)
        report = annotate(review(example(), "p1"),
                          {"version": 1, "feature_names": list(FEATURES), "weights": weights})
        self.assertEqual(report["turns"][0]["estimated_win_probability_at_start"], 0.5)
        self.assertLess(report["turns"][1]["estimated_win_probability_at_start"], 0.5)
        with self.assertRaisesRegex(ValueError, "invalid review model"):
            annotate(report, {"version": 1, "weights": [float("nan")]})
