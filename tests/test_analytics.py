from dataclasses import replace
from decimal import Decimal
import os
import unittest
from uuid import uuid4

from src.analytics import assert_parity, postgres, reference
from src.load_replays import load_dataset
from src.replay_parser import parse_replay
from test_replay_parser import fixture


def sample():
    prefix = "analytics-" + uuid4().hex
    games = []
    for i, result in enumerate(("win", "tie")):
        log = fixture().replace("game-bestof3-example", "game-bestof3-" + prefix + str(i))
        r = parse_replay(prefix + str(i), [i + 1, log], "synthetic.json")
        games.append(replace(r, regulation=prefix, result=result,
                             winner_side="p1" if result == "win" else None))
    return games


class AnalyticsTests(unittest.TestCase):
    def test_denominators_and_directional_matchups(self):
        reports = reference(sample())
        species = {r["species"]: r for r in reports["species_usage"]}
        self.assertEqual(species["Alpha"]["total_sides"], 4)
        self.assertEqual(species["Alpha"]["preview_appearances"], 2)
        self.assertEqual(species["Alpha"]["preview_usage_rate"], 0.5)
        self.assertEqual(species["Alpha"]["resolved_appearances"], 1)
        self.assertEqual(species["Alpha"]["preview_win_rate"], 1)
        self.assertEqual(species["Alpha"]["bring_rate"], 1)
        self.assertEqual(species["Epsilon"]["bring_rate"], 0)
        self.assertIsNone(species["Eta"]["bring_rate"])  # missing reserves not non-selection
        self.assertEqual(species["Eta"]["lead_rate"], 1)
        self.assertEqual(sum(r["appearances"] for r in reports["team_compositions"]), 4)
        self.assertEqual(sum(r["appearances"] for r in reports["lead_pair_performance"]), 4)
        matches = {(r["own_species"], r["opponent_species"]): r for r in reports["species_matchups"]}
        self.assertEqual(sum(r["appearances"] for r in matches.values()), 144)
        self.assertEqual(matches["Alpha", "Eta"]["win_rate"], 1)
        self.assertEqual(matches["Eta", "Alpha"]["win_rate"], 0)

    def test_format_isolation(self):
        games = sample()
        games[1] = replace(games[1], format="Other format")
        reports = reference(games)
        self.assertEqual(len({r["format"] for r in reports["species_usage"]}), 2)
        self.assertTrue(all(r["total_sides"] == 2 for r in reports["species_usage"]))

    def test_parity_detects_wrong_value_at_same_grain(self):
        expected = reference(sample())
        actual = {name: [dict(row) for row in rows] for name, rows in expected.items()}
        actual["species_usage"][0]["preview_usage_rate"] = Decimal("0.5")
        assert_parity(expected, actual)
        actual["species_usage"][0]["preview_appearances"] += 1
        with self.assertRaisesRegex(ValueError, "preview_appearances"):
            assert_parity(expected, actual)


@unittest.skipUnless(os.getenv("VGC_TEST_POSTGRES") == "1", "requires initialized PostgreSQL")
class AnalyticsIntegrationTests(unittest.TestCase):
    def test_sql_and_reference_parity(self):
        import psycopg
        replays = sample()
        with psycopg.connect(host=os.getenv("PGHOST", "127.0.0.1"),
                             port=int(os.getenv("PGPORT", "5433")),
                             dbname=os.getenv("PGDATABASE", "vgc"), user=os.getenv("PGUSER", "vgc"),
                             password=os.environ["PGPASSWORD"], autocommit=True) as conn:
            try:
                self.assertEqual(load_dataset(conn, replays), {"inserted": 2})
                assert_parity(reference(replays), postgres(conn, replays[0].regulation))
            finally:
                conn.execute("DELETE FROM vgc.battles WHERE battle_id = ANY(%s)",
                             ([r.battle_id for r in replays],))
