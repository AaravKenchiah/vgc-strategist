"""Synthetic paired smoke contract and real HTTP fallback/producer checks."""
import copy
from http.server import ThreadingHTTPServer
import os
import subprocess
import threading
import unittest
from unittest.mock import patch

from src.paired_deploy_smoke import (
    PAIRED_TURNS, check, paired_log, validate_paired_report, validate_scenarios,
)
from src.replay_review import review
from src.review_web import handler


def action(slot, move, target=None):
    return {"slot": slot, "actor_id": slot, "kind": "attack" if target else "protect",
            "move": move, **({"target_slot": target} if target else {})}


def scenario_fixture():
    responses = [
        {"opponent_choice_id": f"opp-{i}",
         "opponent_actions": [action("p2a", "Protect"), action("p2b", "Dragon Claw", target)],
         "hp_exchange": {"min": -10, "max": 25}, "ko_exchange": {"min": -1, "max": 1}}
        for i, target in enumerate(("p1a", "p1b"), 1)
    ]
    return {"turn": 3, "mechanics": {
        "action_evidence": {"available": True, "mode": "preturn-conditional-evidence", "actors": [
            {"slot": slot, "actions": [{"move": move, "source": "earlier observed", "status": "conditional"}
                                        for move in ("Dragon Claw", "Protect")]}
            for slot in ("p1a", "p2b")
        ]},
        "joint_scenarios": {"available": True, "mode": "replay-neutral-joint-v1", "choices": [
            {"your_actions": [action("p1a", "Dragon Claw", target), action("p1b", "Protect")],
             "responses": copy.deepcopy(responses)}
            for target in ("p2a", "p2b")
        ]}
    }}


class PairedScenarioTests(unittest.TestCase):
    def test_fixture_is_deterministic_and_completed(self):
        log = paired_log()
        self.assertEqual(log, paired_log())
        actual = review(log, "p1")
        self.assertEqual(actual["result"], "loss")
        self.assertEqual([t["turn"] for t in actual["turns"]], list(range(1, PAIRED_TURNS+1)))
        self.assertEqual(set(actual["turns"][2]["start"]), {"p1a", "p1b", "p2a", "p2b"})

    def test_contract_requires_exact_shared_response_and_prior_evidence(self):
        turn = scenario_fixture()
        self.assertEqual(validate_scenarios(turn), ([], 2))
        mutations = [
            lambda t: t["mechanics"]["action_evidence"]["actors"][0]["actions"][0].update(source="used this turn"),
            lambda t: t["mechanics"]["joint_scenarios"].update(available=False),
            lambda t: t["mechanics"]["joint_scenarios"]["choices"].pop(),
            lambda t: t["mechanics"]["joint_scenarios"]["choices"][1]["responses"][0]["opponent_actions"][1].update(target_slot="p1b"),
            lambda t: t["mechanics"]["joint_scenarios"]["choices"][1]["responses"][0]["hp_exchange"].update(min=999),
            lambda t: t["mechanics"]["joint_scenarios"]["choices"][1]["responses"][0].update(opponent_choice_id="different"),
            lambda t: t["mechanics"]["joint_scenarios"]["choices"][1]["your_actions"][0].update(target_slot="p2a"),
        ]
        for i, mutate in enumerate(mutations):
            with self.subTest(i=i):
                altered = copy.deepcopy(turn)
                mutate(altered)
                errors, shared = validate_scenarios(altered)
                self.assertTrue(errors)
                self.assertEqual(shared, 0)

    def test_global_fallback_requires_complete_timeline_and_disclosure(self):
        report = review(paired_log(), "p1")
        self.assertTrue(validate_paired_report(report, False, []))
        report["mechanics"] = {"available": False, "reason": "Synthetic fallback"}
        observations = []
        self.assertEqual(validate_paired_report(report, False, observations), [])
        self.assertIn("paired comparisons NOT verified", observations[0])
        self.assertTrue(validate_paired_report(report, True, []))
        report["turns"].pop()
        self.assertTrue(validate_paired_report(report, False, []))

    def test_http_disclosed_timeout_fallback(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        try:
            with patch("src.review_mechanics.run_calculator",
                       side_effect=subprocess.TimeoutExpired("synthetic", 12)):
                observations = []
                self.assertEqual(check(base, observations=observations), [])
                self.assertIn("paired comparisons NOT verified", observations[0])
                self.assertTrue(check(base, require_mechanics=True))
        finally:
            server.shutdown()
            server.server_close()
            thread.join()

    @unittest.skipUnless(os.environ.get("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_actual_mechanics_http_expected_scenarios(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            observations = []
            self.assertEqual(check(f"http://127.0.0.1:{server.server_port}", True, observations), [])
            self.assertEqual(len(observations), 2)
            self.assertTrue(all("shared" in o or "share" in o for o in observations))
        finally:
            server.shutdown()
            server.server_close()
            thread.join()
