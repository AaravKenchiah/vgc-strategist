"""Synthetic coverage and raw-log prefix tests; no private data required."""
from collections import Counter
from pathlib import Path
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

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires pinned calculator")
    def test_public_example_counts_each_perspective_separately(self):
        log=(Path(__file__).resolve().parents[1]/"web/public-demo.log").read_text()
        for side, turns, rows, retarget in (("p1",3,11,3),("p2",5,34,1)):
            counts=Counter()
            audit_one(log,counts,perspective=side)
            self.assertEqual(counts["joint_unavailable:scenario_budget"],0)
            self.assertEqual(counts["joint_budget_stage:selection_bound"],0)
            self.assertEqual(counts["reviewed_turns"],6)
            self.assertEqual(counts["integrated_turns"],6)
            self.assertEqual(counts["joint_same_response_comparison_turns"],turns)
            self.assertEqual(counts["joint_same_response_comparison_rows"],rows)
            self.assertEqual(counts["joint_same_response_retarget_turns"],retarget)
            self.assertEqual(counts["tracked_retarget_turns:fake_out"],int(side=="p1"))
            self.assertEqual(counts["joint_unavailable:actor_has_no_supported_action"],1)
            self.assertEqual(counts["prefix_checks_joint_available"],turns)
            self.assertEqual(counts["prefix_checks_matched"],counts["prefix_checks_attempted"])
            self.assertNotIn("Example One",str(counts))

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires pinned calculator")
    def test_public_turn_five_protect_budget_without_suffix(self):
        from src.audit_replay_decisions import review, attach_mechanics
        log=(Path(__file__).resolve().parents[1]/"web/public-demo.log").read_text()
        for side,own,other in (("p1",1,24),("p2",24,1)):
            report=review(log,side)
            attach_mechanics(report,log)
            turn=report["turns"][4]
            joint=turn["mechanics"]["joint_scenarios"]
            self.assertEqual(turn["turn"],5)
            if side=="p1":
                self.assertFalse(joint["available"])
                self.assertEqual(joint["choices"],[])
                self.assertEqual(joint["enumeration"],dict(own_total=own,opponent_total=other,
                    own_included=0,opponent_included=0,omitted_own=own,omitted_opponent=other))
            else:
                self.assertTrue(joint["available"],joint.get("reason"))
                self.assertEqual(joint["enumeration"],dict(own_total=own,opponent_total=other,
                    own_included=2,opponent_included=1,omitted_own=22,omitted_opponent=0,
                    budget_fallback="bounded_diverse"))
                self.assertEqual(joint["transitions"],16996)
                self.assertEqual([c["choice_id"] for c in joint["choices"]],["p2-choice-20","p2-choice-22"])
                self.assertEqual([c["responses"][0]["distinct_hp_outcomes"] for c in joint["choices"]],[3888,612])
            counts=Counter()
            count_turn(turn["mechanics"],counts)
            check_prefix(log,turn,counts,perspective=side)
            self.assertEqual(counts["prefix_checks_matched"],1)
            self.assertEqual(counts["joint_budget_stage:selection_bound"],0)
            self.assertEqual(counts["joint_unavailable:fewer_than_two_own_choices"],int(side=="p1"))

        # A smaller opening hit leaves more distinct HP branches. Keep the
        # original preflight refusal and verify it independently of the suffix.
        altered=log.replace("|turn|5", "|-unboost|p2a: Arcanine|spa|1\n|turn|5")
        report=review(altered,"p2")
        attach_mechanics(report,altered)
        turn=report["turns"][4]
        counts=Counter()
        count_turn(turn["mechanics"],counts)
        check_prefix(altered,turn,counts,perspective="p2")
        self.assertEqual(counts["prefix_checks_matched"],1)
        self.assertEqual(counts["joint_budget_stage:selection_bound"],1)
        self.assertEqual(turn["mechanics"]["joint_scenarios"]["choices"],[])

    def test_budget_stages_are_exact_closed_subcounts(self):
        for reason,stage in (
            ("Conditional damage branches exceed the bounded per-turn scenario budget; no partial result.","selection_bound"),
            ("Too many paired profiles; narrow the supplied choices.","profile_pairs"),
            ("Scenario exceeded transition budget; no partial results.","engine_transitions"),
            ("Scenario exceeded state budget; no partial results.","intermediate_states"),
            ("Scenario exceeded final state budget; no partial results.","final_states"),
            ("Conditional scenario exceeded the replay transition cap; no partial result.","replay_transitions"),
            ("Scenario exceeded state budget; no partial results. PRIVATE",None)):
            counts=Counter()
            count_turn({"action_evidence":{"available":True,"mode":"preturn-conditional-evidence","actors":[]},
                        "joint_scenarios":{"available":False,"mode":"replay-neutral-joint-v1","reason":reason}},counts)
            self.assertEqual(counts["joint_unavailable:scenario_budget"],int(stage is not None))
            self.assertEqual({k:v for k,v in counts.items() if k.startswith("joint_budget_stage:")},
                             {"joint_budget_stage:"+stage:1} if stage else {})
            self.assertNotIn("PRIVATE",str(counts))

    def test_special_withholding_uses_only_exact_aliases(self):
        actor={"actions":[{"kind":"attack","move":m,"status":"blocked"}
                          for m in ("Aura Sphere","aurasphere","dragonpulse","Dragon Pulse private")],
               "unsupported_moves":[{"move":"dragonpulse"},{"move":"Aura-Sphere"}],"reserve_evidence":[]}
        counts=Counter()
        count_turn({"action_evidence":{"available":True,"mode":"preturn-conditional-evidence","actors":[actor]},
                    "joint_scenarios":{"available":False,"mode":"replay-neutral-joint-v1"}},counts)
        self.assertEqual(counts["tracked_blocked_turns:aura_sphere"],1)
        self.assertEqual(counts["tracked_withheld_turns:dragon_pulse"],1)
        self.assertEqual(counts["tracked_unsupported_turns:dragon_pulse"],1)
        self.assertEqual(counts["tracked_unsupported_turns:aura_sphere"],0)
        self.assertNotIn("private",str(counts))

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

    def test_same_response_interval_audit_checks_alignment_and_keeps_only_closed_counts(self):
        from copy import deepcopy
        def action(slot, move, target=None):
            value={"kind":"attack" if target else "protect","slot":slot,"actor_id":slot,"move":move,"effective_priority":0 if target else 4}
            value.update({"target_slot":target} if target else {"success_outcomes":[True,False]})
            return value
        opp=[action("p2a","Dragon Claw","p1a")]
        def response(lo,hi,klo,khi):
            return {"opponent_choice_id":"PRIVATE_RESPONSE","opponent_actions":deepcopy(opp),
                    "hp_exchange":{"min":lo,"max":hi},"ko_exchange":{"min":klo,"max":khi}}
        choices=[{"choice_id":"PRIVATE_A","your_actions":[action("p1a","Dragon Claw","p2a")],"responses":[response(-10,-5,0,1)]},
                 {"choice_id":"PRIVATE_B","your_actions":[action("p1a","Protect")],"responses":[response(-4,2,1,2)]}]
        comparison={"first_choice_id":"PRIVATE_A","second_choice_id":"PRIVATE_B","opponent_choice_id":"PRIVATE_RESPONSE",
                    "hp_exchange":{"relation":"second_strictly_higher","minimum_gap":1},"ko_exchange":{"relation":"overlap_or_touch"}}
        row={"action_evidence":{"available":True,"mode":"preturn-conditional-evidence","actors":[]},
             "joint_scenarios":{"available":True,"mode":"replay-neutral-joint-v1","perspective":"p1",
                 "enumeration":{"own_included":2,"opponent_included":1,"omitted_own":0,"omitted_opponent":0},
                 "choices":choices,"same_response_comparisons":[comparison]}}
        counts=Counter()
        count_turn(row,counts)
        self.assertEqual(counts["integrated_turns"],1)
        self.assertEqual(counts["joint_same_response_comparison_turns"],1)
        self.assertEqual(counts["joint_same_response_comparison_rows"],1)
        self.assertEqual(counts["joint_same_response_hp_exchange:strict_separation"],1)
        self.assertEqual(counts["joint_same_response_ko_exchange:overlap_or_touch"],1)
        self.assertNotIn("PRIVATE",str(counts))
        self.assertEqual(counts["joint_same_response_retarget_turns"],0)
        changed=deepcopy(row)
        left,right=changed["joint_scenarios"]["choices"]
        for choice in (left,right):
            choice["responses"][0]["opponent_actions"].append(action("p2b","Protect"))
        right["your_actions"]=[action("p1a","Dragon Claw","p2b")]
        left["your_actions"].append(action("p1b","Protect"))
        right["your_actions"].append(action("p1b","Dragon Claw","p2a"))
        counts=Counter()
        count_turn(changed,counts)
        self.assertEqual(counts["joint_same_response_retarget_turns"],0)
        right["your_actions"][1]=action("p1b","Protect")
        count_turn(changed,counts)
        self.assertEqual(counts["joint_same_response_retarget_turns"],1)
        self.assertNotIn("Dragon Claw",str(counts))
        self.assertNotIn("PRIVATE",str(counts))
        non_catalog=deepcopy(row)
        for c in non_catalog["joint_scenarios"]["choices"]:
            c["responses"][0]["opponent_actions"]=[{"kind":"attack","slot":"p2a","actor_id":"p2a","move":"NON_CATALOG_SYNTHETIC"}]
        with self.assertRaisesRegex(ValueError,"invalid same-response comparison shape"):
            count_turn(non_catalog,Counter())
        absent=deepcopy(row)
        for c in absent["joint_scenarios"]["choices"]:
            c["responses"][0]["opponent_actions"][0]["target_slot"]="p1b"
        with self.assertRaisesRegex(ValueError,"invalid same-response comparison shape"):
            count_turn(absent,Counter())
        other_board=deepcopy(row)
        for c in other_board["joint_scenarios"]["choices"]:
            c["responses"][0]["opponent_actions"][0]["actor_id"]="p1a"
        with self.assertRaisesRegex(ValueError,"invalid same-response comparison shape"):
            count_turn(other_board,Counter())
        incomplete_spread=deepcopy(row)
        joint=incomplete_spread["joint_scenarios"]
        joint["choices"][0]["your_actions"]=[{"kind":"attack","slot":"p1a","actor_id":"p1a","move":"Icy Wind",
            "effective_priority":0,"target_slots":["p2a"],"conditional_speed_drop_on_positive_hit":1}]
        for c in joint["choices"]:
            c["responses"][0]["opponent_actions"].append(action("p2b","Protect"))
        with self.assertRaisesRegex(ValueError,"invalid same-response comparison shape"):
            count_turn(incomplete_spread,Counter())
        aliased_switch=deepcopy(row)
        aliased_switch["joint_scenarios"]["choices"][0]["your_actions"]=[{"kind":"switch","slot":"p1a","actor_id":"p1a","entrant_id":"p2a"}]
        with self.assertRaisesRegex(ValueError,"invalid same-response comparison shape"):
            count_turn(aliased_switch,Counter())
        missing=deepcopy(row)
        missing["joint_scenarios"]["choices"][0]["responses"][0]["hp_exchange"]=None
        missing["joint_scenarios"]["same_response_comparisons"][0]["hp_exchange"]={"relation":"unavailable"}
        unavailable=Counter();count_turn(missing,unavailable)
        self.assertEqual(unavailable["joint_same_response_hp_exchange:unavailable"],1)
        for mutate in (
            lambda j:j["same_response_comparisons"][0]["hp_exchange"].update(minimum_gap=99),
            lambda j:j["same_response_comparisons"][0]["hp_exchange"].update(relation="PRIVATE_LABEL"),
            lambda j:j["same_response_comparisons"].append(deepcopy(comparison)),
            lambda j:j["same_response_comparisons"][0].update(first_choice_id="MISSING_PRIVATE"),
            lambda j:j["choices"][1]["responses"][0]["opponent_actions"][0].update(target_slot="p1b"),
            lambda j:j["choices"][0]["responses"].append(deepcopy(j["choices"][0]["responses"][0])),
            lambda j:j["choices"].append({**deepcopy(j["choices"][0]),"choice_id":"PRIVATE_DUPLICATE"}),
            lambda j:j["choices"][0]["responses"][0].update(hp_exchange={"min":5,"max":0}),
            lambda j:j["choices"][1]["your_actions"][0].update(actor_id="different"),
            lambda j:j["same_response_comparisons"][0].update(first_choice_id="PRIVATE_B",second_choice_id="PRIVATE_A"),
            lambda j:j["choices"][0]["your_actions"][0].pop("effective_priority"),
            lambda j:j["choices"][1]["your_actions"][0].update(success_outcomes=[True,True]),
            lambda j:j["choices"][0]["your_actions"][0].update(actor_id="bad opaque ID")
        ):
            malformed=deepcopy(row);mutate(malformed["joint_scenarios"])
            bad=Counter()
            with self.assertRaisesRegex(ValueError,"invalid same-response comparison shape") as error:
                count_turn(malformed,bad)
            self.assertNotIn("PRIVATE",str(error.exception))
            self.assertEqual(bad,Counter())

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires optional Node calculator")
    def test_same_response_public_action_contract_matches_pinned_node(self):
        import subprocess
        import json
        from src.replay_parser import ROOT
        from src.audit_replay_decisions import (comparison_profile_key, COMPARISON_DIRECT_MOVES,
                                                COMPARISON_NEUTRAL_MOVES, COMPARISON_SPREAD_MOVES)
        # Test-only Node parity. The production Python audit does not invoke a
        # separate JS validator or read an external schema.
        js = r"""
const {profileKey}=require("./mechanics/interval_comparison.cjs");
const {gen}=require("./mechanics/review_catalog.cjs");
const {JOINT_DIRECT,NEUTRAL_DIRECT,JOINT_SPREAD,NEUTRAL_SPEED_SPREAD,NEUTRAL_SPEED_DIRECT}=require("./mechanics/replay_moves.cjs");
const direct=[...JOINT_DIRECT,"fakeout","feint"],neutral=[...NEUTRAL_DIRECT,...NEUTRAL_SPEED_DIRECT],spread=[...JOINT_SPREAD,...NEUTRAL_SPEED_SPREAD];
const names=ids=>ids.map(id=>gen.moves.get(id).name).sort(),fixtures=[];
for(const side of ["p1","p2"]){
  const slot=side+"a",target_slot=side==="p1"?"p2a":"p1a",otherB=target_slot.slice(0,2)+"b",actor_id=slot;
  const base={kind:"attack",slot,actor_id,effective_priority:0,target_slot};
  const actions=[
    ...direct.map(id=>({...base,move:gen.moves.get(id).name,effective_priority:gen.moves.get(id).priority??0,
      ...(id==="fakeout"?{conditional_flinch:true,entry_scope:"opening"}:{}),...(id==="feint"?{conditional_protection_break:true}:{})})),
    ...neutral.map(id=>({...base,move:gen.moves.get(id).name,...(["rocktomb","mudshot"].includes(id)?{conditional_speed_drop_on_positive_hit:1}:{})})),
    ...spread.map(id=>({kind:"attack",slot,actor_id,move:gen.moves.get(id).name,effective_priority:0,
      target_slots:[target_slot,otherB],...(["icywind","electroweb"].includes(id)?{conditional_speed_drop_on_positive_hit:1}:{})})),
    {kind:"protect",slot,actor_id,move:"Protect",effective_priority:4,success_outcomes:[true,false]},
    {kind:"switch",slot,actor_id,entrant_id:"reserve"},
    ...["Tailwind","Wide Guard","Quick Guard"].map(move=>({kind:"support",slot,actor_id,move,effective_priority:move==="Tailwind"?0:3,target_side:side})),
    {kind:"support",slot,actor_id,move:"Scary Face",effective_priority:0,target_slot},
    {kind:"support",slot,actor_id,move:"Helping Hand",effective_priority:5,target_slot:side+"b"}
  ];
  const append=(actions)=>fixtures.push({side,actions,valid:profileKey(actions,side)!==null});
  for(const a of actions){
    append([a]);const missing={...a};delete missing.actor_id;
    for(const bad of [missing,{...a,actor_id:"not opaque"},{...a,PRIVATE_MARKER:1},{...a,effective_priority:null}])append([bad]);
  }
  append([{kind:"attack",slot,actor_id,move:"NON_CATALOG_SYNTHETIC"}]);
  append([{...base,move:"Icy Wind"}]);
  append([{kind:"attack",slot,actor_id,move:"Icy Wind",effective_priority:0,target_slots:[target_slot,target_slot],conditional_speed_drop_on_positive_hit:1}]);
  append([{...base,move:"Electroweb"}]);
  append([{kind:"attack",slot,actor_id,move:"Electroweb",effective_priority:0,target_slots:[target_slot,target_slot],conditional_speed_drop_on_positive_hit:1}]);
  append([{...base,move:"Rock Tomb"}]);
  append([{...base,move:"Rock Tomb",conditional_speed_drop_on_positive_hit:0}]);
  append([{...base,move:"Mud Shot"}]);
  append([{...base,move:"Mud Shot",conditional_speed_drop_on_positive_hit:0}]);
  append([{kind:"protect",slot,actor_id,move:"Protect",effective_priority:4,success_outcomes:[true,true]}]);
}
process.stdout.write(JSON.stringify({direct:names(direct),neutral:names(neutral),spread:names(spread),fixtures}));
"""
        result=subprocess.run(["node","-e",js],cwd=ROOT,capture_output=True,text=True,check=True)
        data=json.loads(result.stdout)
        self.assertEqual(set(data["direct"]),COMPARISON_DIRECT_MOVES)
        self.assertEqual(set(data["neutral"]),COMPARISON_NEUTRAL_MOVES)
        self.assertEqual(set(data["spread"]),COMPARISON_SPREAD_MOVES)
        for row in data["fixtures"]:
            self.assertEqual(comparison_profile_key(row["actions"],row["side"]) is not None,row["valid"])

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
