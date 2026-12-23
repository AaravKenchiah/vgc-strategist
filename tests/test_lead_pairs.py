import unittest

from src.lead_pairs import analyze, opening_pairs


def battle(winner="Alpha", swapped=False):
    first, second = ("B", "A") if swapped else ("A", "B")
    return "\n".join([
        "|tier|Example doubles",
        "|player|p1|Alpha", "|player|p2|Beta",
        "|poke|p1|A, L50", "|poke|p1|B, L50",
        "|poke|p2|C, L50", "|poke|p2|D, L50",
        "|start",
        f"|switch|p1a: Nickname|{first}, L50|100/100",
        f"|switch|p1b: Other|{second}, L50|100/100",
        "|switch|p2a: C|C, L50|100/100",
        "|switch|p2b: D|D, L50|100/100",
        "|turn|1",
        "|switch|p1a: Later|E, L50|100/100",
        f"|win|{winner}",
    ])


class LeadPairTests(unittest.TestCase):
    def test_species_not_nickname_or_later_switch(self):
        fmt, leads, winner = opening_pairs(battle())
        self.assertEqual(fmt, "Example doubles")
        self.assertEqual(leads, {"p1": ("A", "B"), "p2": ("C", "D")})
        self.assertEqual(winner, "p1")

    def test_order_invariance_and_win_rates(self):
        rows, quality = analyze({"a": [1, battle()], "b": [2, battle("Beta", True)]})
        self.assertEqual(quality, {"included": 2})
        self.assertEqual(len(rows), 2)
        for row in rows:
            self.assertEqual((row["appearances"], row["wins"], row["win_pct"]), (2, 1, 50.0))

    def test_incomplete_opening(self):
        log = battle().replace("|switch|p2b: D|D, L50|100/100\n", "")
        with self.assertRaisesRegex(ValueError, "incomplete opening"):
            opening_pairs(log)

    def test_repeated_slot(self):
        with self.assertRaisesRegex(ValueError, "repeated opening slot"):
            opening_pairs(battle().replace("|switch|p2b:", "|switch|p2a:"))

    def test_preview_mismatch(self):
        with self.assertRaisesRegex(ValueError, "does not match preview"):
            opening_pairs(battle().replace("|poke|p1|A,", "|poke|p1|Z,"))

    def test_tie_and_unknown_winner(self):
        with self.assertRaisesRegex(ValueError, "no unique winner"):
            opening_pairs(battle().replace("|win|Alpha", "|tie"))
        with self.assertRaisesRegex(ValueError, "unresolved winner"):
            opening_pairs(battle("Unknown"))

    def test_duplicates_and_invalid_records(self):
        rows, quality = analyze({
            "a": [1, battle()], "b": [2, battle()], "bad": [3, None],
        })
        self.assertEqual(quality, {"included": 1, "duplicate exact log": 1, "malformed record": 1})
        self.assertEqual(sum(row["appearances"] for row in rows), 2)
        self.assertEqual(sum(row["wins"] for row in rows), 1)


if __name__ == "__main__":
    unittest.main()
