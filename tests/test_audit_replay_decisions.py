"""Synthetic coverage and raw-log prefix tests; no private data required."""
from collections import Counter
from datetime import datetime,timezone
import hashlib
import os
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from src.audit_replay_decisions import GAMES_PER_FORMAT, deterministic_sample, count_turn, prefix_payload, prefix_check_targets, check_prefix, audit_one, action_reason
from src.collect_replays import TITLES
from test_replay_parser import fixture


def game(n,domain,series=None,day=25):
    return SimpleNamespace(battle_id=f"synthetic-{n}",replay_sha256=hashlib.sha256(str(n).encode()).hexdigest(),
                           uploaded_at=datetime(2026,12,day,tzinfo=timezone.utc),result="win",
                           format=TITLES[domain],series_id=series)


class DecisionAuditTests(unittest.TestCase):
    def test_deterministic_sample_uses_distinct_known_series(self):
        games=[game(i,"bo1") for i in range(20)]
        games += [game(100+i,"bo3",f"series-{i//2}") for i in range(30)]
        games += [game(999,"bo3"),game(998,"bo1","invalid-series")]
        a=deterministic_sample(games)
        b=deterministic_sample(list(reversed(games)))
        self.assertEqual(a,b)
        self.assertEqual(len(a["bo1"]),GAMES_PER_FORMAT)
        self.assertEqual(len({g.series_id for g in a["bo3"]}),GAMES_PER_FORMAT)
        self.assertNotIn(None,{g.series_id for g in a["bo3"]})

    def test_nonhistorical_record_refuses_sampling(self):
        with self.assertRaisesRegex(ValueError,"nonhistorical"):
            deterministic_sample([game(1,"bo1",day=26)])

    def test_raw_prefix_omits_current_future_actions_and_outcome(self):
        log=fixture().replace("Reg M-B","Reg M-D (Bo3)")
        altered=log.replace("|turn|2","|turn|2\n|move|p1a: Gamma|New Test Move|p2a: Iota")
        altered=altered.replace("|win|Player One","|win|Player Two")
        a=prefix_payload(log,"p1",2)
        b=prefix_payload(altered,"p1",2)
        self.assertEqual(a,b)
        self.assertEqual([t["turn"] for t in a["turns"]],[1,2])
        self.assertEqual(a["turns"][-1]["events"],[])
        self.assertTrue(a["turns"][0]["events"])
        self.assertNotIn("result",a)

    def test_prefix_targets_cover_every_available_pair_and_middle(self):
        turns=[{"turn": i+1,"mechanics":{"joint_scenarios":{"available": i in (0,2,4)}}}
               for i in range(5)]
        self.assertEqual([t["turn"] for t in prefix_check_targets(turns)], [1,3,5])
        turns[2]["mechanics"]["joint_scenarios"]["available"]=False
        self.assertEqual([t["turn"] for t in prefix_check_targets(turns)], [1,3,5])
        self.assertEqual(prefix_check_targets([]), [])

    def test_additional_sensitivity_prefix_when_middle_and_pairs_unavailable(self):
        turns=[{"turn":i+1,"mechanics":{"joint_scenarios":{"available":False},
                     "opponent_build_sensitivity":{"available":i in (0,4)}}} for i in range(5)]
        self.assertEqual([t["turn"] for t in prefix_check_targets(turns)],[1,3])
        turns[2]["mechanics"]["opponent_build_sensitivity"]["available"]=True
        self.assertEqual([t["turn"] for t in prefix_check_targets(turns)],[3])

    def test_sensitivity_counts_only_aggregate_shape(self):
        row={"action_evidence":{"available":True,"mode":"preturn-conditional-evidence","actors":[]},
             "joint_scenarios":{"available":False,"mode":"replay-neutral-joint-v1"},
             "opponent_build_sensitivity":{"available":True,"mode":"opponent-build-sensitivity-v1",
                  "comparisons":[{"profiles":[{}, {}, {}],"attacker_species":"private marker"}]}}
        counts=Counter()
        count_turn(row,counts)
        self.assertEqual(counts["sensitivity_available_turns"],1)
        self.assertEqual(counts["sensitivity_comparisons"],1)
        self.assertNotIn("private marker",str(counts))
        row["opponent_build_sensitivity"]["comparisons"][0]["profiles"].pop()
        with self.assertRaisesRegex(ValueError,"incomplete sensitivity"):
            count_turn(row,Counter())

    @patch("src.audit_replay_decisions.run_calculator")
    @patch("src.audit_replay_decisions.prefix_payload")
    def test_available_prefix_match_and_mismatch_counts(self, build, calculate):
        selected={"turn":1,"mechanics":{"action_evidence":{"available":True},
                                        "joint_scenarios":{"available":True}}}
        build.return_value={"turns":[{"turn":1}]}
        calculate.return_value=[{"turn":1, **selected["mechanics"]}]
        counts=Counter()
        check_prefix("synthetic",selected,counts)
        self.assertEqual(counts["prefix_checks_joint_attempted"],1)
        self.assertEqual(counts["prefix_checks_joint_available"],1)
        calculate.return_value=[{"turn":1,"action_evidence":{"available":True},
                                 "joint_scenarios":{"available":False}}]
        check_prefix("synthetic",selected,counts)
        self.assertEqual(counts["prefix_checks_mismatch"],1)
        self.assertEqual(counts["prefix_checks_joint_attempted"],2)
        self.assertEqual(counts["prefix_checks_joint_available"],1)

    def test_aggregate_counts_and_unknown_reasons_do_not_echo(self):
        row={"action_evidence":{"available":True,"mode":"preturn-conditional-evidence","actors":[
              {"actions":[{"status":"conditional","kind":"attack","source":"team sheet"},
                          {"status":"blocked","kind":"protect","source":"earlier observed",
                           "reasons":["Reported active Assault Vest prevents selecting Protect.",
                                      "PP and current selectable move list are not reconstructed.",
                                      "unrecognized private payload marker"]}],
               "unsupported_moves":[{}],"reserve_evidence":[{}]}]},
             "joint_scenarios":{"available":False,"mode":"replay-neutral-joint-v1",
                                "reason":"unrecognized private payload marker"}}
        counts=Counter()
        count_turn(row,counts)
        self.assertEqual(counts["integrated_turns"],1)
        self.assertEqual(counts["evidence_available_turns"],1)
        self.assertEqual(counts["joint_available_turns"],0)
        self.assertEqual(counts["action_status:conditional"],1)
        self.assertEqual(counts["conditional_action_kind:attack"],1)
        self.assertEqual(counts["withheld_action_reason:assault_vest_blocks_protect"],1)
        self.assertEqual(counts["withheld_action_reason:other_or_unclassified"],1)
        self.assertEqual(counts["joint_unavailable:other_engine_decline"],1)
        self.assertNotIn("private payload",str(counts))

    def test_switch_unavailable_reason_classified(self):
        counts=Counter()
        count_turn({"action_evidence":{"available":True,"mode":"preturn-conditional-evidence","actors":[]},"joint_scenarios":{"available":False,"mode":"replay-neutral-joint-v1",
            "reason":"At least one living active Pokémon has no supported conditional direct attack, Protect or verified reserve switch."}},counts)
        self.assertEqual(counts["joint_unavailable:actor_has_no_supported_action"],1)

    def test_tailwind_included_turn_counts_once_and_support_names_closed(self):
        tailwind={"kind":"support","move":"Tailwind","status":"conditional","source":"team sheet"}
        row={"action_evidence":{"available":True,"mode":"preturn-conditional-evidence","actors":[
                 {"actions":[tailwind,{"kind":"support","move":"private marker","status":"conditional"}],
                  "unsupported_moves":[],"reserve_evidence":[]}]},
             "joint_scenarios":{"available":True,"mode":"replay-neutral-joint-v1",
                  "enumeration":{"own_included":2,"opponent_included":1,"omitted_own":0,"omitted_opponent":0},
                  "choices":[{"your_actions":[tailwind],"responses":[{"opponent_actions":[tailwind],"dynamic_order":True}]},
                             {"your_actions":[tailwind],"responses":[]}]}}
        counts=Counter()
        count_turn(row,counts)
        self.assertEqual(counts["joint_tailwind_included_turns"],1)
        self.assertEqual(counts["joint_dynamic_order_turns"],1)
        self.assertEqual(counts["conditional_support:Tailwind"],1)
        self.assertNotIn("private marker",str(counts))

    def test_tracked_capability_turns_are_distinct_closed_counts(self):
        weather={"kind":"attack","move":"Weather Ball","status":"conditional","source":"team sheet"}
        guard={"kind":"support","move":"Wide Guard","status":"conditional","source":"earlier observed"}
        opposing_guard={"kind":"support","move":"Quick Guard","status":"conditional","source":"earlier observed"}
        refused={"kind":"attack","move":"Weather Ball","status":"unsupported","reasons":[
            "Weather Ball requires a verified pre-turn ordinary Champions weather state.",
            "Neutral Weather Ball requires the pinned move metadata and ordinary priority.",
            "Neutral Private species marker requires the pinned move metadata and ordinary priority."
        ]}
        row={"action_evidence":{"available":True,"mode":"preturn-conditional-evidence","actors":[
              {"actions":[weather,weather,guard,refused,{**guard,"status":"blocked"}, {"kind":"attack","move":"Private marker","status":"conditional"}, {"kind":["Private marker"],"move":{"Private marker":1},"status":"unsupported","reasons":[["Private marker"]]}],
               "unsupported_moves":[{"move":"Quick Guard"},{"move":"Private marker"},{"move":["Private marker"]}],"reserve_evidence":[]},
              {"actions":[opposing_guard,opposing_guard],"unsupported_moves":[],"reserve_evidence":[]}]},
             "joint_scenarios":{"available":True,"mode":"replay-neutral-joint-v1",
               "enumeration":{"own_included":2,"opponent_included":1,"omitted_own":3,"omitted_opponent":0},
               "choices":[{"your_actions":[guard],"responses":[{"opponent_actions":[opposing_guard]}]},
                          {"your_actions":[guard],"responses":[{"opponent_actions":[opposing_guard,{"kind":"attack","move":"Private marker"},{"kind":[],"move":["Private marker"]}]}]}]}}
        counts=Counter()
        count_turn(row,counts,start_context={"field_effects":["Gravity","Private marker"]})
        self.assertEqual(counts["tracked_conditional_turns:weather_ball"],1)
        self.assertEqual(counts["tracked_conditional_turns:wide_guard"],1)
        self.assertEqual(counts["tracked_conditional_turns:quick_guard"],1)
        self.assertEqual(counts["tracked_withheld_turns:weather_ball"],1)
        self.assertEqual(counts["tracked_withheld_turns:quick_guard"],1)
        self.assertEqual(counts["tracked_blocked_turns:wide_guard"],1)
        self.assertEqual(counts["tracked_unsupported_turns:weather_ball"],1)
        self.assertEqual(counts["tracked_unsupported_turns:quick_guard"],1)
        self.assertEqual(counts["tracked_blocked_turns:weather_ball"],0)
        self.assertEqual(counts["tracked_joint_included_turns:wide_guard"],1)
        self.assertEqual(counts["tracked_joint_included_turns:quick_guard"],1)
        self.assertEqual(counts["tracked_joint_included_turns:weather_ball"],0)
        self.assertEqual(counts["withheld_action_reason:unsupported_weather_ball_context"],1)
        self.assertEqual(counts["withheld_action_reason:uncertain_neutral_move_metadata_or_priority"],1)
        self.assertEqual(counts["withheld_action_reason:other_or_unclassified"],2)
        self.assertEqual(counts["recorded_gravity_turns"],1)
        self.assertEqual(counts["recorded_gravity_joint_available_turns"],1)
        self.assertNotIn("Private",str(counts))
        actions=row["action_evidence"]["actors"][0]["actions"]
        row["action_evidence"]["actors"][0]["actions"]=[a for a in actions if a != guard]
        with self.assertRaisesRegex(ValueError,"no conditional pre-turn evidence"):
            count_turn(row,Counter())
        row["action_evidence"]["actors"][0]["actions"]=actions
        row["joint_scenarios"]={"available":False,"mode":"replay-neutral-joint-v1",
                               "reason":"Scenario exceeded state budget; no partial results."}
        count_turn(row,counts,start_context={"field_effects":["Gravity"]})
        self.assertEqual(counts["recorded_gravity_turns"],2)
        self.assertEqual(counts["recorded_gravity_joint_available_turns"],1)
        self.assertEqual(counts["joint_unavailable:scenario_budget"],1)
        row["joint_scenarios"]["reason"]=["Private marker"]
        row["action_evidence"]["available"]=False
        row["action_evidence"]["reason"]={"Private marker":1}
        count_turn(row,counts)
        self.assertEqual(counts["joint_unavailable:other_engine_decline"],1)
        self.assertEqual(counts["evidence_unavailable:other"],1)
        self.assertNotIn("Private",str(counts))

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_production_audit_counts_fixed_synthetic_weather_and_gravity(self):
        # Fully synthetic log; use the real parser + mechanics adapter + prefix
        # audit, not the private historical selector or collection.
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
               "|player|p1|Synthetic privacy marker A\n|player|p2|Synthetic privacy marker B\n|clearpoke\n"
               + "".join(f"|poke|{side}|{species}, L50\n" for side, members in (("p1", first), ("p2", second)) for species, _ in members)
               + "|showteam|p1|" + sheet(first) + "\n|showteam|p2|" + sheet(second)
               + "\n|start\n|switch|p1a: Clefable|Clefable, L50|100/100\n"
               "|switch|p1b: Pelipper|Pelipper, L50|100/100\n"
               "|switch|p2a: Gengar|Gengar, L50|100/100\n"
               "|switch|p2b: Milotic|Milotic, L50|100/100\n")
        log += """|turn|1
|move|p1a: Clefable|Gravity
|-fieldstart|move: Gravity
|-weather|RainDance
|turn|2
|move|p1b: Pelipper|Weather Ball|p2a: Gengar
|-damage|p2a: Gengar|80/100
|-fieldend|move: Gravity
|-weather|Hail
|turn|3
|move|p1b: Pelipper|Weather Ball|p2a: Gengar
|win|Synthetic privacy marker A
"""
        counts=Counter()
        audit_one(log,counts)
        self.assertEqual(counts["reviewed_turns"],3)
        self.assertEqual(counts["integrated_turns"],3)
        self.assertEqual(counts["joint_available_turns"],2)
        self.assertEqual(counts["tracked_conditional_turns:weather_ball"],2)
        self.assertEqual(counts["tracked_withheld_turns:weather_ball"],1)
        self.assertEqual(counts["tracked_unsupported_turns:weather_ball"],1)
        self.assertEqual(counts["tracked_blocked_turns:weather_ball"],0)
        self.assertEqual(counts["tracked_joint_included_turns:weather_ball"],2)
        self.assertEqual(counts["recorded_gravity_turns"],1)
        self.assertEqual(counts["recorded_gravity_joint_available_turns"],1)
        self.assertEqual(counts["withheld_action_reason:unsupported_weather_ball_context"],2)
        self.assertEqual(counts["joint_unavailable:actor_has_no_supported_action"],1)
        self.assertEqual(counts["prefix_checks_joint_available"],2)
        self.assertEqual(counts["prefix_checks_mismatch"],0)
        self.assertEqual(counts["prefix_checks_unavailable"],0)
        self.assertNotIn("Synthetic privacy marker",str(counts))
        self.assertNotIn("Pelipper",str(counts))
        self.assertNotIn("Gengar",str(counts))

    def test_malformed_unsupported_entry_preserves_legacy_count_and_shapes_refuse_generically(self):
        row={"action_evidence":{"available":True,"mode":"preturn-conditional-evidence","actors":[
                {"actions":[],"unsupported_moves":["SYNTHETIC_MALFORMED"],"reserve_evidence":[]}]},
             "joint_scenarios":{"available":False,"mode":"replay-neutral-joint-v1"}}
        counts=Counter()
        count_turn(row,counts)
        self.assertEqual(counts["unsupported_move_instances"],1)
        self.assertFalse(any(k.startswith("tracked_") for k in counts))
        self.assertNotIn("SYNTHETIC_MALFORMED",str(counts))
        for bad in ({"actors":["SYNTHETIC_MALFORMED"]},
                    {"actors":[{"actions":["SYNTHETIC_MALFORMED"],"unsupported_moves":[],"reserve_evidence":[]}]},
                    {"actors":[{"actions":[],"unsupported_moves":"SYNTHETIC_MALFORMED","reserve_evidence":[]}]}):
            r={**row,"action_evidence":{**row["action_evidence"],**bad}}
            with self.assertRaisesRegex(ValueError,"invalid decision audit shape") as error:
                count_turn(r,Counter())
            self.assertNotIn("SYNTHETIC_MALFORMED",str(error.exception))
        joint={"available":True,"mode":"replay-neutral-joint-v1",
               "enumeration":{"own_included":1,"opponent_included":1,"omitted_own":0,"omitted_opponent":0}}
        for bad in (["SYNTHETIC_MALFORMED"],
                    [{}], [{"your_actions":[],"responses":[{}]}],
                    [{"your_actions":["SYNTHETIC_MALFORMED"],"responses":[]}],
                    [{"your_actions":[],"responses":["SYNTHETIC_MALFORMED"]}],
                    [{"your_actions":[],"responses":[{"opponent_actions":["SYNTHETIC_MALFORMED"]}]}]):
            r={**row,"joint_scenarios":{**joint,"choices":bad}}
            with self.assertRaisesRegex(ValueError,"invalid decision audit shape") as error:
                count_turn(r,Counter())
            self.assertNotIn("SYNTHETIC_MALFORMED",str(error.exception))
        self.assertEqual(action_reason("Neutral weatherball requires the pinned move metadata and ordinary priority."),
                         "uncertain_neutral_move_metadata_or_priority")
        self.assertEqual(action_reason("Neutral SYNTHETIC_MALFORMED requires the pinned move metadata and ordinary priority."),
                         "other_or_unclassified")

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_production_audit_counts_packed_helping_hand_withheld_after_partner_faint(self):
        first=[("Clefable","helpinghand"),("Pelipper","protect"),("Incineroar","fakeout"),
               ("Gardevoir","moonblast"),("Rillaboom","protect"),("Talonflame","protect")]
        second=[("Gengar","shadowball"),("Milotic","protect"),("Salamence","dragonclaw"),
                ("Scizor","bulletpunch"),("Dragonite","dragonclaw"),("Umbreon","foulplay")]
        def sheet(members):
            return "]".join("|".join((species,"","","",move,"","","","","","50","")) for species,move in members)
        log=("|gametype|doubles\n|tier|[Gen 9 Champions] VGC 2026 Reg M-D (Bo3)\n"
             "|player|p1|Synthetic privacy marker A\n|player|p2|Synthetic privacy marker B\n|clearpoke\n"
             + "".join(f"|poke|{side}|{species}, L50\n" for side,members in (("p1",first),("p2",second)) for species,_ in members)
             + "|showteam|p1|"+sheet(first)+"\n|showteam|p2|"+sheet(second)
             + "\n|start\n|switch|p1a: Clefable|Clefable, L50|100/100\n"
             "|switch|p1b: Pelipper|Pelipper, L50|100/100\n"
             "|switch|p2a: Gengar|Gengar, L50|100/100\n"
             "|switch|p2b: Milotic|Milotic, L50|100/100\n")
        log += """|turn|1
|move|p1a: Clefable|Helping Hand|p1b: Pelipper
|move|p2a: Gengar|Shadow Ball|p1b: Pelipper
|-damage|p1b: Pelipper|0 fnt
|faint|p1b: Pelipper
|turn|2
|move|p2a: Gengar|Shadow Ball|p1a: Clefable
|win|Synthetic privacy marker B
"""
        counts=Counter()
        audit_one(log,counts)
        self.assertEqual(counts["integrated_turns"],2)
        self.assertEqual(counts["tracked_conditional_turns:helping_hand"],1)
        self.assertEqual(counts["tracked_withheld_turns:helping_hand"],1)
        self.assertEqual(counts["tracked_unsupported_turns:helping_hand"],1)
        self.assertEqual(counts["tracked_blocked_turns:helping_hand"],0)
        self.assertNotIn("Synthetic privacy marker",str(counts))

    def test_joint_result_requires_evidence_and_counts_profiles(self):
        result={"action_evidence":{"available":True,"mode":"preturn-conditional-evidence","actors":[]},
                "joint_scenarios":{"available":True,"mode":"replay-neutral-joint-v1",
                    "enumeration":{"own_included":2,"opponent_included":1,"omitted_own":3,"omitted_opponent":4}}}
        counts=Counter()
        count_turn(result,counts)
        self.assertEqual(counts["joint_included_own_profiles"],2)
        self.assertEqual(counts["joint_omitted_opponent_profiles"],4)
        result["action_evidence"]["available"]=False
        with self.assertRaisesRegex(ValueError,"without evidence"):
            count_turn(result,Counter())


if __name__=="__main__":
    unittest.main()
