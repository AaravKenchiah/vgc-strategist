"""Prospective audit unit tests; all replay records are synthetic."""
from dataclasses import replace
from datetime import datetime, timezone
from unittest.mock import patch
import unittest

from src.compare_models import Sample
from src.fresh_holdout import (
    START, END, canonical, evaluate, fingerprint, fresh_games, hash_bytes,
    paired_rows, phase_metrics, probability, seal, seen_index, validate_checkpoint, validate_seal,
)
from test_replay_parser import fixture


def record(group="new", game=1, day=START, bo3=True, variant="move-a"):
    log = (fixture().replace("Reg M-B", "Reg M-D (Bo3)" if bo3 else "Reg M-D")
           .replace("game-bestof3-example", "game-bestof3-"+group)
           .replace("Game 1", f"Game {game}")
           .replace("|turn|2", "|move|p1a: Gamma|"+variant+"|p2a: Iota\n|turn|2"))
    if not bo3:
        log = "\n".join(line for line in log.splitlines() if not line.startswith("|uhtml|bestof"))
    return [int(datetime(day.year,day.month,day.day,tzinfo=timezone.utc).timestamp()),log]


class ProspectiveTests(unittest.TestCase):
    def test_historical_aliases_and_series_siblings_excluded(self):
        historical={"old":record("old",variant="old-game",day=START.replace(day=25))}
        raw={"alias":record("different",variant="old-game"),
             "alias-sibling":record("different",2,variant="alias-sibling"),
             "same-series":record("old",2,variant="other-game"),
             "new":record("new",variant="future-game"),
             "bo1":record(bo3=False,variant="future-bo1")}
        games, reasons=fresh_games(raw,seen_index(historical))
        self.assertEqual([g.battle_id for g in games["bo3"]],["new"])
        self.assertEqual([g.battle_id for g in games["bo1"]],["bo1"])
        self.assertEqual(reasons,{"historical_overlap":2,"excluded_series_sibling":1})

    def test_cutoff_boundary_and_duplicate_quarantine(self):
        raw={"before":record("cross",day=START.replace(day=26)),
             "after":record("cross",2,variant="after"),
             "end":record("end",day=END,variant="end"),
             "dup1":record("duplicate",variant="dup1"),
             "dup2":record("duplicate",variant="dup2"),
             "sibling":record("duplicate",2,variant="sibling"),
             "good":record("good",variant="good")}
        games,reasons=fresh_games(raw,seen_index({}))
        self.assertEqual([g.battle_id for g in games["bo3"]],["good"])
        self.assertEqual(reasons,{"outside_frozen_window":2,"duplicate_or_ambiguous":2,
                                  "excluded_series_sibling":2})

    def test_rejected_marker_excludes_valid_sibling(self):
        malformed=record("bad",variant="reject")
        malformed[1]=malformed[1].replace("Game 1","Game 4")
        games,reasons=fresh_games({"invalid":malformed,"sibling":record("bad",2)},
                                  seen_index({}))
        self.assertEqual(games["bo3"],[])
        self.assertEqual(reasons,{"parser_or_domain_rejected":1,"excluded_series_sibling":1})

    def test_normalized_fingerprint_ignores_chat_and_series_html(self):
        a=record("a")[1]
        b=record("b")[1].replace("|turn|1","|c|Somebody|hi\r\n|t:|123\r\n|turn|1")
        self.assertEqual(fingerprint(a),fingerprint(b))
        self.assertNotEqual(fingerprint(a),fingerprint(record("b",variant="different")[1]))

    def test_manifest_timestamp_and_digest_required(self):
        raw={"a":record()}
        manifest={"a":{"uploadtime":raw["a"][0],"sha256":hash_bytes(raw["a"][1].encode())}}
        validate_checkpoint(raw,manifest)
        manifest["a"]["uploadtime"]+=1
        with self.assertRaisesRegex(ValueError,"timestamp"):
            validate_checkpoint(raw,manifest)

    def test_no_fresh_data_and_open_window_fail_closed(self):
        raw={"a":record()}
        with self.assertRaisesRegex(ValueError,"No unseen accepted games"):
            evaluate(raw,{"historical_seen":seen_index(raw)})
        with self.assertRaisesRegex(ValueError,"still open"):
            evaluate(raw,{"historical_seen":seen_index({})},today=START)

    def test_future_window_freeze_refused(self):
        now=datetime(START.year,START.month,START.day,tzinfo=timezone.utc)
        with self.assertRaisesRegex(ValueError,"before"):
            seal({},[],now=now)

    def test_paired_prefix_does_not_leak_future_outcome(self):
        raw={"a":record()}
        games,_=fresh_games(raw,seen_index({}))
        _,before,_=paired_rows(raw,games["bo3"],"bo3","holdout")
        raw["a"][1]=raw["a"][1].replace("|win|Player One","|win|Player Two")
        games,_=fresh_games(raw,seen_index({}))
        _,after,_=paired_rows(raw,games["bo3"],"bo3","holdout")
        self.assertEqual(before,[replace(r,outcome=1-r.outcome) for r in after])
        self.assertEqual({r.series for r in before},{"game-bestof3-new"})

    def test_calibration_empty_phase_and_group_counts(self):
        rows=[Sample("s","g",1,(1,),(-1,),1),Sample("s","g",2,(1,),(-1,),1),
              Sample("other","g2",1,(1,),(-1,),0)]
        report=phase_metrics(rows,[.8,.6,.2])
        self.assertEqual(report["opening_turns_1_3"]["counts"],{"games":2,"groups":2,"turns":3})
        self.assertAlmostEqual(report["all_turns"]["brier"],.07)
        self.assertEqual(len(report["opening_turns_1_3"]["reliability"]),5)
        self.assertEqual(report["late_turns_7_plus"]["status"],"no observed turns")

    def test_frozen_probability_complement(self):
        model={"mean":[0],"scale":[1],"coefficients":[1]}
        a=Sample("s","g",1,(1,),(-1,),1)
        self.assertAlmostEqual(probability(model,a),.7310585786)
        self.assertAlmostEqual(probability(model,a)+probability(model,replace(a,own=a.other,other=a.own)),1)

    def test_tampered_seal_fails(self):
        payload={"protocol":"bogus"}
        with self.assertRaisesRegex(ValueError,"sealed"):
            validate_seal({"payload":payload,"sha256":"not-a-digest"})


if __name__=="__main__":
    unittest.main()
