"""Observed mechanics, causal-prefix features and typed Spark round trips."""
import copy
from datetime import datetime, timezone
import os
from pathlib import Path
import tempfile
import unittest

from src.lake_features import label_split
from src.replay_parser import parse_dataset
from src.replay_review import review
from src.turn_lake import build, check_tables, python_derived, source_rows
from test_replay_parser import fixture

CUTOFF = datetime(2026,12,19,tzinfo=timezone.utc)


def example():
    return fixture().replace("Reg M-B", "Reg M-D (Bo3)").replace(
        "|turn|1", "\n".join(["|turn|1", "|move|p1a: Nick|Example Move|p2a: Eta",
        "|-boost|p1a: Nick|atk|2", "|-unboost|p1a: Nick|spe|1",
        "|-boost|p2b: Theta|def|3", "|-weather|RainDance",
        "|-fieldstart|move: Grassy Terrain", "|-fieldstart|move: Trick Room",
        "|-sidestart|p1: Private name|move: Tailwind",
        "|-ability|p1a: Nick|Example Ability", "|-enditem|p2a: Eta|Example Berry",
        "|-mega|p1a: Nick|Alpha|Example Stone"
        ])).replace("|switch|p1a: Gamma|Gamma, L50|100/100",
                      "|switch|p1a: Gamma|Gamma, L50|100/100|[from] Baton Pass").replace(
        "|turn|2", "\n".join(["|turn|2", "|-copyboost|p1b: Beta|p2b: Theta|[from] move: Psych Up",
        "|-clearnegativeboost|p1a: Gamma|[from] move: Example",
        "|-fieldstart|move: Psychic Terrain", "|-fieldend|move: Trick Room",
        "|-sideend|p1: Private name|move: Tailwind", "|-weather|none"]))


def sample():
    log = example()
    return {"a": [int(datetime(2026,12,18,tzinfo=timezone.utc).timestamp()),log],
            "b": [int(datetime(2026,12,19,tzinfo=timezone.utc).timestamp()),
                  log.replace("game-bestof3-example","game-bestof3-other").replace("|win|Player One","|win|Player Two")]}


class RichStateTests(unittest.TestCase):
    def test_observed_mechanics_and_no_future_reveals(self):
        turns = review(example(), "p1")["turns"]
        first, second, third = turns
        self.assertEqual(first["start_context"]["weather"], None)
        self.assertFalse(first["start_context"]["mega_observed"]["p1"])
        self.assertEqual(first["start"]["p1a"]["boosts"]["atk"], 0)
        self.assertEqual(second["start"]["p1a"]["boosts"]["atk"], 2) # Baton Pass
        self.assertEqual(second["start"]["p1a"]["boosts"]["spe"], -1)
        self.assertEqual(second["start_context"]["weather"], "RainDance")
        self.assertEqual(second["start_context"]["field_effects"], ["Grassy Terrain", "Trick Room"])
        self.assertEqual(second["start_context"]["side_effects"]["p1"], ["Tailwind"])
        self.assertEqual(second["start_context"]["prior_move_counts"]["p1"], {"Example Move": 1})
        self.assertEqual(second["start_context"]["revealed_abilities"]["p1"], ["Example Ability"])
        self.assertEqual(second["start_context"]["revealed_items"]["p2"], ["Example Berry"])
        self.assertTrue(second["start_context"]["mega_observed"]["p1"])
        self.assertEqual(third["start_context"]["field_effects"], ["Psychic Terrain"])
        self.assertEqual(third["start_context"]["side_effects"]["p1"], [])
        self.assertIsNone(third["start_context"]["weather"])
        self.assertEqual(third["start"]["p1a"]["boosts"]["def"], 3) # copy then swap
        self.assertEqual(third["start"]["p1b"]["boosts"]["atk"], 0) # ordinary switch reset

    def test_labels_and_future_turns_do_not_change_prefix_features(self):
        raw = sample()
        games,_ = parse_dataset(raw,"synthetic.json")
        features,labels,_ = source_rows(raw,games)
        changed = copy.deepcopy(raw)
        changed["a"][1] = changed["a"][1].replace("|win|Player One", "|move|p1a: Delta|Future Move|p2a: Iota\n|win|Player Two")
        new_games,_ = parse_dataset(changed,"synthetic.json")
        new_features,new_labels,_ = source_rows(changed,new_games)
        self.assertEqual(features,new_features)
        self.assertNotEqual(labels,new_labels)
        self.assertTrue(all("outcome" not in r and "events" not in r for r in features))

    def test_feature_contract(self):
        raw = sample()
        games,_ = parse_dataset(raw,"synthetic.json")
        rows,labels,_ = source_rows(raw,games)
        splits = label_split(games,CUTOFF)
        features = [{**r,**python_derived(r),"split":splits[r["battle_id"]]} for r in rows]
        labels = [{**r,"split":splits[r["battle_id"]]} for r in labels]
        self.assertEqual(check_tables(features,labels),{"train":6,"holdout":6})
        with self.assertRaisesRegex(ValueError,"duplicate"):
            check_tables(features+features[:1],labels)
        features[0]["outcome"]="win"
        with self.assertRaisesRegex(ValueError,"columns"):
            check_tables(features,labels)


@unittest.skipUnless(os.getenv("VGC_TEST_SPARK")=="1","requires optional local Spark")
class TurnSparkTests(unittest.TestCase):
    def test_spark_roundtrip(self):
        from src.spark_lake import spark_session
        raw=sample()
        games,_=parse_dataset(raw,"synthetic.json")
        spark=spark_session()
        spark.sparkContext.setLogLevel("ERROR")
        try:
            with tempfile.TemporaryDirectory() as tmp:
                result=build(spark,raw,games,CUTOFF,Path(tmp)/"lake")
                self.assertEqual(result["turn_side_rows"],12)
                self.assertEqual(result["split_rows"],{"train":6,"holdout":6})
        finally:
            spark.stop()
