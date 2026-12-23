import json
from pathlib import Path
import tempfile
import unittest

from src.replay_parser import ParseError, audit, parse_dataset, parse_replay, read_dataset


def sheet(names):
    return "]".join("|".join((s, "", "ExampleItem", "ExampleAbility",
                              "MoveOne,MoveTwo,MoveThree,MoveFour", "Jolly",
                              "", "M", "", "", "50", "")) for s in names)


def fixture():
    first = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"]
    second = ["Eta", "Theta", "Iota", "Kappa", "Lambda", "Mu"]
    return "\n".join([
        "|gametype|doubles", "|tier|[Gen 9 Champions] VGC 2026 Reg M-B",
        '|uhtml|bestof|<strong>Game 1</strong> of <a href="/game-bestof3-example">a best-of-3</a>',
        "|player|p1|Player One", "|player|p2|Player Two", "|clearpoke",
        *[f"|poke|p1|{s}, L50" for s in first],
        *[f"|poke|p2|{s}, L50" for s in second],
        "|showteam|p1|" + sheet(list(reversed(first))),
        "|showteam|p1|" + sheet(list(reversed(first))),
        "|showteam|p2|" + sheet(second),
        "|start", "|switch|p1a: Nick|Alpha, L50|100/100",
        "|switch|p1b: Beta|Beta, L50|100/100",
        "|switch|p2a: Eta|Eta, L50|100/100",
        "|switch|p2b: Theta|Theta, L50|100/100", "|turn|1",
        "|detailschange|p1a: Nick|Alpha-Mega, L50",
        "|switch|p1a: Gamma|Gamma, L50|100/100",
        "|drag|p2a: Iota|Iota, L50|100/100",
        "|turn|2", "|swap|p1a: Gamma|1|[from] move: Ally Switch",
        "|switch|p1b: Nick|Alpha-Mega, L50|100/100",
        "|turn|3", "|switch|p1a: Delta|Delta, L50|100/100",
        "|win|Player One",
    ])


def parse(log=None):
    return parse_replay("synthetic-1", [1700000000, fixture() if log is None else log], "synthetic.json")


class ReplayParserTests(unittest.TestCase):
    def test_preview_order_independent_sheet_and_series(self):
        r = parse()
        self.assertEqual((r.regulation, r.series_id, r.series_game_no), ("M-B", "game-bestof3-example", 1))
        self.assertEqual(r.uploaded_at.utcoffset().total_seconds(), 0)
        self.assertEqual((r.result, r.winner_side), ("win", "p1"))
        self.assertEqual(r.sides["p1"][0].species, "Alpha")
        self.assertEqual(r.sides["p1"][0].set_data.moves, ("MoveOne", "MoveTwo", "MoveThree", "MoveFour"))
        self.assertEqual(r.sides["p1"][0].set_data.held_item, "ExampleItem")

    def test_form_reentry_and_drag_not_new_species(self):
        r = parse()
        a, b, c, d, e, f = r.sides["p1"]
        self.assertEqual((a.selection.role, a.selection.lead_position, a.selection.first_seen_turn), ("lead", 1, 0))
        self.assertEqual((c.selection.role, c.selection.first_seen_turn), ("reserve", 1))
        self.assertEqual((d.selection.role, d.selection.first_seen_turn), ("reserve", 3))
        self.assertIsNone(e.selection)
        self.assertEqual(r.sides["p2"][2].selection.first_seen_turn, 1)
        counts = audit([r])["counts"]
        self.assertEqual((counts["sides_complete"], counts["sides_partial"]), (1, 1))
        self.assertEqual((counts["not_selected"], counts["unknown_selection"]), (2, 3))
        self.assertEqual(counts["observed_selections"], 7)

    def test_form_change_after_swap_matches_correct_member(self):
        log = fixture().replace("|switch|p1b: Nick|Alpha-Mega, L50|100/100",
                                "|detailschange|p1b: Gamma|Gamma-Alt, L50\n"
                                "|switch|p1b: Nick|Alpha-Mega, L50|100/100\n"
                                "|switch|p1a: Gamma|Gamma-Alt, L50|100/100")
        r = parse(log)
        self.assertEqual(r.sides["p1"][2].forms, {"gammaalt"})
        self.assertEqual(sum(m.selection is not None for m in r.sides["p1"]), 4)

    def test_missing_sheet_and_unknown_outcome(self):
        log = "\n".join(l for l in fixture().splitlines() if not l.startswith(("|showteam|p2|", "|win|")))
        r = parse(log)
        self.assertEqual((r.result, r.winner_side), ("unknown", None))
        self.assertTrue(all(m.set_data is None for m in r.sides["p2"]))
        self.assertEqual(parse(fixture().replace("|win|Player One", "|tie")).result, "tie")

    def test_post_start_sheet_not_used(self):
        log = "\n".join(l for l in fixture().splitlines() if not l.startswith("|showteam|p2|"))
        log = log.replace("|turn|1", "|turn|1\n|showteam|p2|" + sheet(["Eta","Theta","Iota","Kappa","Lambda","Mu"]))
        self.assertTrue(all(m.set_data is None for m in parse(log).sides["p2"]))

    def test_ambiguous_form_and_unknown_species_rejected(self):
        with self.assertRaisesRegex(ParseError, "unmatched species"):
            parse(fixture().replace("|detailschange|p1a: Nick|Alpha-Mega, L50\n", ""))

    def test_incomplete_preview_and_fifth_selection_rejected(self):
        with self.assertRaisesRegex(ParseError, "preview"):
            parse(fixture().replace("|poke|p1|Zeta, L50\n", ""))
        with self.assertRaisesRegex(ParseError, "cardinality"):
            parse(fixture().replace("|win|Player One", "|switch|p1a: Epsilon|Epsilon, L50|100/100\n|win|Player One"))

    def test_conflicting_sheets_rejected(self):
        log = fixture().replace("|start", "|showteam|p1|" + sheet(["Alpha","Beta","Gamma","Delta","Epsilon","Zeta"]) + "\n|start")
        with self.assertRaisesRegex(ParseError, "conflicting team sheets"):
            parse(log)

    def test_outcome_names_not_in_record(self):
        r = parse()
        self.assertNotIn("Player One", repr(r))
        self.assertEqual(parse(fixture().replace("|win|Player One", "|win|Unknown")).result, "unknown")

    def test_duplicates_and_rejection_summary(self):
        log = fixture()
        data = {"one": [1, log], "two": [2, log], "three": [3, log.replace("Player One","Alias")], "bad": [0,None]}
        rows, quality = parse_dataset(data, "example.json")
        self.assertEqual(len(rows), 1)
        self.assertEqual(quality, {"accepted": 1, "duplicate exact replay": 1,
                                   "rejected: duplicate known series game": 1,
                                   "rejected: malformed replay record": 1})

    def test_duplicate_json_keys(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "test.json"
            p.write_text('{"id":[1,"x"],"id":[2,"y"]}')
            with self.assertRaisesRegex(ParseError, "duplicate JSON battle ID"):
                read_dataset(p)

    def test_md_bo3_format_and_source(self):
        log = fixture().replace("Reg M-B", "Reg M-D (Bo3)")
        results, quality = parse_dataset({"example": [1, log]}, "md.json", "Pokemon Showdown")
        self.assertEqual(quality, {"accepted": 1})
        self.assertEqual(results[0].regulation, "M-D")
        self.assertEqual(results[0].source_dataset, "Pokemon Showdown")
        self.assertTrue(results[0].format.endswith("(Bo3)"))

    def test_format_guard(self):
        with self.assertRaisesRegex(ParseError, "unsupported regulation"):
            parse(fixture().replace("[Gen 9 Champions] VGC 2026 Reg M-B", "unrelated doubles"))

if __name__ == "__main__":
    unittest.main()
