from dataclasses import replace
import os
import unittest
from uuid import uuid4

from src.load_replays import load_game, rows_for_replay
from src.replay_parser import parse_replay
from src.verify_load import expected_rows, verify, reconcile, VerificationError
from test_replay_parser import fixture


class LoaderRowsTests(unittest.TestCase):
    def test_expected_statuses_distinguish_unknown_from_not_selected(self):
        replay = parse_replay("example", [1, fixture()], "synthetic.json")
        rows = expected_rows([replay])
        self.assertEqual([row[4] for row in rows["member_selection_status"]].count("unknown"), 3)
        self.assertEqual([row[4] for row in rows["member_selection_status"]].count("not_selected"), 2)
        self.assertEqual(rows["side_outcomes"], [("example", "p1", "win"), ("example", "p2", "loss")])

    def test_table_grains_and_no_nickname_or_unknown_selection(self):
        replay = parse_replay("example", [1, fixture()], "synthetic.json")
        game, children = rows_for_replay(replay)
        self.assertEqual(len(game), 11)
        self.assertEqual({k: len(v) for k, v in children.items()}, {
            "battle_sides": 2, "preview_members": 12, "pokemon_sets": 12,
            "set_moves": 48, "observed_selections": 7,
        })
        self.assertNotIn("Player One", repr((game, children)))
        self.assertNotIn("Alpha-Mega", repr((game, children)))


@unittest.skipUnless(os.getenv("VGC_TEST_POSTGRES") == "1", "requires initialized PostgreSQL")
class LoaderIntegrationTests(unittest.TestCase):
    def setUp(self):
        import psycopg
        self.psycopg = psycopg
        self.conn = psycopg.connect(
            host=os.getenv("PGHOST", "127.0.0.1"),
            port=os.getenv("PGPORT", "5433"),
            dbname=os.getenv("PGDATABASE", "vgc"),
            user=os.getenv("PGUSER", "vgc"),
            password=os.environ["PGPASSWORD"], autocommit=True,
        )
        self.identifier = "test-" + uuid4().hex
        self.log = fixture().replace("game-bestof3-example", "game-bestof3-" + self.identifier)
        self.replay = parse_replay(self.identifier, [1, self.log], "synthetic.json")

    def tearDown(self):
        with self.conn.cursor() as cursor:
            cursor.execute("DELETE FROM vgc.battles WHERE battle_id = ANY(%s)",
                           ([self.identifier, self.identifier + "-other"],))
        self.conn.close()

    def counts(self):
        tables = ("battles", "battle_sides", "preview_members", "pokemon_sets", "set_moves", "observed_selections")
        with self.conn.cursor() as cursor:
            return [cursor.execute(f"SELECT count(*) FROM vgc.{table} WHERE battle_id = %s",
                                   (self.identifier,)).fetchone()[0] for table in tables]

    def test_atomic_load_and_idempotence(self):
        self.assertEqual(load_game(self.conn, self.replay), "inserted")
        self.assertEqual(self.counts(), [1, 2, 12, 12, 48, 7])
        self.assertEqual(load_game(self.conn, self.replay), "duplicate")
        self.assertEqual(load_game(self.conn, replace(self.replay, battle_id=self.identifier + "-other")), "duplicate")
        self.assertEqual(self.counts(), [1, 2, 12, 12, 48, 7])
        with self.conn.cursor() as cursor:
            cursor.execute("SELECT side, selection_complete FROM vgc.side_selection_coverage WHERE battle_id = %s ORDER BY side",
                           (self.identifier,))
            self.assertEqual(cursor.fetchall(), [("p1", True), ("p2", False)])

    def test_reconcile_current_format_and_catch_same_count_corruption(self):
        replay = parse_replay(self.identifier, [1, self.log.replace("Reg M-B", "Reg M-D (Bo3)")], "synthetic.json")
        result = verify(self.conn, [replay])
        self.assertEqual(result["first_load"], {"inserted": 1})
        self.assertEqual(result["repeat_load"], {"duplicate": 1})
        self.assertEqual(result["verified_rows"]["member_selection_status"], 12)
        with self.conn.cursor() as cursor:
            cursor.execute("UPDATE vgc.preview_members SET species = %s WHERE battle_id = %s AND side = %s AND preview_slot = 1",
                           ("Different", self.identifier, "p1"))
        with self.assertRaisesRegex(VerificationError, "preview_members"):
            reconcile(self.conn, [replay])

    def test_conflict_never_overwrites(self):
        self.assertEqual(load_game(self.conn, self.replay), "inserted")
        modified = parse_replay(self.identifier, [1, self.log.replace("|win|Player One", "|win|Player Two")], "synthetic.json")
        self.assertEqual(load_game(self.conn, modified), "conflict")
        self.assertEqual(load_game(self.conn, replace(modified, battle_id=self.identifier + "-other")), "conflict")
        with self.conn.cursor() as cursor:
            self.assertEqual(cursor.execute("SELECT winner_side FROM vgc.battles WHERE battle_id = %s",
                                            (self.identifier,)).fetchone()[0], "p1")

    def test_child_error_rolls_back_entire_game(self):
        self.replay.sides["p1"][0].set_data.level = 101
        with self.assertRaises(self.psycopg.errors.CheckViolation):
            load_game(self.conn, self.replay)
        self.assertEqual(self.counts(), [0, 0, 0, 0, 0, 0])
        self.replay.sides["p1"][0].set_data.level = 50
        self.assertEqual(load_game(self.conn, self.replay), "inserted")
        self.assertEqual(self.counts(), [1, 2, 12, 12, 48, 7])


if __name__ == "__main__":
    unittest.main()
