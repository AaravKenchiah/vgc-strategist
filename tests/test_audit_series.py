from dataclasses import replace
from datetime import datetime, timezone
import unittest

from src.audit_series import composition, disclosed_signature, series_audit
from test_replay_parser import parse


def when(day):
    return datetime(2026, 12, day, tzinfo=timezone.utc)


def replay(id, day, series, game=1):
    return replace(parse(), battle_id=id, uploaded_at=when(day), regulation="M-D",
                   format="[Gen 9 Champions] VGC 2026 Reg M-D (Bo3)",
                   series_id=series, series_game_no=game)


class SeriesAuditTests(unittest.TestCase):
    def test_order_independent_and_missing_ots(self):
        members = parse().sides["p1"]
        self.assertEqual(composition(members), composition(list(reversed(members))))
        self.assertEqual(disclosed_signature(members), disclosed_signature(list(reversed(members))))
        members[0].set_data = None
        self.assertIsNone(disclosed_signature(members))

    def test_time_split_excludes_crossing_series_and_unknown(self):
        games = [replay("a1", 8, "a"), replay("a2", 8, "a", 2),
                 replay("b1", 22, "b"), replay("c1", 18, "c"), replay("c2", 19, "c", 2),
                 replay("d1", 22, None, None)]
        games.append(replace(replay("bo1", 22, None), format="[Gen 9 Champions] VGC 2026 Reg M-D"))
        result = series_audit(games, when(19))
        self.assertEqual(result["bo3_games"], 6)
        self.assertEqual(result["series_known"], 3)
        self.assertEqual(result["games_without_series_excluded"], 1)
        self.assertEqual(result["candidate_time_split"], {
            "train": {"games": 2, "series": 1},
            "holdout": {"games": 1, "series": 1},
            "crossing_excluded": {"games": 2, "series": 1},
        })
        self.assertEqual(result["train_holdout_composition_overlap"], 2)
        self.assertEqual(result["train_holdout_disclosed_signature_overlap"], 2)
        self.assertEqual(result["disclosed_signatures_in_multiple_series"], 2)

    def test_series_without_opening_game(self):
        result = series_audit([replay("a2", 8, "a", 2)], when(19))
        self.assertEqual(result["series_without_observed_game_1"], 1)
        self.assertEqual(result["observed_games_per_series"], {1: 1})

    def test_naive_cutoff_rejected(self):
        with self.assertRaises(ValueError):
            series_audit([], datetime(2026, 12, 19))


if __name__ == "__main__":
    unittest.main()
