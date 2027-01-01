"""Optional local mechanics integration without changing probability predictions."""
import os
from pathlib import Path
import unittest
from unittest.mock import patch

from src.review_web import analyze, handler
from src.review_mechanics import validate_team, TeamImportError
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import threading
import json
from test_review_web import model_fixture

LOG = (Path(__file__).resolve().parents[1] / "web/demo.log").read_text()


class MechanicsTests(unittest.TestCase):
    def packed_opening(self, prefix, own, opposing):
        packed = []
        for side, moves in (("p1", own), ("p2", opposing)):
            names = [line.split("|")[3].split(",")[0] for line in prefix.splitlines()
                     if line.startswith("|poke|" + side + "|")]
            entries = ["|".join([name, "", "", "", move, "", "", "", "", "", "50", ""])
                       for name, move in zip(names, moves + ["Protect"] * 4, strict=True)]
            packed.append("|showteam|" + side + "|" + "]".join(entries))
        return prefix.replace("|start\n", "\n".join(packed) + "\n|start\n") + "|turn|1\n"

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_third_aura_sphere_after_two_protects(self):
        self.check_third_after_protects("Aura Sphere", {"min": 0, "max": 123}, {"min": 94, "max": 170})

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_third_dragon_pulse_after_two_protects(self):
        self.check_third_after_protects("Dragon Pulse", {"min": 109, "max": 165}, {"min": 116, "max": 170})

    def check_third_after_protects(self, move, direct, protected):
        prefix = LOG.split("|turn|1\n")[0].replace("Incineroar", "Lucario").replace("Arcanine", "Tyranitar")
        prefix = self.packed_opening(prefix, [move.lower().replace(" ", ""), "Protect"], ["Flamethrower", "Protect"])
        prefix = prefix.replace("|turn|1", "|-unboost|p1a: Lucario|spa|2\n|-boost|p2a: Tyranitar|spd|2\n|turn|1")

        def opening(suffix):
            payload = {"format": "log", "content": prefix + suffix, "side": "p1"}
            return analyze(payload, None, mechanics=True)["turns"][0]["mechanics"]["joint_scenarios"]

        joint = opening("|win|Example One\n")
        self.assertTrue(joint["available"], joint.get("reason"))
        self.assertEqual(joint, opening("|move|p2b: Milotic|Protect|p2b: Milotic\n|turn|2\n|win|Example Two\n"))
        from collections import Counter
        from src.audit_replay_decisions import audit_one
        counts = Counter()
        audit_one(prefix + "|win|Example One\n", counts)
        label = move.lower().replace(" ", "_")
        self.assertEqual(counts["tracked_joint_included_turns:" + label], 1)
        self.assertEqual(counts["tracked_retarget_turns:" + label], 1)
        self.assertEqual(counts["prefix_checks_joint_available"], 1)
        self.assertNotIn("Lucario", str(counts))
        self.assertEqual(len(joint["choices"]), 2)
        for choice in joint["choices"]:
            attack, ally = choice["your_actions"]
            self.assertEqual((attack["move"], ally["move"]), (move, "Protect"))
            self.assertEqual(len(choice["responses"]), 2)
            for response in choice["responses"]:
                self.assertEqual(response["feasible_move_orders"], [["p1b", "p2b", "p1a", "p2a"]])
                self.assertEqual(response["opponent_actions"][1]["move"], "Protect")
                hp = next(a["hp"] for a in response["remaining_hp"] if a["id"] == attack["target_slot"])
                self.assertEqual(hp, direct if attack["target_slot"] == "p2a"
                                 else protected)

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_aura_sphere_after_distinct_seed_bomb(self):
        self.check_after_seed("Aura Sphere", [52, 60, 64, 304, 312, 316, 324, 328, 336, 340, 348, 352, 360, 364])

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_dragon_pulse_after_distinct_seed_bomb(self):
        self.check_after_seed("Dragon Pulse", [10, 11, 12, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66])

    def check_after_seed(self, move, expected):
        prefix = LOG.split("|turn|1\n")[0].replace("Incineroar", "Lucario").replace("Rillaboom", "Leafeon")
        # Clip the later Flamethrower branches to keep all target pairs within budget.
        prefix = prefix.replace("Arcanine", "Tyranitar").replace("Milotic", "Incineroar").replace("100/100", "1/100", 2)
        prefix = self.packed_opening(prefix, [move.lower().replace(" ", ""), "seedbomb"], ["Flamethrower", "Flamethrower"]).removesuffix("|turn|1\n")
        prefix += "|-unboost|p1a: Lucario|spa|2\n|-boost|p2a: Tyranitar|spd|2\n"

        def opening(extra="", suffix="|win|Example One\n"):
            payload = {"format": "log", "content": prefix + extra + "|turn|1\n" + suffix, "side": "p1"}
            return analyze(payload, None, mechanics=True)["turns"][0]["mechanics"]["joint_scenarios"]

        joint = opening()
        self.assertTrue(joint["available"], joint.get("reason"))
        self.assertEqual(joint, opening(suffix="|move|p1b: Leafeon|Seed Bomb|p2a: Tyranitar\n|turn|2\n|win|Example Two\n"))
        pair = next(c for c in joint["choices"] if [(a["move"], a["target_slot"]) for a in c["your_actions"]]
                    == [(move, "p2a"), ("Seed Bomb", "p2b")])
        self.assertTrue(pair["responses"])
        for response in pair["responses"]:
            self.assertEqual(response["feasible_move_orders"], [["p1b", "p1a", "p2a", "p2b"]])
            hit = next(a for a in response["resolved_attacks"] if a["slot"] == "p1a")
            self.assertEqual(hit["damage_outcomes"], expected)
        for event in ("|-item|p1b: Leafeon|Life Orb", "|-ability|p2b: Incineroar|Sap Sipper",
                      "|-fieldstart|move: Gravity"):
            self.assertFalse(opening(extra=event + "\n")["available"], event)
        from src.replay_parser import ParseError
        with self.assertRaisesRegex(ParseError, "ambiguous opening"):
            opening(extra="|switch|p2b: New|Incineroar, L50|100/100\n")

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_aura_sphere_after_protect(self):
        expected = {
            "p2a": [16, 18, 19, 93, 94, 96, 97, 99, 100, 102, 103, 105, 106, 108, 109],
            "p2b": [22, 24, 25, 27, 64, 66, 67, 69, 70, 72, 73, 75, 76],
        }
        self.check_after_protect("Aura Sphere", "Milotic", expected)

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_dragon_pulse_after_protect(self):
        self.check_after_protect("Dragon Pulse", "Clefable", {
            "p2a": [11, 12, 13, 14, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78],
            "p2b": [0],
        })

    def check_after_protect(self, move, partner, expected):
        prefix = LOG.split("|turn|1\n")[0].replace("Incineroar", "Lucario")
        prefix = prefix.replace("Milotic", partner)
        prefix = self.packed_opening(prefix, [move.lower().replace(" ", ""), "Seed Bomb"], ["Protect", "Ice Beam"])
        prefix = prefix.replace("|turn|1", "|-unboost|p1a: Lucario|spa|2\n|-boost|p2a: Arcanine|spd|2\n|turn|1")

        def opening(suffix):
            payload = {"format": "log", "content": prefix + suffix, "side": "p1"}
            return analyze(payload, None, mechanics=True)["turns"][0]["mechanics"]["joint_scenarios"]

        joint = opening("|win|Example One\n")
        self.assertTrue(joint["available"], joint.get("reason"))
        self.assertEqual(joint, opening("|move|p2a: Arcanine|Protect|p2a: Arcanine\n|turn|2\n|win|Example Two\n"))
        self.assertEqual({c["your_actions"][0]["target_slot"] for c in joint["choices"]}, set(expected))
        for choice in joint["choices"]:
            self.assertEqual(choice["your_actions"][0]["move"], move)
            for response in choice["responses"]:
                self.assertEqual(response["opponent_actions"][0]["move"], "Protect")
                hit = next(a for a in response["resolved_attacks"] if a["slot"] == "p1a")
                self.assertEqual(hit["damage_outcomes"], expected[choice["your_actions"][0]["target_slot"]])
                for order in response["feasible_move_orders"]:
                    self.assertEqual(order[:2], ["p2a", "p1a"])

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_seed_bomb_opening_from_packed_preview(self):
        from collections import Counter
        from src.audit_replay_decisions import audit_one
        prefix = LOG.split("|turn|1\n")[0].replace("Incineroar", "Venusaur")
        prefix = self.packed_opening(prefix, ["seedbomb", "Protect"], ["Flamethrower", "Protect"])
        log = prefix + "|win|Example One\n"

        def opening(content):
            result = analyze({"format": "log", "content": content, "side": "p1"}, None, mechanics=True)
            return result["turns"][0]["mechanics"]["joint_scenarios"]

        joint = opening(log)
        self.assertTrue(joint["available"], joint.get("reason"))
        # Synthetic acceptance cases keyed by Seed Bomb and Flamethrower targets.
        # Remaining HP of the Seed Bomb target includes possible earlier KO
        # of Venusaur and both outcomes of Milotic's Protect.
        expected = {
            ("p2a", "p1a"): (124, 165),
            ("p2a", "p1b"): (124, 142),
            ("p2b", "p1a"): (0, 170),
            ("p2b", "p1b"): (0, 170),
        }
        self.assertEqual(joint["mode"], "replay-neutral-joint-v1")
        self.assertIn("Hypothetical neutral builds", joint["assumptions"][0])
        actual = {}
        pairs = {}
        response_targets = {}
        for choice in joint["choices"]:
            attack = choice["your_actions"][0]
            self.assertEqual(attack["move"], "Seed Bomb")
            target = attack["target_slot"]
            for response in choice["responses"]:
                fire, guard = response["opponent_actions"]
                self.assertEqual((fire["move"], guard["move"]), ("Flamethrower", "Protect"))
                hp = next(row["hp"] for row in response["remaining_hp"] if row["id"] == target)
                key = (target, fire["target_slot"])
                self.assertNotIn(key, actual)
                actual[key] = (hp["min"], hp["max"])
                reply = response["opponent_choice_id"]
                self.assertEqual(response_targets.setdefault(reply, fire["target_slot"]), fire["target_slot"])
                pairs.setdefault(reply, set()).add(choice["choice_id"])
        self.assertEqual(actual, expected)
        self.assertCountEqual(response_targets.values(), ["p1a", "p1b"])
        comparisons = joint["same_response_comparisons"]
        self.assertCountEqual([c["opponent_choice_id"] for c in comparisons], list(pairs))
        for c in comparisons:
            self.assertEqual({c["first_choice_id"], c["second_choice_id"]}, pairs[c["opponent_choice_id"]])
            for metric in ("hp_exchange", "ko_exchange"):
                self.assertEqual(c[metric]["relation"], "overlap_or_touch")

        suffix = "|move|p1a: Venusaur|Seed Bomb|p2b: Milotic\n|turn|2\n|win|Example Two\n"
        self.assertEqual(joint, opening(prefix + suffix))
        counts = Counter()
        audit_one(log, counts)
        self.assertEqual(counts["tracked_joint_included_turns:seed_bomb"], 1)
        self.assertEqual(counts["prefix_checks_joint_available"], 1)
        revealed = prefix.replace("|turn|1", "|-ability|p2b: Milotic|Sap Sipper\n|turn|1")
        refused = opening(revealed + "|win|Example One\n")
        self.assertFalse(refused["available"])
        self.assertEqual(refused["choices"], [])
        self.assertEqual(refused, opening(revealed + suffix))
        blocked = Counter()
        audit_one(revealed + "|win|Example One\n", blocked)
        self.assertEqual(blocked["tracked_withheld_turns:seed_bomb"], 1)
        self.assertGreater(blocked["withheld_action_reason:seed_bomb_opening_unverified"], 0)
        self.assertEqual(blocked["tracked_joint_included_turns:seed_bomb"], 0)
        self.assertEqual(counts["prefix_checks_mismatch"], 0)

    def test_missing_node_preserves_review(self):
        payload = {"format": "log", "content": LOG, "side": "p1"}
        with patch("src.review_mechanics.subprocess.run", side_effect=FileNotFoundError):
            result = analyze(payload, model_fixture(), mechanics=True)
        self.assertFalse(result["mechanics"]["available"])
        self.assertTrue(result["probability_model"]["available"])
        self.assertNotIn("mechanics", result["turns"][0])

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_demo_mechanics_preserve_probabilities_and_future_moves(self):
        payload = {"format": "log", "content": LOG, "side": "p1"}
        baseline = analyze(payload, model_fixture())
        result = analyze(payload, model_fixture(), mechanics=True)
        self.assertTrue(result.pop("mechanics")["available"])
        first = result["turns"][0]["mechanics"]
        self.assertEqual(first["boards"][0]["species"], "Incineroar")
        choices = {m["species"]: m["options"] for m in first["choices"]}
        self.assertEqual([m["name"] for m in choices["Incineroar"]], ["Fake Out"])
        wood = choices["Rillaboom"][0]
        self.assertEqual(wood["name"], "Wood Hammer")
        self.assertEqual(next(t for t in wood["targets"] if t["species"] == "Milotic")["type_multiplier"], 2)
        for turn in result["turns"]:
            turn.pop("mechanics")
        self.assertEqual(result, baseline)


    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_preturn_sheet_fake_out_is_conditional_and_preserves_probabilities(self):
        # Minimal synthetic open sheets intentionally constrain the branching
        # budget. Current-turn observations are not candidate move sources.
        first = [("Incineroar", "Fake Out"), ("Rillaboom", "Protect"),
                 ("Garchomp", "Dragon Claw"), ("Rotom-Wash", "Hydro Pump"),
                 ("Gardevoir", "Moonblast"), ("Talonflame", "Flare Blitz")]
        second = [("Arcanine", "Flamethrower"), ("Milotic", "Protect"),
                  ("Gengar", "Shadow Ball"), ("Scizor", "Bullet Punch"),
                  ("Dragonite", "Dragon Claw"), ("Umbreon", "Foul Play")]
        def sheet(members):
            return "]".join("|".join((species, "", "", "", move, "", "", "", "", "", "50", ""))
                            for species, move in members)
        log = LOG.replace("|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        payload = {"format": "log", "content": log, "side": "p1"}
        baseline = analyze(payload, model_fixture())
        result = analyze(payload, model_fixture(), mechanics=True)
        self.assertTrue(result.pop("mechanics")["available"])
        mechanics = result["turns"][0]["mechanics"]
        joint = mechanics["joint_scenarios"]
        self.assertTrue(joint["available"], joint.get("reason"))
        self.assertEqual(joint["mode"], "replay-neutral-joint-v1")
        self.assertEqual(joint["enumeration"]["own_included"], 2)
        self.assertEqual(joint["enumeration"]["opponent_included"], 2)
        for choice in joint["choices"]:
            fake_out = next(a for a in choice["your_actions"] if a["move"] == "Fake Out")
            self.assertTrue(fake_out["conditional_flinch"])
            self.assertEqual(fake_out["effective_priority"], 3)
            for response in choice["responses"]:
                directed = next(a for a in response["resolved_attacks"] if a["slot"] == "p1a")
                self.assertTrue(directed["flinch_on_positive_hit"])
                self.assertEqual(directed["target_slot"], fake_out["target_slot"])
                self.assertEqual({a["move"] for a in response["opponent_actions"]}, {"Protect", "Flamethrower"})
        actor = next(a for a in mechanics["action_evidence"]["actors"] if a["slot"] == "p1a")
        self.assertEqual({a["source"] for a in actor["actions"]}, {"team sheet"})
        later = next(a for a in result["turns"][1]["mechanics"]["action_evidence"]["actors"] if a["slot"] == "p1a")
        self.assertFalse(any(a.get("move") == "Fake Out" and a.get("status") == "conditional" for a in later["actions"]))
        for turn in result["turns"]:
            turn.pop("mechanics")
        self.assertEqual(result, baseline)

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_foul_play_conditional_neutral_pair(self):
        # A complete synthetic upload with known pre-turn moves and no private
        # models or replay data. The two possible Foul Play targets borrow
        # different recipient stats; no actual move grade is inferred.
        first = [("Grimmsnarl", "Foul Play"), ("Rillaboom", "Protect"),
                 ("Garchomp", "Dragon Claw"), ("Rotom-Wash", "Hydro Pump"),
                 ("Gardevoir", "Moonblast"), ("Talonflame", "Flare Blitz")]
        second = [("Arcanine", "Flamethrower"), ("Milotic", "Protect"),
                  ("Gengar", "Shadow Ball"), ("Scizor", "Bullet Punch"),
                  ("Dragonite", "Dragon Claw"), ("Umbreon", "Foul Play")]
        def sheet(members):
            return "]".join("|".join((species, "", "", "", move, "", "", "", "", "", "50", ""))
                            for species, move in members)
        log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Grimmsnarl").replace(
            "|start\n", "|showteam|p1|" + sheet(first) +
            "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log += """|turn|1
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|-activate|p1b: Rillaboom|move: Protect
|move|p1a: Grimmsnarl|Foul Play|p2a: Arcanine
|-damage|p2a: Arcanine|80/100
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            joint = result["turns"][0]["mechanics"]["joint_scenarios"]
            self.assertTrue(joint["available"], joint.get("reason"))
            self.assertEqual(joint["mode"], "replay-neutral-joint-v1")
            by_target = {}
            for choice in joint["choices"]:
                action = next(a for a in choice["your_actions"] if a["move"] == "Foul Play")
                row = next(a for a in choice["responses"][0]["resolved_attacks"] if a["slot"] == "p1a")
                self.assertEqual(row["target_slot"], action["target_slot"])
                self.assertTrue(all(n > 0 for n in row["damage_outcomes"]))
                by_target[row["target_slot"]] = row["damage_outcomes"]
            self.assertEqual(set(by_target), {"p2a", "p2b"})
            self.assertNotEqual(by_target["p2a"], by_target["p2b"])
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_psyshock_conditional_neutral_pair(self):
        # A complete synthetic upload with known pre-turn moves and no private
        # models or replay data. The two possible Psyshock targets use
        # different recipient Defense stats; no actual move grade is inferred.
        first = [("Alakazam", "Psyshock"), ("Rillaboom", "Protect"),
                 ("Garchomp", "Dragon Claw"), ("Rotom-Wash", "Hydro Pump"),
                 ("Gardevoir", "Moonblast"), ("Talonflame", "Flare Blitz")]
        second = [("Arcanine", "Flamethrower"), ("Milotic", "Protect"),
                  ("Gengar", "Shadow Ball"), ("Scizor", "Bullet Punch"),
                  ("Dragonite", "Dragon Claw"), ("Umbreon", "Foul Play")]
        def sheet(members):
            return "]".join("|".join((species, "", "", "", move, "", "", "", "", "", "50", ""))
                            for species, move in members)
        log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Alakazam").replace(
            "|start\n", "|showteam|p1|" + sheet(first) +
            "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log += """|turn|1
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|-activate|p1b: Rillaboom|move: Protect
|move|p1a: Alakazam|Psyshock|p2a: Arcanine
|-damage|p2a: Arcanine|80/100
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            joint = result["turns"][0]["mechanics"]["joint_scenarios"]
            self.assertTrue(joint["available"], joint.get("reason"))
            self.assertEqual(joint["mode"], "replay-neutral-joint-v1")
            by_target = {}
            for choice in joint["choices"]:
                action = next(a for a in choice["your_actions"] if a["move"] == "Psyshock")
                row = next(a for a in choice["responses"][0]["resolved_attacks"] if a["slot"] == "p1a")
                self.assertEqual(row["target_slot"], action["target_slot"])
                self.assertTrue(all(n > 0 for n in row["damage_outcomes"]))
                by_target[row["target_slot"]] = row["damage_outcomes"]
            self.assertEqual(set(by_target), {"p2a", "p2b"})
            self.assertNotEqual(by_target["p2a"], by_target["p2b"])
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()


    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_freeze_dry_conditional_neutral_pair(self):
        # A complete synthetic upload with known pre-turn moves and no private
        # models or replay data. The two possible Freeze-Dry targets use
        # an Ice-resistant Fire target and a specially weak Water target; no actual move grade is inferred.
        first = [("Ninetales-Alola", "freezedry"), ("Rillaboom", "Protect"),
                 ("Garchomp", "Dragon Claw"), ("Rotom-Wash", "Hydro Pump"),
                 ("Gardevoir", "Moonblast"), ("Talonflame", "Flare Blitz")]
        second = [("Arcanine", "Flamethrower"), ("Milotic", "Protect"),
                  ("Gengar", "Shadow Ball"), ("Scizor", "Bullet Punch"),
                  ("Dragonite", "Dragon Claw"), ("Umbreon", "Foul Play")]
        def sheet(members):
            return "]".join("|".join((species, "", "", "", move, "", "", "", "", "", "50", ""))
                            for species, move in members)
        log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Ninetales-Alola").replace(
            "|start\n", "|showteam|p1|" + sheet(first) +
            "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log += """|turn|1
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|-activate|p1b: Rillaboom|move: Protect
|move|p1a: Ninetales-Alola|Freeze-Dry|p2a: Arcanine
|-damage|p2a: Arcanine|80/100
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            joint = result["turns"][0]["mechanics"]["joint_scenarios"]
            self.assertTrue(joint["available"], joint.get("reason"))
            self.assertEqual(joint["mode"], "replay-neutral-joint-v1")
            by_target = {}
            for choice in joint["choices"]:
                action = next(a for a in choice["your_actions"] if a["move"] == "Freeze-Dry")
                row = next(a for a in choice["responses"][0]["resolved_attacks"] if a["slot"] == "p1a")
                self.assertEqual(row["target_slot"], action["target_slot"])
                self.assertTrue(all(n > 0 for n in row["damage_outcomes"]))
                by_target[row["target_slot"]] = row["damage_outcomes"]
            self.assertEqual(set(by_target), {"p2a", "p2b"})
            self.assertGreater(min(by_target["p2b"]),max(by_target["p2a"]))
            from collections import Counter
            from src.audit_replay_decisions import audit_one
            counts=Counter();audit_one(log,counts)
            self.assertEqual(counts["tracked_conditional_turns:freeze_dry"],1)
            self.assertEqual(counts["tracked_joint_included_turns:freeze_dry"],1)
            self.assertEqual(counts["prefix_checks_mismatch"],0)
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()


    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_recorded_gravity_start_end_and_neutral_pair(self):
        first = [("Clefable", "Protect"), ("Garchomp", "High Horsepower"),
                 ("Incineroar", "Fake Out"), ("Gardevoir", "Moonblast"),
                 ("Rillaboom", "Protect"), ("Talonflame", "Protect")]
        second = [("Salamence", "Protect"), ("Milotic", "Protect"),
                  ("Gengar", "Shadow Ball"), ("Scizor", "Bullet Punch"),
                  ("Dragonite", "Dragon Claw"), ("Umbreon", "Foul Play")]
        def sheet(members):
            return "]".join("|".join((species, "", "", "", move, "", "", "", "", "", "50", ""))
                            for species, move in members)
        log = ("|gametype|doubles\n|tier|[Gen 9 Champions] VGC 2026 Reg M-D (Bo3)\n"
               "|player|p1|Example One\n|player|p2|Example Two\n|clearpoke\n"
               + "".join(f"|poke|{side}|{species}, L50\n" for side, members in (("p1", first), ("p2", second)) for species, _ in members)
               + "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second)
               + "\n|start\n|switch|p1a: Clefable|Clefable, L50|100/100\n"
               "|switch|p1b: Garchomp|Garchomp, L50|100/100\n"
               "|switch|p2a: Salamence|Salamence, L50|100/100\n"
               "|switch|p2b: Milotic|Milotic, L50|100/100\n")
        log += """|turn|1
|move|p1a: Clefable|Gravity
|-fieldstart|move: Gravity
|turn|2
|move|p1b: Garchomp|High Horsepower|p2a: Salamence
|-damage|p2a: Salamence|80/100
|-fieldend|move: Gravity
|turn|3
|move|p1b: Garchomp|High Horsepower|p2a: Salamence
|-immune|p2a: Salamence
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            for idx in range(3):
                joint = result["turns"][idx]["mechanics"]["joint_scenarios"]
                self.assertTrue(joint["available"], joint.get("reason"))
                choice = next(c for c in joint["choices"] if any(a.get("move") == "High Horsepower" and a.get("target_slot") == "p2a" for a in c["your_actions"]))
                row = next(a for a in choice["responses"][0]["resolved_attacks"] if a["slot"] == "p1b")
                if idx == 1:
                    self.assertTrue(all(n > 0 for n in row["damage_outcomes"]))
                else:
                    self.assertEqual(row["damage_outcomes"], [0])
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_weather_ball_uses_recorded_weather_start_end(self):
        first = [("Clefable", "Protect"), ("Pelipper", "Weather Ball"),
                 ("Incineroar", "Fake Out"), ("Gardevoir", "Moonblast"),
                 ("Rillaboom", "Protect"), ("Talonflame", "Protect")]
        second = [("Gengar", "Protect"), ("Milotic", "Protect"),
                  ("Salamence", "Dragon Claw"), ("Scizor", "Bullet Punch"),
                  ("Dragonite", "Dragon Claw"), ("Umbreon", "Foul Play")]
        def sheet(members):
            return "]".join("|".join((species, "", "", "", move, "", "", "", "", "", "50", ""))
                            for species, move in members)
        log = ("|gametype|doubles\n|tier|[Gen 9 Champions] VGC 2026 Reg M-D (Bo3)\n"
               "|player|p1|Example One\n|player|p2|Example Two\n|clearpoke\n"
               + "".join(f"|poke|{side}|{species}, L50\n" for side, members in (("p1", first), ("p2", second)) for species, _ in members)
               + "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second)
               + "\n|start\n|switch|p1a: Clefable|Clefable, L50|100/100\n"
               "|switch|p1b: Pelipper|Pelipper, L50|100/100\n"
               "|switch|p2a: Gengar|Gengar, L50|100/100\n"
               "|switch|p2b: Milotic|Milotic, L50|100/100\n")
        log += """|turn|1
|move|p1a: Clefable|Rain Dance
|-weather|RainDance
|turn|2
|move|p1b: Pelipper|Weather Ball|p2a: Gengar
|-damage|p2a: Gengar|80/100
|-weather|none
|turn|3
|move|p1b: Pelipper|Weather Ball|p2a: Gengar
|-immune|p2a: Gengar
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            for idx in range(3):
                joint = result["turns"][idx]["mechanics"]["joint_scenarios"]
                self.assertTrue(joint["available"], joint.get("reason"))
                choice = next(c for c in joint["choices"] if any(a.get("move") == "Weather Ball" and a.get("target_slot") == "p2a" for a in c["your_actions"]))
                row = next(a for a in choice["responses"][0]["resolved_attacks"] if a["slot"] == "p1b")
                if idx == 1:
                    self.assertTrue(all(n > 0 for n in row["damage_outcomes"]))
                else:
                    self.assertEqual(row["damage_outcomes"], [0])
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()


    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_scary_face_neutral_opposing_support_and_closed_audit(self):
        # Open packed sheet with an ordinary-priority known setter, no private
        # replay or model. Opposing targets are alternate supported scenarios.
        from collections import Counter
        from src.audit_replay_decisions import audit_one
        first = [("Salamence", "intimidate", "scaryface"), ("Rillaboom", "grassysurge", "protect"),
                 ("Garchomp", "roughskin", "dragonclaw"), ("Rotom-Wash", "levitate", "hydropump"),
                 ("Gardevoir", "trace", "moonblast"), ("Talonflame", "flamebody", "protect")]
        second = [("Arcanine", "intimidate", "flamethrower"), ("Milotic", "marvelscale", "protect"),
                  ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                  ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
        def sheet(members):
            return "]".join("|".join((species, "", "", ability, move, "", "", "", "", "", "50", ""))
                            for species, ability, move in members)
        log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Salamence").replace(
            "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log += """|turn|1
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|move|p1a: Salamence|Scary Face|p2a: Arcanine
|-unboost|p2a: Arcanine|spe|2
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|-activate|p1b: Rillaboom|move: Protect
|turn|2
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            for index, turn in enumerate(result["turns"]):
                mechanics = turn["mechanics"]
                joint = mechanics["joint_scenarios"]
                self.assertTrue(joint["available"], joint.get("reason"))
                self.assertTrue(joint["enumeration"]["dynamic_speed_stage_included"])
                self.assertEqual(joint["mode"], "replay-neutral-joint-v1")
                arcanine = next(a for a in joint["roster"] if a["slot"] == "p2a")
                self.assertEqual(arcanine["speed_stage"], -2 if index else 0)
                targets = set()
                for choice in joint["choices"]:
                    face = next(a for a in choice["your_actions"] if a["move"] == "Scary Face")
                    self.assertEqual(face["kind"], "support")
                    self.assertEqual(face["effective_priority"], 0)
                    targets.add(face["target_slot"])
                    for row in choice["responses"]:
                        self.assertTrue(row["dynamic_order"])
                        support = next(s for s in row["resolved_support"] if s["move"] == "Scary Face")
                        self.assertEqual(support["target_slot"], face["target_slot"])
                        self.assertFalse(any(a["slot"] == "p1a" for a in row["resolved_attacks"]))
                self.assertEqual(targets, {"p2a", "p2b"})
            counts = Counter()
            audit_one(log, counts)
            self.assertEqual(counts["integrated_turns"], 2)
            self.assertEqual(counts["tracked_conditional_turns:scary_face"], 2)
            self.assertEqual(counts["tracked_joint_included_turns:scary_face"], 2)
            self.assertEqual(counts["prefix_checks_mismatch"], 0)
            # Pinned gen-0 calculator caps Speed at 999; do not claim the
            # game does. A recorded +6 on a faster target exceeds the
            # potential Tailwind range, so no joint result is counted.
            high_speed_log = log.replace("Arcanine", "Talonflame").replace(
                "Talonflame|||intimidate", "Talonflame|||flamebody").replace(
                "|-unboost|p2a: Talonflame|spe|2", "|-boost|p2a: Talonflame|spe|6")
            bounded = Counter()
            audit_one(high_speed_log, bounded)
            self.assertEqual(bounded["integrated_turns"], 2)
            self.assertEqual(bounded["tracked_conditional_turns:scary_face"], 2)
            self.assertEqual(bounded["tracked_joint_included_turns:scary_face"], 1)
            self.assertEqual(bounded["joint_unavailable:unsupported_speed_stage_range"], 1)
            self.assertEqual(bounded["prefix_checks_mismatch"], 0)
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()


    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_icy_wind_spread_stage_miss_and_closed_audit(self):
        from collections import Counter
        from src.audit_replay_decisions import audit_one
        first = [("Gengar", "cursedbody", "icywind,protect"), ("Rillaboom", "grassysurge", "protect"),
                 ("Garchomp", "roughskin", "dragonclaw"), ("Rotom-Wash", "levitate", "hydropump"),
                 ("Gardevoir", "trace", "moonblast"), ("Talonflame", "flamebody", "protect")]
        second = [("Arcanine", "intimidate", "flamethrower"), ("Milotic", "marvelscale", "protect"),
                  ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                  ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
        def sheet(members):
            return "]".join("|".join((species, "", "", ability, move, "", "", "", "", "", "50", ""))
                            for species, ability, move in members)
        log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Gengar").replace("|100/100\n", "|10/100\n").replace(
            "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log += """|turn|1
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|move|p1a: Gengar|Icy Wind|p2a: Arcanine|[spread] p2a,p2b
|-damage|p2a: Arcanine|5/100
|-unboost|p2a: Arcanine|spe|1
|-activate|p2b: Milotic|move: Protect
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|-activate|p1b: Rillaboom|move: Protect
|-fieldstart|move: Gravity
|turn|2
|move|p1a: Gengar|Icy Wind|p2a: Arcanine|[spread] p2a,p2b
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            for index, turn in enumerate(result["turns"]):
                joint = turn["mechanics"]["joint_scenarios"]
                self.assertTrue(joint["available"], joint.get("reason"))
                self.assertTrue(joint["enumeration"]["icy_wind_included"])
                roster = {a["slot"]: a for a in joint["roster"]}
                self.assertEqual(roster["p2a"]["speed_stage"], -1 if index else 0)
                self.assertEqual(roster["p2b"]["speed_stage"], 0)
                wind = next(choice for choice in joint["choices"] if any(a["move"] == "Icy Wind" for a in choice["your_actions"]))
                for response in wind["responses"]:
                    self.assertTrue(response["dynamic_order"])
                    rows = [a for a in response["resolved_attacks"] if a["slot"] == "p1a"]
                    self.assertEqual({a["target_slot"] for a in rows}, {"p2a", "p2b"})
                    for row in rows:
                        self.assertEqual(row["speed_stage_drop_on_positive_hit"], 1)
                        rolls = row["damage_outcomes_by_living_target_count"]
                        for count in ("1", "2"):
                            self.assertEqual(0 in rolls[count], index == 0)
            counts = Counter()
            audit_one(log, counts)
            self.assertEqual(counts["integrated_turns"], 2)
            self.assertEqual(counts["tracked_conditional_turns:icy_wind"], 2)
            self.assertEqual(counts["tracked_joint_included_turns:icy_wind"], 2)
            self.assertEqual(counts["recorded_gravity_turns"], 1)
            self.assertEqual(counts["prefix_checks_mismatch"], 0)
            refused = Counter()
            audit_one(log.replace("Milotic|||marvelscale", "Milotic|||competitive"), refused)
            self.assertEqual(refused["tracked_conditional_turns:icy_wind"], 0)
            self.assertEqual(refused["tracked_unsupported_turns:icy_wind"], 2)
            self.assertEqual(refused["tracked_joint_included_turns:icy_wind"], 0)
            flower = Counter()
            flower_log = log.replace("Arcanine", "Rillaboom").replace(
                "Rillaboom|||intimidate", "Rillaboom|||grassysurge").replace(
                "Milotic", "Florges").replace("Florges|||marvelscale", "Florges|||flowerveil").replace(
                "flamethrower", "energyball").replace("Flamethrower", "Energy Ball")
            audit_one(flower_log, flower)
            self.assertEqual(flower["tracked_conditional_turns:icy_wind"], 0)
            self.assertEqual(flower["tracked_unsupported_turns:icy_wind"], 2)
            self.assertEqual(flower["tracked_joint_included_turns:icy_wind"], 0)
            self.assertGreater(flower["withheld_action_reason:unsupported_recorded_effect_context"], 0)
            too_fast = Counter()
            audit_one(log.replace("Arcanine", "Talonflame").replace(
                "Talonflame|||intimidate", "Talonflame|||flamebody").replace(
                "|-unboost|p2a: Talonflame|spe|1", "|-boost|p2a: Talonflame|spe|6"), too_fast)
            self.assertEqual(too_fast["tracked_conditional_turns:icy_wind"], 2)
            self.assertEqual(too_fast["tracked_joint_included_turns:icy_wind"], 1)
            self.assertEqual(too_fast["joint_unavailable:unsupported_speed_stage_range"], 1)
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()


    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_electroweb_spread_stage_miss_and_closed_audit(self):
        from collections import Counter
        from src.audit_replay_decisions import audit_one
        first = [("Jolteon", "static", "electroweb,protect"), ("Rillaboom", "grassysurge", "protect"),
                 ("Garchomp", "roughskin", "dragonclaw"), ("Rotom-Wash", "levitate", "hydropump"),
                 ("Gardevoir", "trace", "moonblast"), ("Talonflame", "flamebody", "protect")]
        second = [("Arcanine", "intimidate", "flamethrower"), ("Milotic", "marvelscale", "protect"),
                  ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                  ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
        def sheet(members):
            return "]".join("|".join((species, "", "", ability, move, "", "", "", "", "", "50", ""))
                            for species, ability, move in members)
        log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Jolteon").replace("|100/100\n", "|10/100\n").replace(
            "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log += """|turn|1
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|move|p1a: Jolteon|Electroweb|p2a: Arcanine|[spread] p2a,p2b
|-damage|p2a: Arcanine|5/100
|-unboost|p2a: Arcanine|spe|1
|-activate|p2b: Milotic|move: Protect
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|-activate|p1b: Rillaboom|move: Protect
|-fieldstart|move: Gravity
|turn|2
|move|p1a: Jolteon|Electroweb|p2a: Arcanine|[spread] p2a,p2b
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            for index, turn in enumerate(result["turns"]):
                joint = turn["mechanics"]["joint_scenarios"]
                self.assertTrue(joint["available"], joint.get("reason"))
                self.assertTrue(joint["enumeration"]["electroweb_included"])
                roster = {a["slot"]: a for a in joint["roster"]}
                self.assertEqual(roster["p2a"]["speed_stage"], -1 if index else 0)
                self.assertEqual(roster["p2b"]["speed_stage"], 0)
                web = next(choice for choice in joint["choices"] if any(a["move"] == "Electroweb" for a in choice["your_actions"]))
                for response in web["responses"]:
                    self.assertTrue(response["dynamic_order"])
                    rows = [a for a in response["resolved_attacks"] if a["slot"] == "p1a"]
                    self.assertEqual({a["target_slot"] for a in rows}, {"p2a", "p2b"})
                    for row in rows:
                        self.assertEqual(row["speed_stage_drop_on_positive_hit"], 1)
                        rolls = row["damage_outcomes_by_living_target_count"]
                        for count in ("1", "2"):
                            self.assertEqual(0 in rolls[count], index == 0)
            counts = Counter()
            audit_one(log, counts)
            self.assertEqual(counts["integrated_turns"], 2)
            self.assertEqual(counts["tracked_conditional_turns:electroweb"], 2)
            self.assertEqual(counts["tracked_joint_included_turns:electroweb"], 2)
            self.assertEqual(counts["recorded_gravity_turns"], 1)
            self.assertEqual(counts["prefix_checks_mismatch"], 0)
            refused = Counter()
            audit_one(log.replace("Milotic|||marvelscale", "Milotic|||competitive"), refused)
            self.assertEqual(refused["tracked_conditional_turns:electroweb"], 0)
            self.assertEqual(refused["tracked_unsupported_turns:electroweb"], 2)
            self.assertEqual(refused["tracked_joint_included_turns:electroweb"], 0)
            rod = Counter()
            audit_one(log.replace("Arcanine|||intimidate", "Arcanine|||lightningrod"), rod)
            self.assertEqual(rod["tracked_conditional_turns:electroweb"], 0)
            self.assertEqual(rod["tracked_unsupported_turns:electroweb"], 2)
            too_fast = Counter()
            audit_one(log.replace("Arcanine", "Talonflame").replace(
                "Talonflame|||intimidate", "Talonflame|||flamebody").replace(
                "|-unboost|p2a: Talonflame|spe|1", "|-boost|p2a: Talonflame|spe|6"), too_fast)
            self.assertEqual(too_fast["tracked_conditional_turns:electroweb"], 2)
            self.assertEqual(too_fast["tracked_joint_included_turns:electroweb"], 1)
            self.assertEqual(too_fast["joint_unavailable:unsupported_speed_stage_range"], 1)
            reserve_first = [("Jolteon", "static", "electroweb,protect"), ("Rillaboom", "grassysurge", "protect"),
                             ("Garchomp", "roughskin", "dragonclaw"), ("Rotom-Wash", "levitate", "hydropump"),
                             ("Gardevoir", "trace", "moonblast"), ("Talonflame", "flamebody", "protect")]
            reserve_second = [("Raichu", "lightningrod", "protect"), ("Milotic", "marvelscale", "protect"),
                              ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                              ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
            reserve_log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Jolteon").replace("Arcanine", "Raichu").replace(
                "|100/100\n", "|10/100\n").replace(
                "|start\n", "|showteam|p1|" + sheet(reserve_first) + "\n|showteam|p2|" + sheet(reserve_second) + "\n|start\n")
            reserve_log += """|turn|1
|switch|p2a: Gengar|Gengar, L50|10/100
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|move|p1a: Jolteon|Electroweb|p2a: Gengar|[spread] p2a,p2b
|-damage|p2a: Gengar|5/100
|-unboost|p2a: Gengar|spe|1
|-activate|p2b: Milotic|move: Protect
|turn|2
|move|p1a: Jolteon|Electroweb|p2a: Gengar|[spread] p2a,p2b
|win|Example One
"""
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": reserve_log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            reserve_response = c.getresponse()
            self.assertEqual(reserve_response.status, 200)
            reserve_result = json.loads(reserve_response.read())
            turn2 = reserve_result["turns"][1]["mechanics"]
            offered = next(a for a in turn2["action_evidence"]["actors"][0]["actions"] if a["move"] == "Electroweb")
            self.assertNotEqual(offered["status"], "conditional")
            self.assertNotIn("electroweb_included", turn2["joint_scenarios"].get("enumeration") or {})
            reserve_counts = Counter()
            audit_one(reserve_log, reserve_counts)
            self.assertEqual(reserve_counts["tracked_conditional_turns:electroweb"], 0)
            self.assertGreaterEqual(reserve_counts["tracked_unsupported_turns:electroweb"], 1)
            self.assertEqual(reserve_counts["tracked_joint_included_turns:electroweb"], 0)
            self.assertEqual(reserve_counts["prefix_checks_mismatch"], 0)
            reveal_second = [("Raichu", "", "voltswitch,protect"), ("Milotic", "marvelscale", "protect"),
                             ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                             ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
            reveal_log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Jolteon").replace("Arcanine", "Raichu").replace(
                "|100/100\n", "|10/100\n").replace(
                "|start\n", "|showteam|p1|" + sheet(reserve_first) + "\n|showteam|p2|" + sheet(reveal_second) + "\n|start\n")
            reveal_log += """|turn|1
|move|p1a: Jolteon|Electroweb|p2a: Raichu|[spread] p2a,p2b
|-ability|p2a: Raichu|Lightning Rod
|-immune|p2a: Raichu
|-damage|p2b: Milotic|5/100
|-unboost|p2b: Milotic|spe|1
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2a: Raichu|Volt Switch|p1a: Jolteon
|-damage|p1a: Jolteon|9/10
|switch|p2a: Gengar|Gengar, L50|10/100
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|turn|2
|move|p1a: Jolteon|Electroweb|p2a: Gengar|[spread] p2a,p2b
|win|Example One
"""
            from src.replay_review import review
            from src.review_mechanics import attach_mechanics
            parsed = review(reveal_log, "p1")
            attach_mechanics(parsed, reveal_log)
            reveal_turn = parsed["turns"][1]["mechanics"]
            reveal_web = next(a for a in reveal_turn["action_evidence"]["actors"][0]["actions"] if a["move"] == "Electroweb")
            self.assertNotEqual(reveal_web["status"], "conditional")
            self.assertNotIn("electroweb_included", reveal_turn["joint_scenarios"].get("enumeration") or {})
            if reveal_turn["joint_scenarios"].get("available"):
                for choice in reveal_turn["joint_scenarios"]["choices"]:
                    if not any(a.get("move") == "Electroweb" for a in choice["your_actions"]):
                        continue
                    for response in choice["responses"]:
                        for row in response["resolved_attacks"]:
                            if "raichu" in str(row.get("recipient_id", "")).lower():
                                self.assertTrue(all(n == 0 for n in row["damage_outcomes"]))
            reveal_counts = Counter()
            audit_one(reveal_log, reveal_counts)
            # Turn 1 starts before the mid-turn Lightning Rod reveal, so a
            # neutral unknown-ability candidate can still be offered there.
            self.assertNotEqual(reveal_web["status"], "conditional")
            self.assertEqual(reveal_counts["tracked_unsupported_turns:electroweb"], 1)
            self.assertEqual(reveal_counts["prefix_checks_mismatch"], 0)
            changed = reveal_log.replace("|win|Example One\n", "|move|p2a: Gengar|Shadow Ball|p1a: Jolteon\n|-damage|p1a: Jolteon|5/10\n|win|Example One\n")
            changed_parsed = review(changed, "p1")
            attach_mechanics(changed_parsed, changed)
            self.assertEqual(changed_parsed["turns"][1]["mechanics"]["action_evidence"], reveal_turn["action_evidence"])
            self.assertEqual(changed_parsed["turns"][1]["mechanics"]["joint_scenarios"], reveal_turn["joint_scenarios"])
            swap_second = [("Raichu", "", "voltswitch,protect,skillswap"), ("Milotic", "marvelscale", "protect"),
                           ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                           ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
            swap_log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Jolteon").replace("Arcanine", "Raichu").replace(
                "|100/100\n", "|10/100\n").replace(
                "|start\n", "|showteam|p1|" + sheet(reserve_first) + "\n|showteam|p2|" + sheet(swap_second) + "\n|start\n")
            swap_log += """|turn|1
|move|p1a: Jolteon|Electroweb|p2a: Raichu|[spread] p2a,p2b
|-ability|p2a: Raichu|Lightning Rod
|-immune|p2a: Raichu
|-damage|p2b: Milotic|5/100
|-unboost|p2b: Milotic|spe|1
|move|p1b: Rillaboom|Skill Swap|p2a: Raichu
|-activate|p1b: Rillaboom|move: Skill Swap|[of] p2a: Raichu
|-ability|p1b: Rillaboom|Lightning Rod|[from] move: Skill Swap
|-ability|p2a: Raichu|Static|[from] move: Skill Swap
|move|p2a: Raichu|Volt Switch|p1a: Jolteon
|-damage|p1a: Jolteon|9/10
|switch|p2a: Gengar|Gengar, L50|10/100
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|turn|2
|move|p1a: Jolteon|Electroweb|p2a: Gengar|[spread] p2a,p2b
|win|Example One
"""
            swap_parsed = review(swap_log, "p1")
            for turn in swap_parsed["turns"]:
                for event in turn["events"]:
                    if event.get("kind") == "public_reveal" and event.get("reveal_type") == "ability":
                        self.assertEqual(set(event), {"kind", "slot", "reveal_type"})
                    self.assertNotEqual(event.get("kind"), "ability_uncertain")
            attach_mechanics(swap_parsed, swap_log)
            for turn in swap_parsed["turns"]:
                for event in turn["events"]:
                    if event.get("kind") == "public_reveal" and event.get("reveal_type") == "ability":
                        self.assertEqual(set(event), {"kind", "slot", "reveal_type"})
                    self.assertNotIn("ability", event)
                    self.assertNotIn("ability_unresolved", event)
                    self.assertNotEqual(event.get("kind"), "ability_uncertain")
            swap_turn = swap_parsed["turns"][1]["mechanics"]
            swap_web = next(a for a in swap_turn["action_evidence"]["actors"][0]["actions"] if a["move"] == "Electroweb")
            self.assertNotEqual(swap_web["status"], "conditional")
            self.assertNotIn("electroweb_included", swap_turn["joint_scenarios"].get("enumeration") or {})
            if swap_turn["joint_scenarios"].get("available"):
                for choice in swap_turn["joint_scenarios"]["choices"]:
                    if not any(a.get("move") == "Electroweb" for a in choice["your_actions"]):
                        continue
                    for response in choice["responses"]:
                        for row in response["resolved_attacks"]:
                            if "raichu" in str(row.get("recipient_id", "")).lower():
                                self.assertTrue(all(n == 0 for n in row["damage_outcomes"]))
            swap_counts = Counter()
            audit_one(swap_log, swap_counts)
            self.assertEqual(swap_counts["tracked_unsupported_turns:electroweb"], 1)
            self.assertEqual(swap_counts["prefix_checks_mismatch"], 0)
            swap_changed = swap_log.replace("|win|Example One\n", "|move|p2a: Gengar|Shadow Ball|p1a: Jolteon\n|-damage|p1a: Jolteon|5/10\n|win|Example One\n")
            swap_changed_parsed = review(swap_changed, "p1")
            attach_mechanics(swap_changed_parsed, swap_changed)
            self.assertEqual(swap_changed_parsed["turns"][1]["mechanics"]["action_evidence"], swap_turn["action_evidence"])
            self.assertEqual(swap_changed_parsed["turns"][1]["mechanics"]["joint_scenarios"], swap_turn["joint_scenarios"])
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_rock_tomb_direct_stage_miss_and_closed_audit(self):
        from collections import Counter
        from src.audit_replay_decisions import audit_one
        first = [("Tyranitar", "sandstream", "rocktomb,protect"), ("Rillaboom", "grassysurge", "protect"),
                 ("Garchomp", "roughskin", "dragonclaw"), ("Rotom-Wash", "levitate", "hydropump"),
                 ("Gardevoir", "trace", "moonblast"), ("Talonflame", "flamebody", "protect")]
        second = [("Arcanine", "intimidate", "flamethrower"), ("Milotic", "marvelscale", "protect"),
                  ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                  ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
        def sheet(members):
            return "]".join("|".join((species, "", "", ability, move, "", "", "", "", "", "50", ""))
                            for species, ability, move in members)
        log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Tyranitar").replace("|100/100\n", "|10/100\n").replace(
            "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log += """|turn|1
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|move|p1a: Tyranitar|Rock Tomb|p2a: Arcanine
|-damage|p2a: Arcanine|5/100
|-unboost|p2a: Arcanine|spe|1
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|-activate|p1b: Rillaboom|move: Protect
|-fieldstart|move: Gravity
|turn|2
|move|p1a: Tyranitar|Rock Tomb|p2a: Arcanine
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            for index, turn in enumerate(result["turns"]):
                joint = turn["mechanics"]["joint_scenarios"]
                self.assertTrue(joint["available"], joint.get("reason"))
                self.assertTrue(joint["enumeration"]["rock_tomb_included"])
                roster = {a["slot"]: a for a in joint["roster"]}
                self.assertEqual(roster["p2a"]["speed_stage"], -1 if index else 0)
                self.assertEqual(roster["p2b"]["speed_stage"], 0)
                tomb = next(choice for choice in joint["choices"] if any(a["move"] == "Rock Tomb" and a["target_slot"] == "p2a" for a in choice["your_actions"]))
                action = next(a for a in tomb["your_actions"] if a["move"] == "Rock Tomb")
                self.assertEqual(action["conditional_speed_drop_on_positive_hit"], 1)
                self.assertEqual(action["effective_priority"], 0)
                for response_row in tomb["responses"]:
                    self.assertTrue(response_row["dynamic_order"])
                    row = next(a for a in response_row["resolved_attacks"] if a["slot"] == "p1a")
                    self.assertEqual(row["speed_stage_drop_on_positive_hit"], 1)
                    self.assertEqual(0 in row["damage_outcomes"], index == 0)
            counts = Counter()
            audit_one(log, counts)
            self.assertEqual(counts["integrated_turns"], 2)
            self.assertEqual(counts["tracked_conditional_turns:rock_tomb"], 2)
            self.assertEqual(counts["tracked_joint_included_turns:rock_tomb"], 2)
            self.assertEqual(counts["recorded_gravity_turns"], 1)
            self.assertEqual(counts["prefix_checks_mismatch"], 0)
            refused = Counter()
            audit_one(log.replace("Arcanine|||intimidate", "Arcanine|||competitive").replace(
                "Milotic|||marvelscale", "Milotic|||competitive"), refused)
            self.assertEqual(refused["tracked_conditional_turns:rock_tomb"], 0)
            self.assertEqual(refused["tracked_unsupported_turns:rock_tomb"], 2)
            self.assertEqual(refused["tracked_joint_included_turns:rock_tomb"], 0)
            too_fast = Counter()
            audit_one(log.replace("Arcanine", "Talonflame").replace(
                "Talonflame|||intimidate", "Talonflame|||flamebody").replace(
                "|-unboost|p2a: Talonflame|spe|1", "|-boost|p2a: Talonflame|spe|6"), too_fast)
            self.assertEqual(too_fast["tracked_conditional_turns:rock_tomb"], 2)
            self.assertEqual(too_fast["tracked_joint_included_turns:rock_tomb"], 1)
            self.assertEqual(too_fast["joint_unavailable:unsupported_speed_stage_range"], 1)
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_rock_tomb_weak_armor_and_reserve_conflicts(self):
        from collections import Counter
        from src.audit_replay_decisions import audit_one
        first = [("Aerodactyl", "rockhead", "rocktomb,protect"), ("Incineroar", "blaze", "dragonclaw,protect"),
                 ("Garchomp", "roughskin", "dragonclaw"), ("Rotom-Wash", "levitate", "hydropump"),
                 ("Gardevoir", "trace", "moonblast"), ("Talonflame", "flamebody", "protect")]
        second = [("Armarouge", "weakarmor", "protect"), ("Gengar", "cursedbody", "shadowball"),
                  ("Pelipper", "drizzle", "hydropump"), ("Scizor", "technician", "bulletpunch"),
                  ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
        def sheet(members):
            return "]".join("|".join((species, "", "", ability, move, "", "", "", "", "", "50", ""))
                            for species, ability, move in members)
        header = LOG.split("|turn|1\n")[0].replace("|poke|p2|Gengar, L50", "|poke|p2|Pelipper, L50").replace(
            "Incineroar", "Aerodactyl").replace("Rillaboom", "Incineroar").replace(
            "Arcanine", "Armarouge").replace("Milotic", "Gengar").replace(
            "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log = header + """|turn|1
|move|p2b: Gengar|Shadow Ball|p1b: Incineroar
|-damage|p1b: Incineroar|70/100
|move|p1b: Incineroar|Dragon Claw|p2b: Gengar
|-damage|p2b: Gengar|0 fnt
|faint|p2b: Gengar
|move|p1a: Aerodactyl|Rock Tomb|p2a: Armarouge
|-damage|p2a: Armarouge|88/100
|-unboost|p2a: Armarouge|def|1
|-boost|p2a: Armarouge|spe|2
|turn|2
|move|p1a: Aerodactyl|Rock Tomb|p2a: Armarouge
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            turn2 = result["turns"][1]["mechanics"]
            offered = next(a for a in turn2["action_evidence"]["actors"][0]["actions"] if a["move"] == "Rock Tomb")
            self.assertNotEqual(offered["status"], "conditional")
            self.assertNotIn("rock_tomb_included", turn2["joint_scenarios"].get("enumeration") or {})
            self.assertFalse(any(a.get("move") == "Rock Tomb" for choice in turn2["joint_scenarios"].get("choices") or []
                                 for a in choice.get("your_actions") or []))
            counts = Counter()
            audit_one(log, counts)
            self.assertGreaterEqual(counts["tracked_unsupported_turns:rock_tomb"], 1)
            self.assertEqual(counts["tracked_joint_included_turns:rock_tomb"], 0)
            self.assertEqual(counts["prefix_checks_mismatch"], 0)
            changed = log.replace("|move|p1a: Aerodactyl|Rock Tomb|p2a: Armarouge\n|win|Example One\n",
                                  "|move|p1a: Aerodactyl|Protect|p1a: Aerodactyl\n|win|Example One\n")
            from src.replay_review import review
            from src.review_mechanics import attach_mechanics
            parsed = review(changed, "p1")
            attach_mechanics(parsed, changed)
            self.assertEqual(parsed["turns"][1]["mechanics"]["action_evidence"], turn2["action_evidence"])
            self.assertEqual(parsed["turns"][1]["mechanics"]["joint_scenarios"], turn2["joint_scenarios"])

            reserve_second = [("Armarouge", "weakarmor", "protect"), ("Milotic", "marvelscale", "protect"),
                              ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                              ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
            reserve_header = LOG.split("|turn|1\n")[0].replace("Incineroar", "Aerodactyl").replace("Rillaboom", "Incineroar").replace(
                "Arcanine", "Armarouge").replace(
                "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(reserve_second) + "\n|start\n")
            reserve_log = reserve_header + """|turn|1
|switch|p2a: Gengar|Gengar, L50|100/100
|move|p1b: Incineroar|Protect|p1b: Incineroar
|-singleturn|p1b: Incineroar|Protect
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|move|p1a: Aerodactyl|Rock Tomb|p2a: Gengar
|-damage|p2a: Gengar|70/100
|-unboost|p2a: Gengar|spe|1
|turn|2
|move|p1a: Aerodactyl|Rock Tomb|p2a: Gengar
|win|Example One
"""
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": reserve_log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            reserve_response = c.getresponse()
            self.assertEqual(reserve_response.status, 200)
            reserve_result = json.loads(reserve_response.read())
            reserve_turn = reserve_result["turns"][1]["mechanics"]
            reserve_tombs = [a for a in reserve_turn["action_evidence"]["actors"][0]["actions"] if a["move"] == "Rock Tomb"]
            self.assertTrue(reserve_tombs)
            self.assertTrue(all(a["status"] != "conditional" for a in reserve_tombs))
            self.assertNotIn("rock_tomb_included", reserve_turn["joint_scenarios"].get("enumeration") or {})
            reserve_counts = Counter()
            audit_one(reserve_log, reserve_counts)
            self.assertGreaterEqual(reserve_counts["tracked_unsupported_turns:rock_tomb"], 1)
            self.assertEqual(reserve_counts["prefix_checks_mismatch"], 0)
            self.assertFalse(any(a.get("move") == "Rock Tomb" for choice in reserve_turn["joint_scenarios"].get("choices") or []
                                 for a in choice.get("your_actions") or []))

            unknown_second = [("Armarouge", "", "protect"), ("Gengar", "cursedbody", "shadowball"),
                              ("Pelipper", "drizzle", "hydropump"), ("Scizor", "technician", "bulletpunch"),
                              ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
            unknown_header = LOG.split("|turn|1\n")[0].replace("|poke|p2|Gengar, L50", "|poke|p2|Pelipper, L50").replace(
                "Incineroar", "Aerodactyl").replace("Rillaboom", "Incineroar").replace(
                "Arcanine", "Armarouge").replace("Milotic", "Gengar").replace(
                "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(unknown_second) + "\n|start\n")
            unknown_log = unknown_header + """|turn|1
|move|p2b: Gengar|Shadow Ball|p1b: Incineroar
|-damage|p1b: Incineroar|70/100
|move|p1b: Incineroar|Dragon Claw|p2b: Gengar
|-damage|p2b: Gengar|0 fnt
|faint|p2b: Gengar
|move|p1a: Aerodactyl|Rock Tomb|p2a: Armarouge
|-damage|p2a: Armarouge|40/100
|turn|2
|move|p1a: Aerodactyl|Rock Tomb|p2a: Armarouge
|win|Example One
"""
            unknown_counts = Counter()
            audit_one(unknown_log, unknown_counts)
            self.assertGreaterEqual(unknown_counts["tracked_conditional_turns:rock_tomb"], 1)
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_mud_shot_direct_stage_miss_immunity_and_closed_audit(self):
        from collections import Counter
        from src.audit_replay_decisions import audit_one
        first = [("Glimmora", "toxicdebris", "mudshot,protect"), ("Rillaboom", "grassysurge", "protect"),
                 ("Garchomp", "roughskin", "dragonclaw"), ("Rotom-Wash", "levitate", "hydropump"),
                 ("Gardevoir", "trace", "moonblast"), ("Talonflame", "flamebody", "protect")]
        second = [("Arcanine", "intimidate", "flamethrower"), ("Pelipper", "keeneye", "protect"),
                  ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                  ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
        def sheet(members):
            return "]".join("|".join((species, "", "", ability, move, "", "", "", "", "", "50", ""))
                            for species, ability, move in members)
        log = LOG.split("|turn|1\n")[0].replace("Incineroar", "Glimmora").replace("|100/100\n", "|10/100\n").replace(
            "|poke|p2|Milotic, L50", "|poke|p2|Pelipper, L50").replace(
            "Milotic", "Pelipper").replace(
            "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log += """|turn|1
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2b: Pelipper|Protect|p2b: Pelipper
|-singleturn|p2b: Pelipper|Protect
|move|p1a: Glimmora|Mud Shot|p2a: Arcanine
|-damage|p2a: Arcanine|5/100
|-unboost|p2a: Arcanine|spe|1
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|-activate|p1b: Rillaboom|move: Protect
|-fieldstart|move: Gravity
|turn|2
|move|p1a: Glimmora|Mud Shot|p2b: Pelipper
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            for index, turn in enumerate(result["turns"]):
                joint = turn["mechanics"]["joint_scenarios"]
                self.assertTrue(joint["available"], joint.get("reason"))
                self.assertTrue(joint["enumeration"]["mud_shot_included"])
                roster = {a["slot"]: a for a in joint["roster"]}
                self.assertEqual(roster["p2a"]["speed_stage"], -1 if index else 0)
                self.assertEqual(roster["p2b"]["speed_stage"], 0)
                shot = next(choice for choice in joint["choices"] if any(a["move"] == "Mud Shot" and a["target_slot"] == "p2a" for a in choice["your_actions"]))
                action = next(a for a in shot["your_actions"] if a["move"] == "Mud Shot")
                self.assertEqual(action["conditional_speed_drop_on_positive_hit"], 1)
                self.assertEqual(action["effective_priority"], 0)
                flying = next(choice for choice in joint["choices"] if any(a["move"] == "Mud Shot" and a["target_slot"] == "p2b" for a in choice["your_actions"]))
                flying_row = next(a for a in flying["responses"][0]["resolved_attacks"] if a["slot"] == "p1a")
                if index == 0:
                    self.assertEqual(flying_row["damage_outcomes"], [0])
                else:
                    self.assertTrue(any(v > 0 for v in flying_row["damage_outcomes"]))
                for response_row in shot["responses"]:
                    self.assertTrue(response_row["dynamic_order"])
                    row = next(a for a in response_row["resolved_attacks"] if a["slot"] == "p1a")
                    self.assertEqual(row["speed_stage_drop_on_positive_hit"], 1)
                    self.assertEqual(0 in row["damage_outcomes"], index == 0)
            counts = Counter()
            audit_one(log, counts)
            self.assertEqual(counts["integrated_turns"], 2)
            self.assertEqual(counts["tracked_conditional_turns:mud_shot"], 2)
            self.assertEqual(counts["tracked_joint_included_turns:mud_shot"], 2)
            self.assertEqual(counts["recorded_gravity_turns"], 1)
            self.assertEqual(counts["prefix_checks_mismatch"], 0)
            refused = Counter()
            audit_one(log.replace("Arcanine|||intimidate", "Arcanine|||levitate").replace(
                "Pelipper|||keeneye", "Pelipper|||levitate"), refused)
            self.assertEqual(refused["tracked_conditional_turns:mud_shot"], 0)
            self.assertEqual(refused["tracked_unsupported_turns:mud_shot"], 2)
            self.assertEqual(refused["tracked_joint_included_turns:mud_shot"], 0)
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_mud_shot_earth_eater_and_reserve_conflicts(self):
        from collections import Counter
        from src.audit_replay_decisions import audit_one
        first = [("Glimmora", "toxicdebris", "mudshot,protect"), ("Incineroar", "blaze", "dragonclaw,protect"),
                 ("Garchomp", "roughskin", "dragonclaw"), ("Rotom-Wash", "levitate", "hydropump"),
                 ("Gardevoir", "trace", "moonblast"), ("Talonflame", "flamebody", "protect")]
        second = [("Orthworm", "eartheater", "protect"), ("Gengar", "cursedbody", "shadowball"),
                  ("Pelipper", "drizzle", "hydropump"), ("Scizor", "technician", "bulletpunch"),
                  ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
        def sheet(members):
            return "]".join("|".join((species, "", "", ability, move, "", "", "", "", "", "50", ""))
                            for species, ability, move in members)
        header = LOG.split("|turn|1\n")[0].replace("|poke|p2|Gengar, L50", "|poke|p2|Pelipper, L50").replace(
            "Incineroar", "Glimmora").replace("Rillaboom", "Incineroar").replace(
            "Arcanine", "Orthworm").replace("Milotic", "Gengar").replace(
            "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log = header + """|turn|1
|move|p2b: Gengar|Shadow Ball|p1b: Incineroar
|-damage|p1b: Incineroar|70/100
|move|p1b: Incineroar|Dragon Claw|p2b: Gengar
|-damage|p2b: Gengar|0 fnt
|faint|p2b: Gengar
|move|p1a: Glimmora|Mud Shot|p2a: Orthworm
|-damage|p2a: Orthworm|88/100
|-heal|p2a: Orthworm|100/100|[from] ability: Earth Eater
|turn|2
|move|p1a: Glimmora|Mud Shot|p2a: Orthworm
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            turn2 = result["turns"][1]["mechanics"]
            offered = next(a for a in turn2["action_evidence"]["actors"][0]["actions"] if a["move"] == "Mud Shot")
            self.assertNotEqual(offered["status"], "conditional")
            self.assertNotIn("mud_shot_included", turn2["joint_scenarios"].get("enumeration") or {})
            self.assertFalse(any(a.get("move") == "Mud Shot" for choice in turn2["joint_scenarios"].get("choices") or []
                                 for a in choice.get("your_actions") or []))
            counts = Counter()
            audit_one(log, counts)
            self.assertGreaterEqual(counts["tracked_unsupported_turns:mud_shot"], 1)
            self.assertEqual(counts["tracked_joint_included_turns:mud_shot"], 0)
            self.assertEqual(counts["prefix_checks_mismatch"], 0)
            changed = log.replace("|move|p1a: Glimmora|Mud Shot|p2a: Orthworm\n|win|Example One\n",
                                  "|move|p1a: Glimmora|Protect|p1a: Glimmora\n|win|Example One\n")
            from src.replay_review import review
            from src.review_mechanics import attach_mechanics
            parsed = review(changed, "p1")
            attach_mechanics(parsed, changed)
            self.assertEqual(parsed["turns"][1]["mechanics"]["action_evidence"], turn2["action_evidence"])
            self.assertEqual(parsed["turns"][1]["mechanics"]["joint_scenarios"], turn2["joint_scenarios"])

            reserve_second = [("Orthworm", "eartheater", "protect"), ("Milotic", "marvelscale", "protect"),
                              ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                              ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
            reserve_header = LOG.split("|turn|1\n")[0].replace("Incineroar", "Glimmora").replace("Rillaboom", "Incineroar").replace(
                "Arcanine", "Orthworm").replace(
                "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(reserve_second) + "\n|start\n")
            reserve_log = reserve_header + """|turn|1
|switch|p2a: Gengar|Gengar, L50|100/100
|move|p1b: Incineroar|Protect|p1b: Incineroar
|-singleturn|p1b: Incineroar|Protect
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|move|p1a: Glimmora|Mud Shot|p2a: Gengar
|-damage|p2a: Gengar|70/100
|-unboost|p2a: Gengar|spe|1
|turn|2
|move|p1a: Glimmora|Mud Shot|p2a: Gengar
|win|Example One
"""
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": reserve_log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            reserve_response = c.getresponse()
            self.assertEqual(reserve_response.status, 200)
            reserve_result = json.loads(reserve_response.read())
            reserve_turn = reserve_result["turns"][1]["mechanics"]
            reserve_shots = [a for a in reserve_turn["action_evidence"]["actors"][0]["actions"] if a["move"] == "Mud Shot"]
            self.assertTrue(reserve_shots)
            self.assertTrue(all(a["status"] != "conditional" for a in reserve_shots))
            self.assertNotIn("mud_shot_included", reserve_turn["joint_scenarios"].get("enumeration") or {})
            reserve_counts = Counter()
            audit_one(reserve_log, reserve_counts)
            self.assertGreaterEqual(reserve_counts["tracked_unsupported_turns:mud_shot"], 1)
            self.assertEqual(reserve_counts["prefix_checks_mismatch"], 0)
            self.assertFalse(any(a.get("move") == "Mud Shot" for choice in reserve_turn["joint_scenarios"].get("choices") or []
                                 for a in choice.get("your_actions") or []))

            unknown_second = [("Orthworm", "", "protect"), ("Gengar", "cursedbody", "shadowball"),
                              ("Pelipper", "drizzle", "hydropump"), ("Scizor", "technician", "bulletpunch"),
                              ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
            unknown_header = LOG.split("|turn|1\n")[0].replace("|poke|p2|Gengar, L50", "|poke|p2|Pelipper, L50").replace(
                "Incineroar", "Glimmora").replace("Rillaboom", "Incineroar").replace(
                "Arcanine", "Orthworm").replace("Milotic", "Gengar").replace(
                "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(unknown_second) + "\n|start\n")
            unknown_log = unknown_header + """|turn|1
|move|p2b: Gengar|Shadow Ball|p1b: Incineroar
|-damage|p1b: Incineroar|70/100
|move|p1b: Incineroar|Dragon Claw|p2b: Gengar
|-damage|p2b: Gengar|0 fnt
|faint|p2b: Gengar
|move|p1a: Glimmora|Mud Shot|p2a: Orthworm
|-damage|p2a: Orthworm|40/100
|turn|2
|move|p1a: Glimmora|Mud Shot|p2a: Orthworm
|win|Example One
"""
            unknown_counts = Counter()
            audit_one(unknown_log, unknown_counts)
            self.assertGreaterEqual(unknown_counts["tracked_conditional_turns:mud_shot"], 1)
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_mud_shot_reserve_air_balloon_reveal_before_switch(self):
        from collections import Counter
        from src.audit_replay_decisions import audit_one
        from src.replay_review import review
        from src.review_mechanics import attach_mechanics
        first = [("Glimmora", "toxicdebris", "mudshot,protect"), ("Incineroar", "blaze", "protect"),
                 ("Garchomp", "roughskin", "dragonclaw"), ("Rotom-Wash", "levitate", "hydropump"),
                 ("Gardevoir", "trace", "moonblast"), ("Talonflame", "flamebody", "protect")]
        second = [("Arcanine", "intimidate", "flamethrower"), ("Milotic", "marvelscale", "protect"),
                  ("Gengar", "cursedbody", "shadowball"), ("Scizor", "technician", "bulletpunch"),
                  ("Dragonite", "innerfocus", "dragonclaw"), ("Umbreon", "synchronize", "foulplay")]
        def sheet(members):
            return "]".join("|".join((species, "", "", ability, move, "", "", "", "", "", "50", ""))
                            for species, ability, move in members)
        header = LOG.split("|turn|1\n")[0].replace("Incineroar", "Glimmora").replace("Rillaboom", "Incineroar").replace(
            "|start\n", "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second) + "\n|start\n")
        log = header + """|turn|1
|-item|p2a: Arcanine|Air Balloon
|switch|p2a: Gengar|Gengar, L50|10/100
|move|p1a: Glimmora|Mud Shot|p2a: Gengar
|-damage|p2a: Gengar|5/100
|-unboost|p2a: Gengar|spe|1
|move|p1b: Incineroar|Protect|p1b: Incineroar
|-singleturn|p1b: Incineroar|Protect
|move|p2b: Milotic|Protect|p2b: Milotic
|-singleturn|p2b: Milotic|Protect
|turn|2
|move|p1a: Glimmora|Mud Shot|p2a: Gengar
|win|Example One
"""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
        try:
            c.request("POST", "/api/review", json.dumps({"format": "log", "content": log, "side": "p1"}),
                      {"Content-Type": "application/json"})
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            result = json.loads(response.read())
            for turn in result["turns"]:
                for event in turn["events"]:
                    if event.get("kind") == "public_reveal" and event.get("reveal_type") in ("item", "enditem"):
                        self.assertEqual(set(event), {"kind", "slot", "reveal_type"})
                        self.assertNotIn("item", event)
            turn1 = result["turns"][0]["mechanics"]
            self.assertTrue(turn1["joint_scenarios"].get("enumeration", {}).get("mud_shot_included"))
            turn2 = result["turns"][1]["mechanics"]
            shots = [a for a in turn2["action_evidence"]["actors"][0]["actions"] if a["move"] == "Mud Shot"]
            self.assertTrue(shots)
            self.assertTrue(all(a["status"] != "conditional" for a in shots))
            self.assertNotIn("mud_shot_included", turn2["joint_scenarios"].get("enumeration") or {})
            self.assertFalse(any(a.get("move") == "Mud Shot" for choice in turn2["joint_scenarios"].get("choices") or []
                                 for a in choice.get("your_actions") or []))
            if turn2["joint_scenarios"].get("available"):
                for choice in turn2["joint_scenarios"]["choices"]:
                    for resp in choice.get("responses") or []:
                        for row in resp.get("resolved_attacks") or []:
                            if "arcanine" in str(row.get("recipient_id", "")).lower():
                                self.fail("Air Balloon reserve must not receive modeled Mud Shot damage")
            counts = Counter()
            audit_one(log, counts)
            self.assertGreaterEqual(counts["tracked_unsupported_turns:mud_shot"], 1)
            self.assertEqual(counts["tracked_joint_included_turns:mud_shot"], 1)
            self.assertEqual(counts["prefix_checks_mismatch"], 0)
            changed = log.replace("|move|p1a: Glimmora|Mud Shot|p2a: Gengar\n|win|Example One\n",
                                  "|move|p1a: Glimmora|Protect|p1a: Glimmora\n|win|Example One\n")
            parsed = review(changed, "p1")
            attach_mechanics(parsed, changed)
            self.assertEqual(parsed["turns"][1]["mechanics"]["action_evidence"], turn2["action_evidence"])
            self.assertEqual(parsed["turns"][1]["mechanics"]["joint_scenarios"], turn2["joint_scenarios"])

            leftovers = log.replace("|-item|p2a: Arcanine|Air Balloon", "|-item|p2a: Arcanine|Leftovers")
            leftover_parsed = review(leftovers, "p1")
            attach_mechanics(leftover_parsed, leftovers)
            leftover_turn = leftover_parsed["turns"][1]["mechanics"]
            leftover_shot = next(a for a in leftover_turn["action_evidence"]["actors"][0]["actions"] if a["move"] == "Mud Shot")
            self.assertEqual(leftover_shot["status"], "conditional", leftover_shot.get("reasons"))
            self.assertTrue(leftover_turn["joint_scenarios"].get("enumeration", {}).get("mud_shot_included"))

            allied = log.replace("|-item|p2a: Arcanine|Air Balloon", "|-item|p1b: Incineroar|Air Balloon")
            allied_parsed = review(allied, "p1")
            attach_mechanics(allied_parsed, allied)
            allied_turn = allied_parsed["turns"][1]["mechanics"]
            allied_shot = next(a for a in allied_turn["action_evidence"]["actors"][0]["actions"] if a["move"] == "Mud Shot")
            self.assertEqual(allied_shot["status"], "conditional", allied_shot.get("reasons"))
            self.assertTrue(allied_turn["joint_scenarios"].get("enumeration", {}).get("mud_shot_included"))

            lost = log.replace("|switch|p2a: Gengar|Gengar, L50|10/100\n",
                               "|-enditem|p2a: Arcanine|Air Balloon\n|switch|p2a: Gengar|Gengar, L50|10/100\n")
            lost_parsed = review(lost, "p1")
            attach_mechanics(lost_parsed, lost)
            lost_turn = lost_parsed["turns"][1]["mechanics"]
            lost_shots = [a for a in lost_turn["action_evidence"]["actors"][0]["actions"] if a["move"] == "Mud Shot"]
            self.assertTrue(lost_shots)
            self.assertTrue(all(a["status"] != "conditional" for a in lost_shots))
            self.assertNotIn("mud_shot_included", lost_turn["joint_scenarios"].get("enumeration") or {})

            changed_item = log.replace("|switch|p2a: Gengar|Gengar, L50|10/100\n",
                                       "|-item|p2a: Arcanine|Leftovers\n|switch|p2a: Gengar|Gengar, L50|10/100\n")
            changed_parsed = review(changed_item, "p1")
            attach_mechanics(changed_parsed, changed_item)
            changed_turn = changed_parsed["turns"][1]["mechanics"]
            changed_shots = [a for a in changed_turn["action_evidence"]["actors"][0]["actions"] if a["move"] == "Mud Shot"]
            self.assertTrue(all(a["status"] != "conditional" for a in changed_shots))
            self.assertNotIn("mud_shot_included", changed_turn["joint_scenarios"].get("enumeration") or {})
        finally:
            c.close()
            server.shutdown()
            server.server_close()
            thread.join()

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_http_same_response_interval_evidence_is_additive_and_prefix_invariant(self):
        from collections import Counter
        from src.audit_replay_decisions import audit_one, validate_response_comparisons
        first=[("Incineroar","intimidate","fakeout,flamethrower,protect"),("Rillaboom","grassysurge","protect"),
               ("Garchomp","roughskin","dragonclaw"),("Rotom-Wash","levitate","hydropump"),
               ("Gardevoir","trace","moonblast"),("Talonflame","flamebody","protect")]
        second=[("Arcanine","intimidate","flamethrower,protect"),("Milotic","marvelscale","protect"),
                ("Gengar","cursedbody","shadowball"),("Scizor","technician","bulletpunch"),
                ("Dragonite","innerfocus","dragonclaw"),("Umbreon","synchronize","foulplay")]
        def sheet(members):
            return "]".join("|".join((species,"","",ability,move,"","","","","","50",""))
                            for species,ability,move in members)
        log=LOG.split("|turn|1\n")[0].replace("|100/100\n","|10/100\n").replace(
            "|start\n","|showteam|p1|"+sheet(first)+"\n|showteam|p2|"+sheet(second)+"\n|start\n")
        log += """|turn|1
|move|p1a: Incineroar|Fake Out|p2a: Arcanine
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|move|p2b: Milotic|Protect|p2b: Milotic
|turn|2
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|win|Example One
"""
        changed=log.replace("|move|p1a: Incineroar|Fake Out|p2a: Arcanine","|move|p1a: Incineroar|Flamethrower|p2b: Milotic").replace("|win|Example One","|win|Example Two")
        server=ThreadingHTTPServer(("127.0.0.1",0),handler(None,mechanics=True))
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        def post(content,side):
            c=HTTPConnection("127.0.0.1",server.server_port,timeout=15)
            try:
                c.request("POST","/api/review",json.dumps({"format":"log","content":content,"side":side}),{"Content-Type":"application/json"})
                response=c.getresponse();self.assertEqual(response.status,200)
                return json.loads(response.read())
            finally:
                c.close()
        try:
            for side in ("p1","p2"):
                result=post(log,side)
                joint=result["turns"][0]["mechanics"]["joint_scenarios"]
                self.assertTrue(joint["available"],joint.get("reason"))
                self.assertEqual(joint["perspective"],side)
                comparisons=validate_response_comparisons(joint)
                self.assertTrue(comparisons)
                self.assertLessEqual(len(comparisons),24)
                self.assertEqual(comparisons,post(changed,side)["turns"][0]["mechanics"]["joint_scenarios"]["same_response_comparisons"])
                self.assertTrue(all("minimum_gap" not in c["hp_exchange"] or c["hp_exchange"]["minimum_gap"]>0 for c in comparisons))
            counts=Counter();audit_one(log,counts)
            self.assertGreater(counts["joint_same_response_comparison_rows"],0)
            self.assertGreater(counts["joint_same_response_comparison_turns"],0)
            for metric in ("hp_exchange","ko_exchange"):
                self.assertEqual(sum(counts["joint_same_response_"+metric+":"+label] for label in
                   ("strict_separation","overlap_or_touch","unavailable")),counts["joint_same_response_comparison_rows"])
            self.assertEqual(counts["prefix_checks_mismatch"],0)
            self.assertNotIn("Example",str(counts))
        finally:
            server.shutdown();server.server_close();thread.join()


def demo_team():
    sets = [
        ("Incineroar @ Life Orb", "Intimidate", ["Fake Out", "Flare Blitz", "Protect", "Close Combat"]),
        ("Rillaboom", "Grassy Surge", ["Wood Hammer", "Protect", "Fake Out", "U-turn"]),
        ("Garchomp", "Rough Skin", ["Earthquake", "Protect", "Dragon Claw", "Rock Slide"]),
        ("Rotom-Wash", "Levitate", ["Hydro Pump", "Thunderbolt", "Protect", "Volt Switch"]),
        ("Gardevoir", "Trace", ["Moonblast", "Psychic", "Protect", "Dazzling Gleam"]),
        ("Talonflame", "Gale Wings", ["Brave Bird", "Flare Blitz", "Protect", "Tailwind"]),
    ]
    return "\n\n".join("\n".join([species, "Ability: " + ability,
        "EVs: 2 HP / 32 Atk / 32 Spe", "Adamant Nature"] + ["- " + move for move in moves])
        for species, ability, moves in sets)


@unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
class TeamIntegrationTests(unittest.TestCase):
    def test_preview_and_same_roster_replay(self):
        text = demo_team()
        self.assertEqual(len(validate_team(text)["team"]), 6)
        payload = {"format": "json", "content": json.dumps({"log": LOG}), "side": "p1"}
        base = analyze(payload, model_fixture())
        with_team = analyze({**payload, "team": text}, model_fixture())
        self.assertTrue(with_team["mechanics"]["team_matched"])
        first = with_team["turns"][0]["mechanics"]
        self.assertEqual(first["boards"][0]["imported_set"]["stats"]["atk"], 183)
        self.assertEqual(len(first["choices"][0]["options"]), 4)
        for t, ref in zip(with_team["turns"], base["turns"], strict=True):
            self.assertEqual(t["estimated_win_probability_at_start"], ref["estimated_win_probability_at_start"])
        with self.assertRaisesRegex(TeamImportError, "does not match"):
            analyze({**payload, "side": "p2", "team": text}, model_fixture())

    def test_paired_imported_build_variant_keeps_neutral_baseline_and_privacy(self):
        members = [("Arcanine", "Flamethrower"), ("Milotic", "Protect"),
                   ("Gengar", "Shadow Ball"), ("Scizor", "Bullet Punch"),
                   ("Dragonite", "Dragon Claw"), ("Umbreon", "Foul Play")]
        sheet = "]".join("|".join((species, "", "", "", move, "", "", "", "", "", "50", ""))
                         for species, move in members)
        log = LOG.replace("|start\n", "|showteam|p2|" + sheet + "\n|start\n")
        # These declared static items/abilities fit the narrowed imported-build
        # variant. Fake Out can be supported in the neutral scenario, but it
        # is deliberately excluded in the imported-build variant.
        team = demo_team().replace("Life Orb", "Expert Belt").replace("Close Combat", "High Horsepower", 1)
        payload = {"format": "log", "content": log, "side": "p1", "team": team}
        baseline = analyze({k: v for k, v in payload.items() if k != "team"}, model_fixture())
        first = analyze(payload, model_fixture(), mechanics=True)
        changed = analyze({**payload, "team": team.replace("2 HP / 32 Atk / 32 Spe", "16 HP / 32 Atk / 18 Spe", 1)},
                          model_fixture(), mechanics=True)
        first_mechanics = first["turns"][0]["mechanics"]
        changed_mechanics = changed["turns"][0]["mechanics"]
        neutral = first_mechanics["joint_scenarios"]
        mixed = first_mechanics["joint_imported_scenarios"]
        self.assertTrue(neutral["available"], neutral.get("reason"))
        self.assertTrue(mixed["available"], mixed.get("reason"))
        self.assertEqual(mixed["mode"], "replay-imported-vs-neutral-joint-v1")
        self.assertEqual(neutral, changed_mechanics["joint_scenarios"])
        self.assertTrue(changed_mechanics["joint_imported_scenarios"]["available"])
        own = next(m for m in mixed["roster"] if m["slot"] == "p1a")
        changed_own = next(m for m in changed_mechanics["joint_imported_scenarios"]["roster"] if m["slot"] == "p1a")
        self.assertEqual(own["build_source"], "matched imported")
        self.assertGreater(changed_own["max_hp"], own["max_hp"])
        self.assertTrue(all(m["build_source"] == "neutral opponent" for m in mixed["roster"] if m["side"] == "p2"))
        self.assertTrue(all("build" not in m for m in mixed["roster"]))
        self.assertFalse(any(a.get("move") == "Fake Out" for c in mixed["choices"] for a in c["your_actions"]))
        self.assertTrue(any(a.get("move") == "High Horsepower" for c in mixed["choices"] for a in c["your_actions"]))
        for result in (first, changed):
            result.pop("mechanics")
            for turn in result["turns"]:
                turn.pop("mechanics")
            self.assertEqual(result, baseline)

    def test_http_team_validation_and_error_privacy(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(model_fixture()))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        def post(path, body):
            c = HTTPConnection("127.0.0.1", server.server_port, timeout=15)
            try:
                c.request("POST", path, json.dumps(body), {"Content-Type": "application/json"})
                response = c.getresponse()
                return response.status, json.loads(response.read())
            finally:
                c.close()
        try:
            status, data = post("/api/team", {"team": demo_team()})
            self.assertEqual(status, 200)
            self.assertEqual(len(data["team"]), 6)
            status, data = post("/api/team", {"team": "secret arbitrary malformed export"})
            self.assertEqual(status, 400)
            self.assertNotIn("secret", data["error"])
            payload = {"format": "json", "content": json.dumps({"log": LOG}), "side": "p2", "team": demo_team()}
            status, data = post("/api/review", payload)
            self.assertEqual(status, 400)
            self.assertIn("does not match", data["error"])
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


class DynamicMechanicsTests(unittest.TestCase):
    def test_item_memory_and_entry_reset_without_changing_model_inputs(self):
        from src.replay_review import Timeline
        logs = [
            "|start|", "|switch|p1a: Private nickname|Sneasler, L50|100/100",
            "|switch|p2a: Opponent|Salamence, L50|100/100", "|turn|1",
            "|-enditem|p1a: Private nickname|White Herb", "|turn|2",
            "|switch|p1a: Other|Rillaboom, L50|100/100", "|turn|3",
            "|switch|p1a: Private nickname|Sneasler, L50|80/100", "|turn|4",
            "|-item|p1a: Private nickname|Sitrus Berry", "|turn|5",
            "|-enditem|p1a: Private nickname|Sitrus Berry",
            "|-endability|p1a: Private nickname|Unburden", "|turn|6", "|win|A",
        ]
        baseline, mechanics = Timeline("p1"), Timeline("p1", mechanics=True)
        for line in logs:
            baseline.feed(line)
            mechanics.feed(line)
        states = [t["start"]["p1a"]["observed"] for t in mechanics.turns]
        self.assertIsNone(states[0]["item"])
        self.assertEqual(states[1]["item"], "")
        self.assertTrue(states[1]["item_lost_this_entry"])
        self.assertIsNone(states[2]["item"])
        self.assertEqual(states[3]["item"], "")
        self.assertFalse(states[3]["item_lost_this_entry"])
        self.assertEqual(states[4]["item"], "Sitrus Berry")
        self.assertTrue(states[5]["ability_uncertain"])
        self.assertFalse(states[5]["item_lost_this_entry"])
        for a, b in zip(baseline.turns, mechanics.turns, strict=True):
            for key in ("start", "end"):
                self.assertEqual(a[key], {slot: {k: v for k, v in mon.items() if k != "observed"}
                                         for slot, mon in b[key].items()})
            self.assertEqual(a["start_context"], b["start_context"])
        self.assertNotIn("Private nickname", json.dumps(mechanics.turns))

    def test_move_snapshot_is_pre_action_and_damage_tags_remain_separate(self):
        from src.replay_review import Timeline
        timeline = Timeline("p1", mechanics=True)
        baseline = Timeline("p1")
        logs = [
            "|start|", "|switch|p1a: Player|Sneasler, L50|100/100",
            "|switch|p2a: Opponent|Arcanine-Hisui, L50|100/100",
            "|turn|1", "|-boost|p2a: Opponent|atk|1",
            "|move|p2a: Opponent|Extreme Speed|p1a: Player",
            "|-crit|p1a: Player", "|-damage|p1a: Player|35/100",
            "|-damage|p2a: Opponent|90/100|[from] item: Life Orb",
            "|turn|2", "|win|A",
        ]
        for line in logs:
            timeline.feed(line)
            baseline.feed(line)
        events = timeline.turns[0]["events"]
        move = next(e for e in events if e["kind"] == "move")
        self.assertEqual(move["target_slot"], "p1a")
        self.assertEqual(move["move_start"]["p1a"]["hp_fraction"], 1)
        self.assertEqual(move["move_start"]["p2a"]["boosts"]["atk"], 1)
        self.assertEqual(timeline.turns[0]["start"]["p2a"]["boosts"]["atk"], 0)
        self.assertEqual(move["move_start"]["p1a"]["observed"]["entry_turn"], 1)
        self.assertEqual(move["move_context"]["prior_move_counts"]["p2"], {})
        self.assertEqual([e["direct"] for e in events if e["kind"] == "damage"], [True, False])
        self.assertNotIn("move_start", next(e for e in baseline.turns[0]["events"] if e["kind"] == "move"))

    def test_mechanics_action_snapshot_limit_is_opt_in(self):
        from src.replay_review import Timeline
        from src.replay_parser import ParseError
        base, mechanics = Timeline("p1"), Timeline("p1", mechanics=True)
        lines = ["|start|", "|switch|p1a: A|Sneasler, L50|100/100",
                 "|switch|p2a: B|Arcanine-Hisui, L50|100/100", "|turn|1"]
        for line in lines:
            base.feed(line)
            mechanics.feed(line)
        for _ in range(24):
            line = "|move|p2a: B|Extreme Speed|p1a: A"
            base.feed(line)
            mechanics.feed(line)
        base.feed(line)
        with self.assertRaisesRegex(ParseError, "snapshot limit"):
            mechanics.feed(line)


class MechanicsContextTests(unittest.TestCase):
    @staticmethod
    def timeline():
        from src.review_mechanics import MechanicsTimeline
        t = MechanicsTimeline("p1")
        for line in ["|start|", "|switch|p1a: Private A|Dragonite, L50|100/100",
                     "|switch|p1b: Private B|Garchomp, L50|100/100",
                     "|switch|p2a: Opp|Salamence, L50|100/100"]:
            t.feed(line)
        return t

    def test_uninterrupted_opening_is_prefix_only(self):
        for change in (None, "|switch|p1a: New|Dragonite, L50|100/100",
                       "|-formechange|p2a: Opp|Salamence-Mega", "|swap|p1a: A|1",
                       "|-transform|p1a: A|p2a: Opp", "|-boost|p1a: A|unknown|1"):
            t = self.timeline()
            t.feed("|switch|p2b: Fourth|Talonflame, L50|100/100")
            t.feed("|-unboost|p1a: A|spa|2")
            t.feed("|-boost|p2a: Opp|spd|3")
            if change:
                t.feed(change)
            t.feed("|turn|1")
            self.assertEqual(t.turn["start_context"].get("uninterrupted_opening"), True if not change else None)
            t.feed("|switch|p1a: New|Dragonite, L50|100/100")
            t.feed("|turn|2")
            self.assertNotIn("uninterrupted_opening", t.turn["start_context"])
            if not change:
                self.assertTrue(t.turns[0]["start_context"]["uninterrupted_opening"])
                self.assertEqual(t.turns[0]["start"]["p1a"]["boosts"]["spa"], -2)
                self.assertEqual(t.turns[0]["start"]["p2a"]["boosts"]["spd"], 3)

    def test_exact_scoped_field_side_and_weather_lifetimes(self):
        t = self.timeline()
        t.feed("|-fieldstart|move: Trick Room")
        t.feed("|-sidestart|p1: Private player|move: Tailwind")
        t.feed("|-weather|RainDance")
        self.assertTrue(t.context()["mechanics_context_complete"])
        t.feed("|-fieldstart|move: Private effect")
        t.feed("|-sidestart|p1: Private player|move: Private side effect")
        t.feed("|-sidestart|p2: Private opponent|move: Private side effect")
        t.feed("|-weather|Private weather")
        t.feed("|turn|1")
        initial = t.turn["start_context"]
        self.assertEqual(initial["mechanics_context_gaps"],
                         ["untracked_weather", "untracked_field_effect", "untracked_side_effect"])
        # A mismatched end and another side's exact end cannot clear the effect.
        t.feed("|-fieldend|Other effect")
        t.feed("|-sideend|p1: Private player|move: Private side effect")
        self.assertEqual(t.context()["mechanics_context_gaps"], initial["mechanics_context_gaps"])
        t.feed("|-fieldend|Private effect")
        t.feed("|-sideend|p2: Private opponent|move: Private side effect")
        self.assertEqual(t.context()["mechanics_context_gaps"], ["untracked_weather"])
        t.feed("|-weather|none")
        t.feed("|turn|2")
        self.assertTrue(t.turn["start_context"]["mechanics_context_complete"])
        self.assertIn("Trick Room", t.turn["start_context"]["field_effects"])
        self.assertIn("Tailwind", t.turn["start_context"]["side_effects"]["p1"])
        self.assertFalse(initial["mechanics_context_complete"])
        self.assertNotIn("Private", json.dumps([t.turn["start_context"], initial]))

    def test_active_effect_follows_swap_and_clears_on_exit_or_exact_end(self):
        t = self.timeline()
        t.feed("|-start|p1a: Private A|Substitute")
        t.feed("|-start|p1a: Private A|confusion")
        t.feed("|swap|p1a: Private A|1")
        t.feed("|-end|p1b: Private A|confusion")
        t.feed("|switch|p1a: Private B|Gengar, L50|100/100")
        self.assertEqual(t.context()["mechanics_context_gaps"], ["untracked_active_effect"])
        t.feed("|switch|p1b: Private A|Heatran, L50|100/100|[from] Baton Pass")
        self.assertFalse(t.context()["mechanics_context_complete"])
        t.feed("|-end|p1b: Private A|Substitute")
        self.assertTrue(t.context()["mechanics_context_complete"])
        t.feed("|-start|p1b: Private A|Substitute")
        t.feed("|faint|p1b: Private A")
        self.assertTrue(t.context()["mechanics_context_complete"])

    def test_strict_preturn_and_before_move_snapshots(self):
        t = self.timeline()
        t.feed("|turn|1")
        t.feed("|move|p1a: Private A|Protect|p1a: Private A")
        t.feed("|-singleturn|p1a: Private A|Protect")
        t.feed("|move|p2a: Opp|Dragon Claw|p1a: Private A")
        t.feed("|-singlemove|p2a: Opp|Destiny Bond")
        t.feed("|turn|2")
        self.assertTrue(t.turns[0]["start_context"]["mechanics_context_complete"])
        self.assertTrue(t.turns[0]["events"][0]["move_context"]["mechanics_context_complete"])
        self.assertEqual(t.turns[0]["events"][1]["move_context"]["mechanics_context_gaps"],
                         ["untracked_action_effect"])
        self.assertFalse(t.turn["start_context"]["mechanics_context_complete"])
        t.feed("|move|p2a: Opp|Dragon Claw|p1a: Private A")
        self.assertFalse(t.turn["events"][0]["move_context"]["mechanics_context_complete"])
        self.assertTrue(t.context()["mechanics_context_complete"])
        t.feed("|turn|3")
        self.assertTrue(t.turn["start_context"]["mechanics_context_complete"])
        # Earlier snapshots remain immutable after later effects have ended.
        self.assertFalse(t.turns[1]["start_context"]["mechanics_context_complete"])

    def test_unknown_effect_limit_fails_closed(self):
        from src.replay_parser import ParseError
        t = self.timeline()
        for i in range(t.MAX_UNRESOLVED_EFFECTS):
            t.feed(f"|-fieldstart|effect-{i}")
        with self.assertRaisesRegex(ParseError, "effect limit"):
            t.feed("|-fieldstart|one-more")

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_unknown_effect_gates_conditionals_only_and_preserves_probability(self):
        log = LOG.replace("|turn|2\n", "|-sidestart|p2: Private opponent|Private mystery effect\n|turn|2\n")
        log = log.replace("|-damage|p1b: Rotom-Wash|52/100\n",
                          "|-damage|p1b: Rotom-Wash|52/100\n|-sideend|p2: Private opponent|Private mystery effect\n")
        payload = {"format": "log", "content": log, "side": "p1"}
        baseline = analyze(payload, model_fixture())
        result = analyze(payload, model_fixture(), mechanics=True)
        self.assertTrue(result.pop("mechanics")["available"])
        first, second, third = (t["mechanics"] for t in result["turns"][:3])
        self.assertIsNotNone(first["boards"][0]["speed"])
        self.assertTrue(all(b["speed"] is None for b in second["boards"]))
        self.assertTrue(all(p["speed_order"] == "unknown" for p in second["pairs"]))
        self.assertFalse(second["alternatives"]["available"])
        self.assertFalse(second["joint_scenarios"]["available"])
        for choice in second["choices"]:
            for option in choice["options"]:
                self.assertIsNone(option["priority_detail"]["effective"])
                self.assertTrue(all(target["damage"] is None for target in option["targets"]))
        incoming = next(r for r in second["incoming"] if r["move"] == "Shadow Ball")
        self.assertIn("unresolved recorded battle effect", incoming["unavailable"])
        self.assertFalse(incoming["scenarios"])
        self.assertEqual(incoming["observed_damage"]["after"], .52)
        self.assertIsNotNone(third["boards"][0]["speed"])
        self.assertNotIn("Private mystery effect", json.dumps(second))
        for turn in result["turns"]:
            turn.pop("mechanics")
        self.assertEqual(result, baseline)
