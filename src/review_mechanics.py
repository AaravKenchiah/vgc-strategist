"""Invoke the optional pinned local Champions damage calculator once per replay."""
import json
import subprocess

from src.replay_parser import ROOT, ParseError, parse_replay
from src.replay_review import (Timeline, public_log, FIELD_EFFECTS, SIDE_EFFECTS,
                               WEATHERS, SIDES, effect_name, label, slot)

SCRIPT = ROOT / "mechanics/review.cjs"
MAX_TEAM_CHARS = 24000
INSTALL = "Install Node.js and run npm ci --prefix mechanics to enable mechanics review."


class MechanicsTimeline(Timeline):
    """Opt-in guard for observed effects omitted by the frozen review parser.

    Track only recorded protocol state, with slot-local volatile effects and
    exact scoped ends. Never use later events or disclose arbitrary labels.
    The ordinary timeline and model's features remain unchanged.
    """

    MAX_UNRESOLVED_EFFECTS = 128

    def __init__(self, perspective):
        super().__init__(perspective, mechanics=True)
        self._opening = True
        self._unknown_weather = False
        self._unknown_field = set()
        self._unknown_side = {side: set() for side in SIDES}
        self._volatile = {}
        self._singleturn = {}
        self._singlemove = {}

    def context(self):
        context = super().context()
        gaps = []
        if self._unknown_weather:
            gaps.append("untracked_weather")
        if self._unknown_field:
            gaps.append("untracked_field_effect")
        if any(self._unknown_side.values()):
            gaps.append("untracked_side_effect")
        if any(self._volatile.values()):
            gaps.append("untracked_active_effect")
        if any(self._singleturn.values()) or any(self._singlemove.values()):
            gaps.append("untracked_action_effect")
        context["mechanics_context_complete"] = not gaps
        context["mechanics_context_gaps"] = gaps
        return context

    @staticmethod
    def _update_effect(effects, key, start):
        if start:
            effects.add(key)
        else:
            effects.discard(key)

    def event_line(self, kind, args):
        # A single-turn effect expires at the next turn boundary; a single-move
        # effect remains part of the before-action context until that actor moves.
        if kind == "turn":
            self._singleturn.clear()
        # Only a complete first deployment with explicitly tracked stage
        # events can certify an opening. Never extend this across a turn.
        if self._opening and kind != "turn":
            if kind == "switch":
                self._opening = slot(args[0]) not in self.active and len(args) == 3
            elif kind not in ("", "t:", "-boost", "-unboost", "-setboost"):
                self._opening = False
        super().event_line(kind, args)
        if kind == "turn":
            if (self._opening and self.turn["turn"] == 1 and len(self.active) == 4
                    and not self.unknown_events and self.turn["start_context"]["mechanics_context_complete"]):
                self.turn["start_context"]["uninterrupted_opening"] = True
            self._opening = False
        if kind == "-weather":
            self._unknown_weather = args[0] not in WEATHERS and args[0] != "none"
        elif kind in ("-fieldstart", "-fieldend"):
            effect = effect_name(args[0])
            if effect not in FIELD_EFFECTS:
                self._update_effect(self._unknown_field, label(effect), kind == "-fieldstart")
        elif kind in ("-sidestart", "-sideend"):
            side = args[0].split(":", 1)[0]
            effect = effect_name(args[1])
            if effect not in SIDE_EFFECTS:
                self._update_effect(self._unknown_side[side], label(effect), kind == "-sidestart")
        elif kind in ("-start", "-end", "-singleturn", "-singlemove"):
            position, _ = self.actor(args[0])
            effect = label(effect_name(args[1]))
            if kind == "-end":
                # An exact explicit end can clear an effect of the same name
                # on this occupant, not unrelated effects or other slots.
                for state in (self._volatile, self._singleturn, self._singlemove):
                    state.get(position, set()).discard(effect)
            else:
                state = {"-start": self._volatile, "-singleturn": self._singleturn,
                         "-singlemove": self._singlemove}[kind]
                state.setdefault(position, set()).add(effect)
        elif kind == "-ability" and self.turn is not None and self.turn["events"]:
            last = self.turn["events"][-1]
            if last.get("kind") == "public_reveal" and last.get("reveal_type") == "ability":
                try:
                    position, mon = self.actor(args[0])
                    last["species"] = mon.species
                    last["ability"] = label(args[1])
                    last["slot"] = position
                except (IndexError, ParseError, KeyError, TypeError):
                    last["ability_unresolved"] = True
        elif kind in ("-item", "-enditem") and self.turn is not None and self.turn["events"]:
            last = self.turn["events"][-1]
            expected = "item" if kind == "-item" else "enditem"
            if last.get("kind") == "public_reveal" and last.get("reveal_type") == expected:
                try:
                    position, mon = self.actor(args[0])
                    last["species"] = mon.species
                    last["slot"] = position
                    if kind == "-item":
                        last["item"] = label(args[1])
                    else:
                        last["item"] = ""
                        last["item_lost"] = True
                except (IndexError, ParseError, KeyError, TypeError):
                    last["item_unresolved"] = True
        elif kind == "-endability" and self.turn is not None:
            try:
                position, mon = self.actor(args[0])
                self.turn["events"].append({"kind": "ability_uncertain", "slot": position,
                                            "species": mon.species})
            except (IndexError, ParseError, KeyError, TypeError):
                self.turn["events"].append({"kind": "ability_uncertain", "ability_unresolved": True})
        elif kind in ("switch", "drag", "faint"):
            position = slot(args[0])
            # A normal entry clears the departing occupant's effects. Baton
            # Pass may transfer some; keep all unresolved ones conservatively.
            if kind == "faint" or not any(t in ("[from] Baton Pass", "[from] move: Baton Pass")
                                           for t in args[3:]):
                for state in (self._volatile, self._singleturn, self._singlemove):
                    state.pop(position, None)
        elif kind == "swap":
            position = slot(args[0])
            other = position[:2] + ("a" if args[1] == "0" else "b")
            for state in (self._volatile, self._singleturn, self._singlemove):
                state[position], state[other] = state.get(other, set()), state.get(position, set())
        elif kind == "move":
            self._singlemove.pop(slot(args[0]), None)

        total = len(self._unknown_field) + sum(map(len, self._unknown_side.values()))
        total += sum(len(effects) for state in (self._volatile, self._singleturn, self._singlemove)
                     for effects in state.values())
        if total > self.MAX_UNRESOLVED_EFFECTS:
            raise ParseError("mechanics unresolved effect limit")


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
    timeline = MechanicsTimeline(report["perspective"])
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
