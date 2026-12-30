"""Bounded synthetic paired-scenario HTTP smoke (no replay/model files required).

Unlike the short startup demo and repeated-Protect smoke, this fixture has
two distinct pre-turn choices on both sides after the first two turns. It
tests one modest synthetic case, not realistic play, accuracy, or coverage.
"""
import argparse
import json
import math
import os
import urllib.error
import urllib.request

from src.deploy_smoke import DEMO, REVIEW_PATH, NoRedirect, smoke_headers, validate_report
from src.review_web import staging_credential

PAIRED_TURNS = 4
EXPECTED_SCENARIO_TURNS = (3, 4)


def paired_log() -> str:
    """Use the public demo's synthetic preview, with a separate four-turn log."""
    opening, sep, _ = DEMO.read_text(encoding="utf-8").partition("|start\n")
    if not sep:
        raise ValueError("Synthetic demo opening changed.")
    return opening + """|start
|switch|p1a: Garchomp|Garchomp, L50|100/100
|switch|p1b: Rillaboom|Rillaboom, L50|100/100
|switch|p2a: Arcanine|Arcanine, L50|100/100
|switch|p2b: Dragonite|Dragonite, L50|100/100
|turn|1
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2a: Arcanine|Protect|p2a: Arcanine
|-singleturn|p2a: Arcanine|Protect
|move|p1a: Garchomp|Dragon Claw|p2a: Arcanine
|-activate|p2a: Arcanine|move: Protect
|move|p2b: Dragonite|Dragon Claw|p1a: Garchomp
|-damage|p1a: Garchomp|85/100
|turn|2
|move|p1a: Garchomp|Protect|p1a: Garchomp
|-singleturn|p1a: Garchomp|Protect
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2a: Arcanine|Protect|p2a: Arcanine
|-singleturn|p2a: Arcanine|Protect
|move|p2b: Dragonite|Protect|p2b: Dragonite
|-singleturn|p2b: Dragonite|Protect
|turn|3
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2a: Arcanine|Protect|p2a: Arcanine
|-singleturn|p2a: Arcanine|Protect
|move|p1a: Garchomp|Dragon Claw|p2b: Dragonite
|-damage|p2b: Dragonite|65/100
|move|p2b: Dragonite|Dragon Claw|p1a: Garchomp
|-damage|p1a: Garchomp|65/100
|turn|4
|move|p1a: Garchomp|Protect|p1a: Garchomp
|-singleturn|p1a: Garchomp|Protect
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2a: Arcanine|Protect|p2a: Arcanine
|-singleturn|p2a: Arcanine|Protect
|move|p2b: Dragonite|Dragon Claw|p1a: Garchomp
|-activate|p1a: Garchomp|move: Protect
|win|Example Two
"""


def pair_key(actions, side):
    """Canonical exact paired-action identity (independent of slot order)."""
    if (not isinstance(actions, list) or len(actions) != 2
            or any(not isinstance(a, dict) for a in actions)
            or {a.get("slot") for a in actions} != {side+"a", side+"b"}):
        return None
    return tuple(json.dumps(a, sort_keys=True) for a in sorted(actions, key=lambda a: a["slot"]))


def decision_key(actions):
    """Distinct move/target choices, not merely different solver metadata."""
    return tuple((a.get("kind"), a.get("move"), a.get("target_slot"))
                 for a in sorted(actions, key=lambda a: a["slot"]))


def valid_exchange(exchange):
    if not isinstance(exchange, dict):
        return False
    lo, hi = exchange.get("min"), exchange.get("max")
    return (type(lo) in (float, int) and type(hi) in (float, int)
            and math.isfinite(lo) and math.isfinite(hi) and lo <= hi)


def validate_scenarios(turn: dict) -> tuple[list[str], int]:
    """Report the number of distinct shared responses for a comparable pair."""
    n = turn["turn"]
    mechanics = turn.get("mechanics", {})
    evidence = mechanics.get("action_evidence", {})
    if evidence.get("available") is not True or evidence.get("mode") != "preturn-conditional-evidence":
        return [f"turn {n}: expected pre-turn action evidence unavailable"], 0
    for slot in ("p1a", "p2b"):
        actors = [a for a in evidence.get("actors", []) if a.get("slot") == slot]
        if len(actors) != 1 or not all(
            any(a.get("move") == move and a.get("source") == "earlier observed"
                and a.get("status") == "conditional" for a in actors[0].get("actions", []))
            for move in ("Dragon Claw", "Protect")
        ):
            return [f"turn {n}: expected earlier-observed move evidence missing"], 0
    joint = mechanics.get("joint_scenarios", {})
    if joint.get("available") is not True or joint.get("mode") != "replay-neutral-joint-v1":
        return [f"turn {n}: expected paired scenarios unavailable despite available calculator"], 0

    profiles = {}
    allied_decisions = set()
    recorded_key = None
    for choice in joint.get("choices", []):
        actions = choice.get("your_actions")
        key = pair_key(actions, "p1")
        if key is None or key in profiles or decision_key(actions) in allied_decisions:
            return [f"turn {n}: incomplete or duplicate allied pair"], 0
        allied_decisions.add(decision_key(actions))
        ordered = sorted(actions, key=lambda a: a["slot"])
        if n == 3 and [(a.get("move"), a.get("target_slot"), a.get("kind")) for a in ordered] == [
            ("Dragon Claw", "p2b", "attack"), ("Protect", None, "protect")
        ]:
            recorded_key = key
        responses = {}
        for response in choice.get("responses", []):
            rid = response.get("opponent_choice_id")
            opponent = pair_key(response.get("opponent_actions"), "p2")
            if (not isinstance(rid, str) or not rid or rid in responses or opponent is None
                    or not valid_exchange(response.get("hp_exchange"))
                    or not valid_exchange(response.get("ko_exchange"))):
                return [f"turn {n}: invalid shared response envelope"], 0
            responses[rid] = (opponent, decision_key(response["opponent_actions"]))
        profiles[key] = responses

    if n == 3 and recorded_key is None:
        return ["turn 3: expected recorded move/target pair missing"], 0
    greatest_shared = 0
    # At turn 3, compare the explicitly expected recorded pair only. At turn
    # 4, any two distinct included allied pairs may demonstrate the scenario.
    first_keys = [recorded_key] if n == 3 else list(profiles)
    for first in first_keys:
        for second, right in profiles.items():
            if first == second:
                continue
            left = profiles[first]
            shared = {signature for response_id, (actions, signature) in left.items()
                      if right.get(response_id) == (actions, signature)}
            greatest_shared = max(greatest_shared, len(shared))
    if greatest_shared < 2:
        return [f"turn {n}: expected two distinct allied pairs with two exact shared opposing responses"], 0
    return [], greatest_shared


def validate_paired_report(report, require_mechanics: bool, observations: list[str]) -> list[str]:
    common = []
    errors = validate_report(report, PAIRED_TURNS, require_mechanics, True, common)
    if errors:
        return errors
    if report["mechanics"]["available"] is False:
        observations.append("WARNING: Paired synthetic replay has a complete observed timeline but calculator "
                            "unavailable; paired comparisons NOT verified. Calculator cause not identified.")
        return []
    first = report["turns"][0]["mechanics"]
    if (first.get("action_evidence", {}).get("available") is not False
            or first.get("joint_scenarios", {}).get("available") is not False):
        return ["turn 1: current-turn moves must not appear in pre-turn paired evidence"]
    for turn in report["turns"]:
        if turn["turn"] not in EXPECTED_SCENARIO_TURNS:
            continue
        errors, shared = validate_scenarios(turn)
        if errors:
            return errors
        observations.append(f"Turn {turn['turn']}: distinct conditional allied pairs share {shared} "
                            "opposing response profiles with valid HP/KO envelopes.")
    return []


def check(base: str, require_mechanics=False, observations=None,
          staging_password=None, timeout=25.0) -> list[str]:
    observations = observations if observations is not None else []
    base = base.rstrip("/")
    try:
        headers = smoke_headers(base)
        if staging_password:
            headers["Authorization"] = staging_credential(headers["Origin"], staging_password).decode("ascii")
        opener = urllib.request.build_opener(NoRedirect())
        payload = json.dumps({"format": "log", "content": paired_log(), "side": "p1"}).encode("utf-8")
        req = urllib.request.Request(base + REVIEW_PATH, data=payload, method="POST",
                                     headers={**headers, "Content-Type": "application/json"})
        with opener.open(req, timeout=timeout) as response:
            if response.status != 200:
                return ["paired replay upload did not return HTTP 200"]
            errors = validate_paired_report(json.load(response), require_mechanics, observations)
        with opener.open(urllib.request.Request(base + "/api/health", headers=headers), timeout=timeout) as response:
            if response.status != 200 or json.load(response) != {"status": "ok"}:
                errors.append("health recovery after paired replay failed")
        return errors
    except (ValueError, TypeError, KeyError, AttributeError, OverflowError, OSError):
        # Only synthetic logs are sent. Never echo an endpoint response or auth.
        return ["paired replay smoke HTTP or report validation failed"]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8000")
    parser.add_argument("--require-mechanics", action="store_true",
                        help="Fail on a disclosed calculator fallback")
    args = parser.parse_args()
    observations = []
    errors = check(args.base, args.require_mechanics, observations, os.environ.get("VGC_STAGING_PASSWORD"))
    for item in observations:
        if item.startswith("WARNING:") and os.environ.get("GITHUB_ACTIONS") == "true":
            print("::warning::" + item.removeprefix("WARNING: "))
        else:
            print(item)
    if errors:
        for error in errors:
            print(error)
        return 1
    if any(item.startswith("WARNING:") for item in observations):
        print("paired smoke passed observed timeline only; paired calculations NOT verified")
    else:
        print("paired smoke passed: expected conditional paired scenarios and post-upload health")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
