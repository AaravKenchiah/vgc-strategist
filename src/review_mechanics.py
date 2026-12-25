"""Invoke the optional pinned local Champions damage calculator once per replay."""
import json
import subprocess

from src.replay_parser import ROOT, parse_replay
from src.replay_review import public_log

SCRIPT = ROOT / "mechanics/review.cjs"


def attach_mechanics(report, log):
    report["mechanics"] = {"available": False, "reason": "Install Node.js and run npm ci --prefix mechanics to enable mechanics review."}
    if report["regulation"] != "M-D":
        report["mechanics"]["reason"] = "Mechanics review currently supports Regulation M-D only."
        return report
    if len(report["turns"]) > 100:
        report["mechanics"]["reason"] = "Mechanics pilot supports up to 100 logged turns."
        return report
    parsed = parse_replay("mechanics", [0, public_log(log)], "review")
    # Only disclose pre-start sheet move names. Do not use future form aliases,
    # selections, names, or outcomes from the completed parser report.
    sheets = {side: [{"species": m.species, "moves": list(m.set_data.moves) if m.set_data else []}
                     for m in members] for side, members in parsed.sides.items()}
    payload = {"perspective": report["perspective"], "sheets": sheets,
               "turns": [{k: t[k] for k in ("turn", "start", "start_context", "events")} for t in report["turns"]]}
    try:
        result = subprocess.run(["node", str(SCRIPT)], input=json.dumps(payload), text=True,
                                capture_output=True, timeout=12, check=True, cwd=ROOT)
        rows = json.loads(result.stdout)
        if not isinstance(rows, list) or len(rows) != len(report["turns"]) or any(
                row.get("turn") != t["turn"] for row, t in zip(rows, report["turns"], strict=True)):
            raise ValueError("invalid mechanics response")
    except (OSError, subprocess.SubprocessError, ValueError, AttributeError):
        return report
    report["mechanics"] = {"available": True, "engine": "@smogon/calc 0.12.0 Champions",
                           "reason": None}
    for row, turn in zip(rows, report["turns"], strict=True):
        turn["mechanics"] = row
    return report
