"""Historical aggregate coverage and pre-turn invariance audit; no model scores."""
import argparse
from collections import Counter
from datetime import date, datetime, timezone
import hashlib
import json
import re
import subprocess
import time

from src.collect_replays import TITLES, load_checkpoint
from src.replay_parser import ROOT, ParseError, parse_dataset, parse_replay
from src.replay_review import public_log, review
from src.review_mechanics import attach_mechanics, run_calculator, MechanicsTimeline

HISTORICAL_END = date(2026, 12, 26)  # exclusive; pre-prospective only
HISTORICAL_SOURCES = (
    ROOT/"data/raw/reg_md.json",
    ROOT/"data/raw/reg_md_bo1_older.json",
    ROOT/"data/raw/reg_md_bo1.json",
)
GAMES_PER_FORMAT = 12
SALT = "vgc-decision-coverage-audit-v1"
KEYS = ("action_evidence", "joint_scenarios")
SENSITIVITY_KEY = "opponent_build_sensitivity"

# Closed reason vocabulary: never echo unknown output/exception text, private
# species/move names, replay identifiers, or logs into aggregate audit artifacts.
BUDGET_STAGES = {
    "Conditional scenario exceeded the replay transition cap; no partial result.": "replay_transitions",
    "Too many paired profiles; narrow the supplied choices.": "profile_pairs",
    "Scenario exceeded transition budget; no partial results.": "engine_transitions",
    "Scenario exceeded state budget; no partial results.": "intermediate_states",
    "Scenario exceeded final state budget; no partial results.": "final_states",
    "Conditional damage branches exceed the bounded per-turn scenario budget; no partial result.": "selection_bound",
}
JOINT_REASONS = {
    **dict.fromkeys(BUDGET_STAGES, "scenario_budget"),
    "No aligned conditional pre-turn action evidence.": "no_conditional_evidence",
    "Unknown or unsupported recorded weather, field or side effect in this turn.": "unsupported_field_context",
    "Incomplete active board.": "incomplete_board",
    "Missing active Pokémon HP fraction.": "missing_hp",
    "Missing or unsupported stat, accuracy or evasion stages.": "unsupported_stat_stages",
    "A recorded status condition can interrupt actions or alter speed; unsupported.": "unsupported_status",
    "An active species or form is absent from the Champions catalog.": "missing_catalog_species",
    "Neutral HP or speed could not be constructed.": "neutral_hp_or_speed_unavailable",
    "Both sides require a living active Pokémon.": "missing_living_side",
    "Missing or oversized action evidence for an active Pokémon.": "missing_actor_evidence",
    "At least one living active Pokémon has no supported conditional direct attack or Protect.": "actor_has_no_supported_action",
    "At least one living active Pokémon has no supported conditional direct attack, Protect or verified reserve switch.": "actor_has_no_supported_action",
    "Conflicting earlier reserve evidence; no switch scenario inferred.": "conflicting_reserve_evidence",
    "An observed active/reserve identity exceeds the four-Pokémon battle roster.": "invalid_reserve_roster",
    "A possible reserve recipient lacks supported target-specific damage; no partial assumption.": "unsupported_reserve_damage",
    "A possible spread recipient lacks supported target-specific damage; no partial assumption.": "unsupported_spread_damage",
    "A candidate Helping Hand lacks supported boosted recipient damage; no partial assumption.": "unsupported_support_damage",
    "At least one living active Pokémon has no supported conditional attack, Protect, Helping Hand or verified reserve switch.": "actor_has_no_supported_action",
    "At least one living active Pokémon has no supported conditional attack, Protect, Helping Hand, Tailwind or verified reserve switch.": "actor_has_no_supported_action",
    "At least one living active Pokémon has no supported conditional attack, Protect, Helping Hand, Tailwind, Wide Guard or verified reserve switch.": "actor_has_no_supported_action",
    "At least one living active Pokémon has no supported conditional attack, Protect, Helping Hand, Tailwind, Wide Guard, Quick Guard or verified reserve switch.": "actor_has_no_supported_action",
    "At least one living active Pokémon has no supported conditional attack, Protect, Helping Hand, Tailwind, Wide Guard, Quick Guard, Scary Face or verified reserve switch.": "actor_has_no_supported_action",
    "At least one living active Pokémon has no supported conditional attack, Protect, Helping Hand, Tailwind, Wide Guard, Quick Guard, Scary Face, Icy Wind or verified reserve switch.": "actor_has_no_supported_action",
    "At least one living active Pokémon has no supported conditional attack, Protect, Helping Hand, Tailwind, Wide Guard, Quick Guard, Scary Face, Icy Wind, Electroweb or verified reserve switch.": "actor_has_no_supported_action",
    "At least one living active Pokémon has no supported conditional attack, Protect, Helping Hand, Tailwind, Wide Guard, Quick Guard, Scary Face, Icy Wind, Electroweb, Rock Tomb or verified reserve switch.": "actor_has_no_supported_action",
    "At least one living active Pokémon has no supported conditional attack, Protect, Helping Hand, Tailwind, Wide Guard, Quick Guard, Scary Face, Icy Wind, Electroweb, Rock Tomb, Mud Shot or verified reserve switch.": "actor_has_no_supported_action",
    "Icy Wind exceeds the verified neutral Speed-stage cross-check range.": "unsupported_speed_stage_range",
    "Electroweb exceeds the verified neutral Speed-stage cross-check range.": "unsupported_speed_stage_range",
    "Rock Tomb exceeds the verified neutral Speed-stage cross-check range.": "unsupported_speed_stage_range",
    "Mud Shot exceeds the verified neutral Speed-stage cross-check range.": "unsupported_speed_stage_range",
    "Neutral Speed-drop spread exceeds the verified neutral Speed-stage cross-check range.": "unsupported_speed_stage_range",
    "Neutral Speed-drop attack exceeds the verified neutral Speed-stage cross-check range.": "unsupported_speed_stage_range",
    "Icy Wind requires a per-recipient zero-damage miss branch without confirmed fixed Gravity.": "unsupported_spread_damage",
    "Electroweb requires a per-recipient zero-damage miss branch without confirmed fixed Gravity.": "unsupported_spread_damage",
    "Rock Tomb requires a per-recipient zero-damage miss branch without confirmed fixed Gravity.": "unsupported_reserve_damage",
    "Mud Shot requires a per-recipient zero-damage miss branch without confirmed fixed Gravity.": "unsupported_reserve_damage",
    "Scary Face exceeds the verified neutral Speed-stage cross-check range.": "unsupported_speed_stage_range",
    "Missing target-specific spread damage outcomes for a supplied response or switch entrant.": "unsupported_spread_damage",
    "Missing target-specific damage outcomes for a supplied response or switch entrant.": "unsupported_reserve_damage",
    "Missing Helping Hand spread damage outcomes for a supplied recipient.": "unsupported_support_damage",
    "Missing Helping Hand damage outcomes for a supplied recipient.": "unsupported_support_damage",
    "Fewer than two supported paired choices are known for the selected side.": "fewer_than_two_own_choices",
    "No supported paired opponent response is known before the turn.": "missing_opponent_choices",
    "Conditional scenario construction or calculation failed; no result inferred.": "construction_failed",
}
EVIDENCE_REASONS = {
    "No aligned turn-start evidence.": "no_aligned_start",
    "Roster evidence outside the bounded team shape.": "invalid_roster_shape",
    "Prior-turn evidence is not an array.": "invalid_prior_turn_shape",
    "Prior-turn evidence exceeds the bounded history limit.": "history_limit",
    "Prior-turn identity is ambiguous (duplicate turn numbers).": "ambiguous_history",
    "Prior-turn evidence exceeds the bounded event limit.": "event_limit",
    "No bounded conditional candidates are supported by the available pre-turn evidence.": "no_conditional_candidate",
}
ACTOR_REASON_PREFIXES = {
    "Recorded persistent-effect context is incomplete": "unsupported_recorded_effect_context",
    "Actor identity or pinned species data": "uncertain_actor_or_catalog",
    "More than four distinct": "possible_changed_moves",
    "Current held-item or ability evidence": "uncertain_item_or_ability",
    "Reported current item": "unknown_item",
    "Reported current ability": "unknown_ability",
    "A reported Choice item": "choice_lock",
    "Recorded sleep/freeze": "sleep_or_freeze",
    "Unrecognized recorded status": "unsupported_status",
    "Recorded paralysis": "conditional_paralysis",
    "Fake Out first-action entry": "unverified_first_action_entry",
    "Helping Hand target status-move": "uncertain_ally_target",
    "Tailwind requires a known living actor": "no_living_setter",
    "Tailwind side/field context": "unsupported_recorded_effect_context",
    "Tailwind is already recorded active": "unmodeled_tailwind_refresh",
    "Seed Bomb requires an uninterrupted neutral opening": "seed_bomb_opening_unverified",
    "Neutral Icy Wind requires pinned spread damage": "uncertain_neutral_move_metadata_or_priority",
    "Neutral Electroweb requires pinned spread damage": "uncertain_neutral_move_metadata_or_priority",
    "Neutral Rock Tomb requires pinned direct damage": "uncertain_neutral_move_metadata_or_priority",
    "Neutral Mud Shot requires pinned direct damage": "uncertain_neutral_move_metadata_or_priority",
    "Rock Tomb requires living actor": "unsupported_recorded_effect_context",
    "Rock Tomb requires living target": "unsupported_recorded_effect_context",
    "Rock Tomb user secondary-effect suppression": "unsupported_recorded_effect_context",
    "Rock Tomb target stat-drop prevention": "unsupported_recorded_effect_context",
    "Rock Tomb known eligible reserve Weak Armor": "unsupported_recorded_effect_context",
    "Mud Shot requires living actor": "unsupported_recorded_effect_context",
    "Mud Shot requires living target": "unsupported_recorded_effect_context",
    "Mud Shot user secondary-effect suppression": "unsupported_recorded_effect_context",
    "Mud Shot target stat-drop prevention": "unsupported_recorded_effect_context",
    "Mud Shot known eligible reserve Ground immunity": "unsupported_recorded_effect_context",
    "Mud Shot known Friend Guard": "unsupported_recorded_effect_context",
    "Icy Wind requires living actor": "unsupported_recorded_effect_context",
    "Electroweb requires living actor": "unsupported_recorded_effect_context",
    "Icy Wind requires living targets": "unsupported_recorded_effect_context",
    "Electroweb requires living targets": "unsupported_recorded_effect_context",
    "Icy Wind user secondary-effect suppression": "unsupported_recorded_effect_context",
    "Electroweb user secondary-effect suppression": "unsupported_recorded_effect_context",
    "Known opposing Flower Veil may protect": "unsupported_recorded_effect_context",
    "Icy Wind target stat-drop prevention": "unsupported_recorded_effect_context",
    "Electroweb target stat-drop prevention": "unsupported_recorded_effect_context",
    "Electroweb known eligible reserve Electric immunity": "unsupported_recorded_effect_context",
    "Neutral Scary Face requires pinned status": "uncertain_support_priority",
    "Scary Face requires living actor": "unsupported_recorded_effect_context",
    "Scary Face requires living target": "unsupported_recorded_effect_context",
    "Scary Face target stat-drop prevention": "unsupported_recorded_effect_context",
    "Neutral Tailwind requires an ordinary priority": "uncertain_support_priority",
    "Neutral Wide Guard requires base priority": "uncertain_support_priority",
    "Wide Guard requires complete living actor": "unsupported_recorded_effect_context",
    "Neutral Quick Guard requires base priority": "uncertain_support_priority",
    "Neutral Feint requires verified protection-breaking priority": "uncertain_support_priority",
    "Quick Guard requires complete living actor": "unsupported_recorded_effect_context",
    "Grassy Glide priority is unresolved": "unsupported_recorded_effect_context",
    "Weather Ball requires a verified pre-turn ordinary Champions weather state.": "unsupported_weather_ball_context",
    "Earlier directed Encore/Disable/Torment": "possible_move_lock",
    "Earlier Imprison": "possible_imprison",
    "Move is absent": "missing_move_catalog",
    "Reported active Assault Vest prevents selecting Helping Hand": "assault_vest_blocks_support",
    "Reported active Assault Vest prevents selecting Scary Face": "assault_vest_blocks_support",
    "Reported active Assault Vest prevents selecting Tailwind": "assault_vest_blocks_support",
    "Reported active Assault Vest prevents selecting Wide Guard": "assault_vest_blocks_support",
    "Reported active Assault Vest prevents selecting Quick Guard": "assault_vest_blocks_support",
    "Reported active Assault Vest": "assault_vest_blocks_protect",
    "Assault Vest may": "possible_assault_vest_restriction",
    "Earlier directed Taunt": "possible_taunt",
    "Earlier executed moves exceed": "possible_changed_moves",
    "Prankster-boosted directed status": "prankster_dark_immunity",
    "Psychic Terrain protects": "psychic_terrain_priority_block",
    "Earlier trapping attempt": "possible_trap",
    "Reported opposing trapping ability": "possible_trap",
    "Active opposing ": "opposing_priority_prevention",
    "PP and current selectable": "general_pp_assumption",
    "Unknown held item": "general_item_assumption",
    "Unknown ability": "general_ability_assumption",
    "Previously observed living reserve": "general_switch_assumption",
}


# Closed capability labels. Never derive output keys from arbitrary move,
# actor, recipient, weather or other stored replay strings. Counters are
# physical-turn observations (not action counts) and may overlap.
TRACKED_CAPABILITIES = {
    ("attack", "Aura Sphere"): "aura_sphere",
    ("attack", "Dragon Pulse"): "dragon_pulse",
    ("attack", "Fake Out"): "fake_out",
    ("attack", "Feint"): "feint",
    ("attack", "Grassy Glide"): "grassy_glide",
    ("attack", "Body Press"): "body_press",
    ("attack", "Foul Play"): "foul_play",
    ("attack", "Psyshock"): "psyshock",
    ("attack", "Weather Ball"): "weather_ball",
    ("attack", "Seed Bomb"): "seed_bomb",
    ("attack", "Freeze-Dry"): "freeze_dry",
    ("support", "Tailwind"): "tailwind",
    ("support", "Scary Face"): "scary_face",
    ("attack", "Icy Wind"): "icy_wind",
    ("attack", "Electroweb"): "electroweb",
    ("attack", "Rock Tomb"): "rock_tomb",
    ("attack", "Mud Shot"): "mud_shot",
    ("support", "Helping Hand"): "helping_hand",
    ("support", "Wide Guard"): "wide_guard",
    ("support", "Quick Guard"): "quick_guard",
}
# Packed Showdown IDs are accepted only as exact aliases of this fixed
# dictionary (no arbitrary normalization of input names).
TRACKED_ACTION_KEYS = {**TRACKED_CAPABILITIES,
    **{(kind, name.lower().replace(" ", "")): label
       for (kind, name), label in TRACKED_CAPABILITIES.items()}}
TRACKED_MOVE_NAMES = {name: label for (_, name), label in TRACKED_ACTION_KEYS.items()}
NEUTRAL_METADATA_REASONS = {
    ("Neutral " + name + " requires the pinned move metadata and ordinary priority.").casefold()
    for name in ("Body Press", "bodypress", "Foul Play", "foulplay", "Psyshock", "Weather Ball", "weatherball", "Freeze-Dry", "freezedry", "Seed Bomb", "seedbomb")
}


def tracked_capability(action):
    if not isinstance(action, dict):
        return None
    kind, move = action.get("kind"), action.get("move")
    return TRACKED_ACTION_KEYS.get((kind, move)) if isinstance(kind, str) and isinstance(move, str) else None


def category(value, allowed):
    return value if isinstance(value,str) and value in allowed else "other"


def closed_reason(value, mapping, fallback):
    return mapping.get(value, fallback) if isinstance(value, str) else fallback


def action_reason(value):
    if isinstance(value,str):
        if value.casefold() in NEUTRAL_METADATA_REASONS:
            return "uncertain_neutral_move_metadata_or_priority"
        for prefix,key in ACTOR_REASON_PREFIXES.items():
            if value.startswith(prefix):
                return key
    return "other_or_unclassified"


def load_historical():
    raw = {}
    for path in HISTORICAL_SOURCES:
        manifest=path.with_name(path.stem+"_manifest.json")
        paths=(path,manifest)
        before=[hashlib.sha256(p.read_bytes()).digest() for p in paths]
        records,_=load_checkpoint(path,manifest)
        if before!=[hashlib.sha256(p.read_bytes()).digest() for p in paths]:
            raise ValueError("historical checkpoint changed while reading")
        for key,value in records.items():
            if datetime.fromtimestamp(value[0],timezone.utc).date()>=HISTORICAL_END:
                raise ValueError("nonhistorical record supplied to coverage audit")
            if key in raw and raw[key]!=value:
                raise ValueError("conflicting historical replay record")
            raw[key]=value
    return raw


def deterministic_sample(games):
    """Hash-order accepted games; at most one per known BO3 series."""
    result={domain:[] for domain in TITLES}
    seen_series=set()
    candidates=sorted(games,key=lambda g: hashlib.sha256((SALT+g.replay_sha256).encode()).digest())
    for g in candidates:
        if g.uploaded_at.date()>=HISTORICAL_END:
            raise ValueError("nonhistorical replay in sample")
        if g.result not in ("win","tie"):
            continue
        if g.format==TITLES["bo1"] and g.series_id is None:
            domain="bo1"
        elif g.format==TITLES["bo3"] and g.series_id and g.series_id not in seen_series:
            domain="bo3"
        else:
            continue
        if len(result[domain])>=GAMES_PER_FORMAT:
            continue
        result[domain].append(g)
        if domain=="bo3":
            seen_series.add(g.series_id)
    if any(len(v)!=GAMES_PER_FORMAT for v in result.values()):
        raise ValueError("insufficient historical accepted groups for fixed sample")
    return result


def decision_rows(value):
    if not isinstance(value, list) or any(not isinstance(entry, dict) for entry in value):
        raise ValueError("invalid decision audit shape")
    return value


# Closed emitted-action contract mirrored in mechanics/interval_comparison.cjs
# and the browser annotation. Optional integration tests compare every pinned
# supported move and malformed fixture against the actual Node validator.
COMPARISON_DIRECT_MOVES = frozenset({
    "Aerial Ace","Aqua Jet","Aura Sphere","Bullet Punch","Dark Pulse","Dragon Claw","Dragon Pulse","Earth Power","Energy Ball","Extreme Speed","Fake Out","Feint","Fire Punch","Flamethrower","Flash Cannon","Focus Blast","Grassy Glide","High Horsepower","Hurricane","Hydro Pump","Ice Beam","Ice Punch","Ice Shard","Iron Head","Kowtow Cleave","Liquidation","Mach Punch","Moonblast","Play Rough","Poison Jab","Power Gem","Psychic","Quick Attack","Sacred Sword","Scald","Shadow Ball","Shadow Sneak","Sludge Bomb","Smart Strike","Stone Edge","Thunder","Thunder Punch","Thunderbolt","Vacuum Wave"
})
COMPARISON_NEUTRAL_MOVES = frozenset({"Body Press","Foul Play","Psyshock","Weather Ball","Freeze-Dry","Seed Bomb","Rock Tomb","Mud Shot"})
COMPARISON_SPREAD_MOVES = frozenset({"Air Cutter","Blizzard","Dazzling Gleam","Electroweb","Heat Wave","Hyper Voice","Icy Wind","Muddy Water","Rock Slide"})


def comparison_id(value):
    return isinstance(value,str) and re.fullmatch(r"[A-Za-z0-9_-]{1,48}",value) is not None


def comparison_profile_key(actions,side):
    """Canonicalize only the exact closed public-action shape; no legality inference."""
    def slot(value):
        return isinstance(value,str) and re.fullmatch(r"p[12][ab]",value) is not None
    def enemy(value):
        return slot(value) and not value.startswith(side)
    if side not in ("p1","p2") or not isinstance(actions,list) or len(actions) not in (1,2) or not all(
            isinstance(a,dict) and slot(a.get("slot")) and a["slot"].startswith(side) and comparison_id(a.get("actor_id")) for a in actions):
        return None
    slots=[a["slot"] for a in actions]
    ids=[a["actor_id"] for a in actions]
    entrants=[a.get("entrant_id") for a in actions if a.get("kind")=="switch"]
    if len(set(slots))!=len(slots) or len(set(ids))!=len(ids) or not all(comparison_id(v) for v in entrants) or len(set(entrants))!=len(entrants) or any(v in ids for v in entrants):
        return None
    exact,decisions,board=[],[],[]
    common={"kind","slot","actor_id"}
    decision_fields=common|{"entrant_id","move","target_slot","target_slots","target_side"}
    for a in sorted(actions,key=lambda item:item["slot"]):
        name,kind,priority=a.get("move"),a.get("kind"),a.get("effective_priority")
        normal=dict(a)
        board.append([a["slot"],a["actor_id"]])
        if kind=="switch":
            fields=common|{"entrant_id"}
        else:
            if not isinstance(name,str) or not 1<=len(name)<=64 or type(priority) is not int or not -7<=priority<=7:
                return None
            fields=common|{"move","effective_priority"}
            if kind=="protect":
                fields|={"success_outcomes"}
                vals=a.get("success_outcomes")
                if name!="Protect" or not isinstance(vals,list) or len(vals) not in (1,2) or not all(type(v) is bool for v in vals) or len(set(vals))!=len(vals):
                    return None
                normal["success_outcomes"]=sorted(vals)
            elif kind=="support":
                if name in ("Tailwind","Wide Guard","Quick Guard"):
                    fields|={"target_side"}
                    if a.get("target_side")!=side or priority!=(0 if name=="Tailwind" else 3):
                        return None
                elif name in ("Helping Hand","Scary Face"):
                    fields|={"target_slot"}
                    target=a.get("target_slot")
                    if priority!=(5 if name=="Helping Hand" else 0) or not slot(target) or target==a["slot"] or (
                            name=="Helping Hand" and not target.startswith(side) or name=="Scary Face" and not enemy(target)):
                        return None
                else:
                    return None
            elif kind=="attack":
                if name in COMPARISON_SPREAD_MOVES:
                    fields|={"target_slots"}
                    vals=a.get("target_slots")
                    if not isinstance(vals,list) or len(vals) not in (1,2) or not all(enemy(v) for v in vals) or len(set(vals))!=len(vals):
                        return None
                    normal["target_slots"]=sorted(vals)
                    if name in ("Icy Wind","Electroweb"):
                        fields|={"conditional_speed_drop_on_positive_hit"}
                        if type(a.get("conditional_speed_drop_on_positive_hit")) is not int or a["conditional_speed_drop_on_positive_hit"]!=1 or priority!=0:
                            return None
                elif name in COMPARISON_DIRECT_MOVES or name in COMPARISON_NEUTRAL_MOVES:
                    fields|={"target_slot"}
                    if not enemy(a.get("target_slot")) or name in COMPARISON_NEUTRAL_MOVES and priority!=0:
                        return None
                    if name=="Fake Out":
                        fields|={"conditional_flinch","entry_scope"}
                        if a.get("conditional_flinch") is not True or a.get("entry_scope") not in ("opening","recorded replacement") or priority!=3:
                            return None
                    elif name=="Feint":
                        fields|={"conditional_protection_break"}
                        if a.get("conditional_protection_break") is not True or priority!=2:
                            return None
                    elif name in ("Rock Tomb","Mud Shot"):
                        fields|={"conditional_speed_drop_on_positive_hit"}
                        if type(a.get("conditional_speed_drop_on_positive_hit")) is not int or a["conditional_speed_drop_on_positive_hit"]!=1 or priority!=0:
                            return None
                else:
                    return None
            else:
                return None
        if set(a)!=fields:
            return None
        exact.append(normal);decisions.append({k:normal[k] for k in fields&decision_fields})
    return {"exact":json.dumps(exact,sort_keys=True),"decision":json.dumps(decisions,sort_keys=True),"board":json.dumps(board)}


def validate_response_comparisons(joint):
    """Validate the optional bounded interval contract before counting it.

    Audit compares exact published opposing actions and recomputes the simple
    interval relation independently; no identifiers or action strings are emitted.
    """
    rows=decision_rows(joint.get("same_response_comparisons", []))
    if not rows:
        return rows  # backwards-compatible absence or no unambiguous pairs
    choices=decision_rows(joint.get("choices"))
    perspective=joint.get("perspective")
    if joint.get("available") is not True or perspective not in ("p1","p2") or len(rows)>480 or len(choices)>16 or any(len(c["responses"])>16 for c in choices) or sum(
            len(c["responses"]) for c in choices)>64:
        raise ValueError("invalid same-response comparison shape")
    def profile_key(actions,side,field="exact"):
        key=comparison_profile_key(actions,side)
        if key is None:
            raise ValueError("invalid same-response comparison shape")
        return key[field]
    def relation(left,right,metric,limit):
        def valid(v):
            return isinstance(v,dict) and set(v)=={"min","max"} and type(v["min"]) is int and type(v["max"]) is int and -limit<=v["min"]<=v["max"]<=limit
        a,b=left.get(metric),right.get(metric)
        if not valid(a) or not valid(b):
            return {"relation":"unavailable"}
        if a["min"]>b["max"]:
            return {"relation":"first_strictly_higher","minimum_gap":a["min"]-b["max"]}
        if b["min"]>a["max"]:
            return {"relation":"second_strictly_higher","minimum_gap":b["min"]-a["max"]}
        return {"relation":"overlap_or_touch"}
    seen=set()
    other="p2" if perspective=="p1" else "p1"
    if any(not comparison_id(c.get("choice_id")) or any(not comparison_id(r.get("opponent_choice_id")) for r in c["responses"]) for c in choices):
        raise ValueError("invalid same-response comparison shape")
    own_boards={profile_key(c["your_actions"],perspective,"board") for c in choices}
    opponent_boards={profile_key(r["opponent_actions"],other,"board") for c in choices for r in c["responses"]}
    if len(own_boards)!=1 or len(opponent_boards)!=1:
        raise ValueError("invalid same-response comparison shape")
    board=json.loads(next(iter(own_boards)))+json.loads(next(iter(opponent_boards)))
    slots={slot for slot,_ in board}
    active_ids={actor_id for _,actor_id in board}
    if len(slots)!=len(board) or len(active_ids)!=len(board):
        raise ValueError("invalid same-response comparison shape")
    def valid_targets(actions,own):
        enemies={s for s in slots if not s.startswith(own)}
        return all(not (a["kind"]=="switch" and a["entrant_id"] in active_ids or
                        "target_slot" in a and a["target_slot"] not in slots or
                        "target_slots" in a and set(a["target_slots"])!=enemies) for a in actions)
    if any(not valid_targets(c["your_actions"],perspective) or
           any(not valid_targets(r["opponent_actions"],other) for r in c["responses"]) for c in choices):
        raise ValueError("invalid same-response comparison shape")
    own_keys=[profile_key(c["your_actions"],perspective,"decision") for c in choices]
    unique_own=Counter(own_keys)
    opposing_keys=[Counter(profile_key(r["opponent_actions"],other,"decision") for r in c["responses"]) for c in choices]
    for row in rows:
        if set(row)!={"first_choice_id","second_choice_id","opponent_choice_id","hp_exchange","ko_exchange"}:
            raise ValueError("invalid same-response comparison shape")
        first,second,opponent=(row[k] for k in ("first_choice_id","second_choice_id","opponent_choice_id"))
        if not all(comparison_id(v) for v in (first,second,opponent)) or first==second:
            raise ValueError("invalid same-response comparison shape")
        triple=(first,second,opponent)
        if triple in seen or (second,first,opponent) in seen:
            raise ValueError("invalid same-response comparison shape")
        seen.add(triple)
        li=[i for i,c in enumerate(choices) if c.get("choice_id")==first]
        ri=[i for i,c in enumerate(choices) if c.get("choice_id")==second]
        if len(li)!=1 or len(ri)!=1 or li[0]>=ri[0]:
            raise ValueError("invalid same-response comparison shape")
        a,b=choices[li[0]],choices[ri[0]]
        ka,kb=(own_keys[li[0]],own_keys[ri[0]])
        if ka==kb or unique_own[ka]!=1 or unique_own[kb]!=1:
            raise ValueError("invalid same-response comparison shape")
        lr=[r for r in a["responses"] if r.get("opponent_choice_id")==opponent]
        rr=[r for r in b["responses"] if r.get("opponent_choice_id")==opponent]
        if len(lr)!=1 or len(rr)!=1 or profile_key(lr[0]["opponent_actions"],other)!=profile_key(rr[0]["opponent_actions"],other):
            raise ValueError("invalid same-response comparison shape")
        response_key=profile_key(lr[0]["opponent_actions"],other,"decision")
        if opposing_keys[li[0]][response_key]!=1 or opposing_keys[ri[0]][response_key]!=1:
            raise ValueError("invalid same-response comparison shape")
        for metric,limit in (("hp_exchange",6000),("ko_exchange",6)):
            expected=relation(lr[0],rr[0],metric,limit)
            if row[metric]!=expected or ("minimum_gap" in expected and type(row[metric].get("minimum_gap")) is not int):
                raise ValueError("invalid same-response comparison shape")
    return rows


def validate_decision_shape(row):
    """Refuse malformed structural records without echoing any contents."""
    if not isinstance(row, dict) or any(not isinstance(row.get(k), dict) for k in KEYS):
        raise ValueError("invalid decision audit shape")
    evidence, joint = (row[k] for k in KEYS)
    for actor in decision_rows(evidence.get("actors")):
        if not (isinstance(actor.get("unsupported_moves"), list)
                and isinstance(actor.get("reserve_evidence"), list)):
            raise ValueError("invalid decision audit shape")
        for action in decision_rows(actor.get("actions")):
            if not isinstance(action.get("reasons", []), list):
                raise ValueError("invalid decision audit shape")
    for choice in decision_rows(joint.get("choices", [])):
        decision_rows(choice.get("your_actions"))
        for response in decision_rows(choice.get("responses")):
            decision_rows(response.get("opponent_actions"))
    if joint.get("available") is True:
        enumeration=joint.get("enumeration")
        if not isinstance(enumeration, dict) or any(
            type(enumeration.get(key)) is not int or enumeration[key] < 0
            for key in ("own_included", "opponent_included", "omitted_own", "omitted_opponent")
        ):
            raise ValueError("invalid decision audit shape")
        withheld=enumeration.get("withheld_spread_candidates", 0)
        if type(withheld) is not int or withheld<0:
            raise ValueError("invalid decision audit shape")
    if SENSITIVITY_KEY in row:
        sens=row[SENSITIVITY_KEY]
        if not isinstance(sens, dict):
            raise ValueError("invalid decision audit shape")
        for comparison in decision_rows(sens.get("comparisons")):
            decision_rows(comparison.get("profiles"))
    return validate_response_comparisons(joint)


def count_retargets(joint, rows, counts):
    """Only validated same-response pairs differing by one direct target."""
    profiles={c["choice_id"]:{a["slot"]:a for a in c["your_actions"]} for c in joint["choices"]}
    found=False
    labels=set()
    for pair in rows:
        left=profiles[pair["first_choice_id"]]
        right=profiles[pair["second_choice_id"]]
        changed=[slot for slot in left if left[slot]!=right[slot]]
        if len(changed)!=1:
            continue
        a,b=left[changed[0]],right[changed[0]]
        if a["kind"]=="attack" and "target_slot" in b and dict(a,target_slot=b["target_slot"])==b:
            found=True
            if label:=tracked_capability(a):
                labels.add(label)
    if found:
        counts["joint_same_response_retarget_turns"]+=1
        for label in sorted(labels):
            counts["tracked_retarget_turns:"+label]+=1


def count_turn(row, counts, start_context=None):
    """Count a physical turn once; action instances include distinct targets."""
    interval_rows=validate_decision_shape(row)
    evidence,joint = (row[k] for k in KEYS)
    if any(type(v.get("available")) is not bool for v in (evidence,joint)):
        raise ValueError("invalid decision result availability")
    if evidence.get("mode")!="preturn-conditional-evidence" or joint.get("mode")!="replay-neutral-joint-v1":
        raise ValueError("unexpected decision contract")
    counts["integrated_turns"]+=1
    counts["evidence_available_turns"]+=int(evidence["available"])
    counts["joint_available_turns"]+=int(joint["available"])
    field_effects = start_context.get("field_effects") if isinstance(start_context, dict) else None
    if isinstance(field_effects, list) and "Gravity" in field_effects:
        counts["recorded_gravity_turns"]+=1
        counts["recorded_gravity_joint_available_turns"]+=int(joint["available"])
    tracked_included=set()
    tracked_conditional=set()
    tracked_withheld=set()
    tracked_blocked=set()
    tracked_unsupported=set()
    if joint["available"] and not evidence["available"]:
        raise ValueError("joint available without evidence")
    if not evidence["available"]:
        counts["evidence_unavailable:"+closed_reason(evidence.get("reason"),EVIDENCE_REASONS,"other")]+=1
    if not joint["available"]:
        reason=joint.get("reason")
        counts["joint_unavailable:"+closed_reason(reason,JOINT_REASONS,"other_engine_decline")]+=1
        stage=closed_reason(reason,BUDGET_STAGES,None)
        if stage:
            counts["joint_budget_stage:"+stage]+=1
    else:
        e=joint["enumeration"]
        counts["joint_included_own_profiles"]+=e["own_included"]
        counts["joint_included_opponent_profiles"]+=e["opponent_included"]
        counts["joint_omitted_own_profiles"]+=e["omitted_own"]
        counts["joint_omitted_opponent_profiles"]+=e["omitted_opponent"]
        counts["joint_non_spread_budget_fallback_turns"]+=int(e.get("budget_fallback")=="non_spread")
        counts["joint_bounded_diverse_budget_fallback_turns"]+=int(e.get("budget_fallback")=="bounded_diverse")
        counts["joint_withheld_incomplete_spread_candidates"]+=e.get("withheld_spread_candidates",0)
        if interval_rows:
            counts["joint_same_response_comparison_turns"]+=1
            counts["joint_same_response_comparison_rows"]+=len(interval_rows)
            count_retargets(joint,interval_rows,counts)
            for pair in interval_rows:
                for metric in ("hp_exchange","ko_exchange"):
                    rel=pair[metric]["relation"]
                    label="strict_separation" if rel in ("first_strictly_higher","second_strictly_higher") else rel
                    counts["joint_same_response_"+metric+":"+label]+=1
        # Closed predicate: do not collect action identities or strings beyond
        # the known support move names; count a physical turn only once.
        def has_tailwind(actions):
            return any(a.get("kind")=="support" and a.get("move")=="Tailwind" for a in actions)
        if any(r.get("dynamic_order") is True for c in joint.get("choices",[]) for r in c.get("responses",[])):
            counts["joint_dynamic_order_turns"]+=1
        for c in joint.get("choices", []):
            for action in c.get("your_actions", []):
                label=tracked_capability(action)
                if label:
                    tracked_included.add(label)
            for response in c.get("responses", []):
                for action in response.get("opponent_actions", []):
                    label=tracked_capability(action)
                    if label:
                        tracked_included.add(label)
        if any(has_tailwind(c.get("your_actions",[])) or
               any(has_tailwind(r.get("opponent_actions",[])) for r in c.get("responses",[]))
               for c in joint.get("choices",[])):
            counts["joint_tailwind_included_turns"]+=1
    if SENSITIVITY_KEY in row:
        sens=row[SENSITIVITY_KEY]
        if type(sens.get("available")) is not bool or sens.get("mode")!="opponent-build-sensitivity-v1":
            raise ValueError("unexpected sensitivity contract")
        comps=sens.get("comparisons")
        if not isinstance(comps,list) or bool(comps)!=sens["available"] or len(comps)>4:
            raise ValueError("invalid sensitivity comparison shape")
        if any(len(c.get("profiles",[]))!=3 for c in comps):
            raise ValueError("incomplete sensitivity profiles")
        counts["sensitivity_available_turns"]+=int(sens["available"])
        counts["sensitivity_comparisons"]+=len(comps)
    any_reserves=False
    for a in evidence["actors"]:
        counts["actor_instances"]+=1
        counts["actor_instances_with_conditional_actions"]+=int(any(m.get("status")=="conditional" for m in a["actions"]))
        counts["actor_instances_with_reserve_evidence"]+=int(bool(a["reserve_evidence"]))
        any_reserves |= bool(a["reserve_evidence"])
        counts["unsupported_move_instances"]+=len(a["unsupported_moves"])
        for move in a["unsupported_moves"]:
            if not isinstance(move, dict):
                continue  # retain the legacy length; no tracked label inferred
            name=move.get("move")
            if isinstance(name, str) and name in TRACKED_MOVE_NAMES:
                tracked_withheld.add(TRACKED_MOVE_NAMES[name])
                tracked_unsupported.add(TRACKED_MOVE_NAMES[name])
        for action in a["actions"]:
            status=category(action.get("status"),("conditional","unsupported","blocked"))
            kind=category(action.get("kind"),("attack","protect","switch","support"))
            source=category(action.get("source"),("imported team","team sheet","earlier observed","earlier observed reserve"))
            counts["action_instances"]+=1
            counts["action_status:"+status]+=1
            counts["action_kind:"+kind]+=1
            counts["action_source:"+source]+=1
            tracked=tracked_capability(action)
            if status=="conditional":
                if tracked:
                    tracked_conditional.add(tracked)
                counts["conditional_action_kind:"+kind]+=1
                if kind=="support" and action.get("move") in ("Tailwind","Helping Hand"):
                    counts["conditional_support:"+action["move"]]+=1
            if status in ("unsupported","blocked"):
                if tracked:
                    tracked_withheld.add(tracked)
                    (tracked_blocked if status=="blocked" else tracked_unsupported).add(tracked)
                reasons={action_reason(r) for r in action.get("reasons",[])}
                for reason in reasons:
                    if not reason.startswith("general_"):
                        counts["withheld_action_reason:"+reason]+=1
    counts["turns_with_reserve_evidence"]+=int(any_reserves)
    if not tracked_included.issubset(tracked_conditional):
        raise ValueError("tracked joint capability has no conditional pre-turn evidence")
    for prefix, labels in (("tracked_conditional_turns:", tracked_conditional),
                           ("tracked_withheld_turns:", tracked_withheld),
                           ("tracked_blocked_turns:", tracked_blocked),
                           ("tracked_unsupported_turns:", tracked_unsupported),
                           ("tracked_joint_included_turns:", tracked_included)):
        for label in sorted(labels):
            counts[prefix+label]+=1


def prefix_payload(log,perspective,target_turn):
    """Rebuild the same production input with current events and future turns absent."""
    safe=public_log(log)
    parsed=parse_replay("audit",[0,safe],"historical audit")
    sheets={side:[{"species":m.species,"moves":list(m.set_data.moves) if m.set_data else [],
                   "item":m.set_data.held_item if m.set_data else None,
                   "ability":m.set_data.ability if m.set_data else None}
                   for m in members] for side,members in parsed.sides.items()}
    timeline=MechanicsTimeline(perspective)
    for line in safe.splitlines():
        timeline.feed(line)
        if timeline.turn and timeline.turn["turn"]==target_turn:
            break
    turns=[{k:t[k] for k in ("turn","start","start_context","events")} for t in [*timeline.turns, *([timeline.turn] if timeline.turn else [])]]
    if not turns or turns[-1]["turn"]!=target_turn or turns[-1]["events"]:
        raise ValueError("cannot isolate requested pre-turn prefix")
    return {"perspective":perspective,"sheets":sheets,"turns":turns}


def audit_one(log,counts,*,perspective="p1"):
    if perspective not in ("p1","p2"):
        raise ValueError("invalid audit perspective")
    counts["selected_games"]+=1
    try:
        report=review(log,perspective)
    except ParseError:
        counts["review_rejected_games"]+=1
        return
    counts["reviewed_games"]+=1
    counts["reviewed_turns"]+=len(report["turns"])
    attach_mechanics(report,log)
    if not report.get("mechanics",{}).get("available"):
        counts["mechanics_unavailable_games"]+=1
        counts["mechanics_unavailable_turns"]+=len(report["turns"])
        return
    counts["integrated_games"]+=1
    counts["games_with_any_evidence"]+=int(any(t["mechanics"]["action_evidence"]["available"] for t in report["turns"]))
    counts["games_with_any_joint"]+=int(any(t["mechanics"]["joint_scenarios"]["available"] for t in report["turns"]))
    for t in report["turns"]:
        if SENSITIVITY_KEY not in t["mechanics"]:
            raise ValueError("missing sensitivity contract")
        count_turn(t["mechanics"],counts,start_context=t.get("start_context"))
        band="opening" if t["turn"]<=3 else "middle" if t["turn"]<=6 else "late"
        counts["phase_turns:"+band]+=1
        counts["phase_evidence:"+band]+=int(t["mechanics"]["action_evidence"]["available"])
        counts["phase_joint:"+band]+=int(t["mechanics"]["joint_scenarios"]["available"])
    # Check a predetermined middle-index turn even if unsupported, plus every
    # turn where we actually display paired scenarios. A successful midpoint
    # comparison alone can otherwise miss every nonempty scenario result.
    for selected in prefix_check_targets(report["turns"]):
        check_prefix(log, selected, counts, perspective=perspective)


def prefix_check_targets(turns):
    if not turns:
        return []
    middle = len(turns)//2
    selected=[i for i,t in enumerate(turns)
              if i == middle or t["mechanics"]["joint_scenarios"]["available"]]
    # Check one additional available build comparison per game if the
    # existing paired/midpoint checks have no sensitivity result.
    if not any(turns[i]["mechanics"].get(SENSITIVITY_KEY,{}).get("available") for i in selected):
        sample=next((i for i,t in enumerate(turns) if t["mechanics"].get(SENSITIVITY_KEY,{}).get("available")),None)
        if sample is not None:
            selected.append(sample)
    return [turns[i] for i in sorted(selected)]


def check_prefix(log, selected, counts, *, perspective="p1"):
    joint_available = selected["mechanics"]["joint_scenarios"]["available"]
    sensitivity_available=bool(selected["mechanics"].get(SENSITIVITY_KEY,{}).get("available"))
    counts["prefix_checks_sensitivity_attempted"]+=int(sensitivity_available)
    counts["prefix_checks_attempted"]+=1
    counts["prefix_checks_joint_attempted"]+=int(joint_available)
    try:
        payload=prefix_payload(log,perspective,selected["turn"])
        prefix=run_calculator(payload)
        if (not isinstance(prefix,list) or len(prefix)!=len(payload["turns"])
                or prefix[-1]["turn"]!=selected["turn"]):
            raise ValueError("misaligned decision result")
        keys=(*KEYS,SENSITIVITY_KEY) if SENSITIVITY_KEY in selected["mechanics"] else KEYS
        if all(prefix[-1][k]==selected["mechanics"][k] for k in keys):
            counts["prefix_checks_matched"]+=1
            counts["prefix_checks_joint_available"]+=int(joint_available)
            counts["prefix_checks_sensitivity_matched"]+=int(sensitivity_available)
        else:
            counts["prefix_checks_mismatch"]+=1
    except (ParseError, OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        counts["prefix_checks_unavailable"]+=1


def run():
    start=time.monotonic()
    raw=load_historical()
    games,quality=parse_dataset(raw,"private historical checkpoint")
    selected=deterministic_sample(games)
    report={"audit":"historical-decision-coverage-v1","selection":"12 SHA-256 ordered completed games per format, one game per BO3 series; p1 only, no imported team",
            "raw_records":len(raw),"parser_accepted":quality["accepted"],"domains":{}}
    for domain,group in selected.items():
        counts=Counter()
        for g in group:
            audit_one(raw[g.battle_id][1],counts)
        report["domains"][domain]=dict(sorted(counts.items()))
    report["elapsed_seconds"]=round(time.monotonic()-start,2)
    return report


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    try:
        result=run()
    except (ValueError,OSError,KeyError,TypeError,subprocess.SubprocessError):
        parser.exit(2,"Historical decision audit could not complete safely; no aggregate report.\n")
    print(json.dumps(result,indent=2))
    if any(counts.get("prefix_checks_mismatch",0) or counts.get("prefix_checks_unavailable",0)
           or counts.get("prefix_checks_joint_available",0)!=counts.get("joint_available_turns",0)
           or not counts.get("prefix_checks_attempted",0) for counts in result["domains"].values()):
        parser.exit(2,"Pre-turn invariance check failed or incomplete.\n")


if __name__=="__main__":
    main()
