"""Review only public observed events; no labels of optimality or names."""
import copy
import json
import tempfile
from pathlib import Path
import unittest

from src.replay_parser import ParseError, parse_replay
from src.replay_review import Timeline, public_log, read_log, review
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


def long_example(turns=15):
    """Synthetic M-D BO3 replay extension to exercise events beyond Turn 10."""
    assert turns >= 4
    log = example().replace("Reg M-B", "Reg M-D (Bo3)")
    extension = []
    for n in range(4, turns + 1):
        extension.extend([
            f"|turn|{n}",
            "|move|p1a: Delta|MoveOne|p2a: Iota",
            f"|-damage|p2a: Iota|{99 - n % 50}/100",
        ])
    return log.replace("|win|Player One", "\n".join(extension + ["|win|Player One"]))


class ReviewTests(unittest.TestCase):
    def test_extended_replay_retains_every_turn_and_late_state(self):
        log = long_example()
        parsed = parse_replay("synthetic-long", [0, log], "test")
        self.assertEqual(parsed.result, "win")
        result = review(log, "p1")
        self.assertEqual(result["turn_count"], 15)
        self.assertEqual([t["turn"] for t in result["turns"]], list(range(1, 16)))
        turn11, turn15 = result["turns"][10], result["turns"][-1]
        self.assertAlmostEqual(turn11["start"]["p2a"]["hp_fraction"], .89)
        self.assertAlmostEqual(turn11["end"]["p2a"]["hp_fraction"], .88)
        self.assertEqual([event["kind"] for event in turn15["events"]], ["move", "damage"])
        self.assertAlmostEqual(turn15["end"]["p2a"]["hp_fraction"], .84)
        self.assertEqual(turn15["events"][0]["target_slot"], "p2a")
        self.assertEqual([t for t, _ in turn_features(result)], list(range(1, 16)))
        weights = [0.] * len(FEATURES)
        baseline = annotate(result, {"version": 1, "feature_names": list(FEATURES), "weights": weights})
        self.assertEqual(len(baseline["turns"]), 15)
        self.assertTrue(all(t["estimated_win_probability_at_start"] == .5 for t in baseline["turns"]))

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

    def test_playback_event_contract_records_observations_not_attribution(self):
        timeline = Timeline("p1")
        for line in [
            "|start",
            "|switch|p1a: Nick|Alpha, L50|80/100 par",
            "|switch|p1b: Nick|Beta, L50|100/100",
            "|switch|p2a: Nick|Gamma, L50|50/100",
            "|switch|p2b: Nick|Delta, L50|100/100",
            "|turn|1",
            "|move|p1a: Nick|Example Move|p2a: Nick",
            "|-damage|p2a: Nick|25/100|[from] RainDance",
            "|-heal|p2a: Nick|50/100",
            "|-sethp|p1a: Nick|65/100 par|p2a: Nick|65/100",
            "|move|p2a: Nick|Example Move|p1",
            "|-damage|p1a: Nick|0 fnt",
            "|faint|p1a: Nick",
            "|switch|p1a: Nick|Epsilon, L50|50/100 brn",
            "|-formechange|p1a: Nick|Epsilon-Mega, L50",
            "|swap|p1a: Nick|1",
            "|-clearboost|p1b: Nick",
            "|-activate|p1a: Nick|item: Example Item",
            "|-damage|p1a: Nick|unknown",
            "|win|Player One",
        ]:
            timeline.feed(line)
        turn = timeline.turns[0]
        events = turn["events"]
        self.assertEqual([e["kind"] for e in events], [
            "move", "damage", "heal", "sethp", "sethp", "move", "damage",
            "faint", "entry", "form_change", "position_swap", "boost_reset", "damage",
        ])
        self.assertEqual(events[0], {
            "kind": "move", "slot": "p1a", "species": "Alpha",
            "move": "Example Move", "target_slot": "p2a",
        })
        self.assertEqual(events[1], {
            "kind": "damage", "slot": "p2a", "species": "Gamma",
            "previous_hp_fraction": 0.5, "hp_fraction": 0.25,
        })
        self.assertEqual(events[2]["hp_fraction"], 0.5)
        self.assertEqual([(e["slot"], e["hp_fraction"]) for e in events[3:5]],
                         [("p1a", 0.65), ("p2a", 0.65)])
        self.assertIsNone(events[5]["target_slot"])  # side target isn't a known slot
        self.assertEqual(events[6]["hp_fraction"], 0.0)
        self.assertEqual(events[7], {"kind": "faint", "slot": "p1a", "side": "p1", "species": "Alpha"})
        self.assertEqual(events[8], {"kind": "entry", "slot": "p1a", "species": "Epsilon",
                                     "forced_drag": False, "hp_fraction": 0.5})
        self.assertEqual(events[9]["species"], "Epsilon-Mega")
        self.assertEqual(events[10]["other_slot"], "p1b")
        self.assertNotIn("slot", events[11])  # incomplete boost reset event
        self.assertIsNone(events[12]["hp_fraction"])
        self.assertEqual(timeline.unknown_events["-activate"], 1)
        self.assertEqual(turn["start"]["p1a"]["species"], "Alpha")
        self.assertEqual(turn["end"]["p1b"]["species"], "Epsilon-Mega")
        self.assertEqual(turn["end"]["p1b"]["status"], "brn")
        self.assertIsNone(turn["end"]["p1a"]["hp_fraction"])
        self.assertNotIn("Nick", json.dumps(turn))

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


class ObservedDamageCoachTests(unittest.TestCase):
    def points(self, events, side="p1"):
        timeline = Timeline(side)
        for line in ["|start",
                     "|switch|p1a: Hidden|Alpha, L50|100/100",
                     "|switch|p1b: Hidden|Beta, L50|100/100",
                     "|switch|p2a: Hidden|Gamma, L50|100/100",
                     "|turn|1", *events, "|win|Player One"]:
            timeline.feed(line)
        return timeline.turns[0]["review_points"]

    def test_largest_nonfatal_displayed_loss_once(self):
        points = self.points(["|-damage|p1a: Hidden|50/100",
                              "|-damage|p1b: Hidden|25/100|[from] item: Example",
                              "|-heal|p1b: Hidden|60/100"])
        hp = [p for p in points if p["category"] == "large_observed_hp_loss"]
        self.assertEqual(len(hp), 1)
        self.assertEqual(hp[0]["evidence"], {
            "slot": "p1b", "previous_hp_fraction": 1.0, "hp_fraction": 0.25,
            "displayed_hp_loss_pp": 75.0})
        self.assertIn("100.0%", hp[0]["explanation"])
        self.assertIn("25.0%", hp[0]["explanation"])
        self.assertIn("not establish", hp[0]["explanation"])
        self.assertNotIn("Hidden", json.dumps(hp))

    def test_threshold_and_perspective(self):
        self.assertEqual(len(self.points(["|-damage|p1a: Hidden|50/100"])), 1)
        self.assertEqual(self.points(["|-damage|p1a: Hidden|51/100"]), [])
        self.assertEqual(self.points(["|-damage|p1a: Hidden|25/100"], "p2"), [])
        self.assertEqual(len(self.points(["|-damage|p2a: Hidden|25/100"], "p2")), 1)

    def test_exclude_changed_denominator_unknown_hp_and_slot_identity(self):
        cases = [
            ["|-damage|p1a: Hidden|20/80"],
            ["|-damage|p1a: Hidden|unknown", "|-damage|p1a: Hidden|20/100"],
            ["|-damage|p1a: Hidden|0 fnt", "|faint|p1a: Hidden"],
            ["|-damage|p1a: Hidden|25/100", "|switch|p1a: Hidden|Delta, L50|100/100"],
            ["|switch|p1a: Hidden|Delta, L50|100/100", "|-damage|p1a: Hidden|25/100"],
            ["|-damage|p1a: Hidden|25/100", "|swap|p1a: Hidden|1"],
            ["|-damage|p1b: Hidden|25/100", "|swap|p1a: Hidden|1"],
            ["|-damage|p1a: Hidden|25/100", "|-formechange|p1a: Hidden|Alpha-Mega, L50"],
            ["|-damage|p1a: Hidden|25/100", "|-damage|p1a: Hidden|0 fnt", "|faint|p1a: Hidden"],
            ["|-sethp|p1a: Hidden|25/100"],
        ]
        for events in cases:
            with self.subTest(events=events):
                self.assertFalse(any(p["category"] == "large_observed_hp_loss" for p in self.points(events)))

    def test_critical_hit_copy_does_not_assign_randomness(self):
        points = self.points(["|-crit|p1a: Hidden"])
        self.assertIn("guaranteed", points[0]["explanation"])
        self.assertIn("not establish", points[0]["explanation"])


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
