"""Invoke the optional pinned local Champions damage calculator once per replay."""
import json
import subprocess

from src.replay_parser import ROOT, ParseError, parse_replay
from src.replay_review import Timeline, public_log

SCRIPT = ROOT / "mechanics/review.cjs"
MAX_TEAM_CHARS = 24000
INSTALL = "Install Node.js and run npm ci --prefix mechanics to enable mechanics review."


class TeamImportError(ValueError):
    """Only controlled error messages, never echo the uploaded text."""


def check_team_text(team):
    if not isinstance(team, str) or not team.strip() or len(team) > MAX_TEAM_CHARS:
        raise TeamImportError("Use a Showdown team text export (24,000 characters maximum).")


def run_calculator(payload):
    result = subprocess.run(["node", str(SCRIPT)], input=json.dumps(payload), text=True,
                            capture_output=True, timeout=12, check=True, cwd=ROOT)
    answer = json.loads(result.stdout)
    if isinstance(answer, dict) and "team_error" in answer:
        raise TeamImportError(answer["team_error"])
    return answer


def validate_team(team):
    check_team_text(team)
    try:
        answer = run_calculator({"operation": "team", "team": team})
        if not isinstance(answer, dict) or not isinstance(answer.get("team"), list) or len(answer["team"]) != 6:
            raise ValueError("invalid calculator response")
        return answer
    except TeamImportError:
        raise
    except (OSError, subprocess.SubprocessError, ValueError, AttributeError):
        raise TeamImportError(INSTALL) from None


def attach_mechanics(report, log, team=None):
    report["mechanics"] = {"available": False, "reason": INSTALL}
    if report["regulation"] != "M-D":
        report["mechanics"]["reason"] = "Mechanics review currently supports Regulation M-D only."
        if team is not None:
            raise TeamImportError(report["mechanics"]["reason"])
        return report
    if len(report["turns"]) > 100:
        report["mechanics"]["reason"] = "Mechanics pilot supports up to 100 logged turns."
        if team is not None:
            raise TeamImportError(report["mechanics"]["reason"])
        return report
    parsed = parse_replay("mechanics", [0, public_log(log)], "review")
    # Only disclose pre-start sheet move names/item/ability. Do not use future
    # form aliases, selections, names, or outcomes from the completed parser report.
    sheets = {side: [{"species": m.species, "moves": list(m.set_data.moves) if m.set_data else [],
                     "item": m.set_data.held_item if m.set_data else None,
                     "ability": m.set_data.ability if m.set_data else None}
                     for m in members] for side, members in parsed.sides.items()}
    # A separate opt-in timeline carries current item evidence. Keep trained
    # feature extraction, ordinary replay reports and lake schemas untouched.
    timeline = Timeline(report["perspective"], mechanics=True)
    try:
        for line in public_log(log).splitlines():
            timeline.feed(line)
    except ParseError:
        report["mechanics"]["reason"] = "Current-item timeline could not be reconstructed safely."
        if team is not None:
            raise TeamImportError(report["mechanics"]["reason"]) from None
        return report
    payload = {"perspective": report["perspective"], "sheets": sheets,
               "turns": [{k: t[k] for k in ("turn", "start", "start_context", "events")} for t in timeline.turns]}
    if team is not None:
        check_team_text(team)
        payload["team"] = team
    try:
        rows = run_calculator(payload)
        if not isinstance(rows, list) or len(rows) != len(report["turns"]) or any(
                row.get("turn") != t["turn"] for row, t in zip(rows, report["turns"], strict=True)):
            raise ValueError("invalid mechanics response")
    except TeamImportError:
        raise
    except (OSError, subprocess.SubprocessError, ValueError, AttributeError):
        if team is not None:
            raise TeamImportError(INSTALL) from None
        return report
    report["mechanics"] = {"available": True, "engine": "@smogon/calc 0.12.0 Champions + M-D supplement v1",
                           "reason": None}
    if team is not None:
        report["mechanics"]["team_matched"] = True
    for row, turn in zip(rows, report["turns"], strict=True):
        turn["mechanics"] = row
    return report
