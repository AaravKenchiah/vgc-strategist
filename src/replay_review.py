"""Post-battle public-log review; observations, not counterfactual move ratings."""
import argparse
from collections import Counter
from dataclasses import asdict, dataclass
import json
from pathlib import Path
import re

from src.replay_parser import ParseError, SIDES, parse_replay, read_dataset, species

MAX_BYTES = 8 * 1024 * 1024
SLOT = re.compile(r"(p[12][ab])(?::.*)?")
HP = re.compile(r"(\d+)/(\d+)(?: (brn|par|psn|tox|slp|frz))?")
STATUSES = {"brn", "par", "psn", "tox", "slp", "frz"}
LIMITATIONS = [
    "Public replay observations only; HP fractions may be rounded.",
    "Turn boundaries include logged events, not reconstructed private decision requests.",
    "A missed, blocked or failed move or a faint is not proof of a misplay.",
    "No damage simulation, alternative move rating, or causal win explanation yet.",
    "Untracked mechanics, hidden sets, unseen reserves and random outcomes limit conclusions.",
]


def public_log(log):
    """Use only the public branch of a Showdown split event."""
    lines = log.splitlines()
    out = []
    i = 0
    while i < len(lines):
        if lines[i].startswith("|split|"):
            if (i + 2 >= len(lines) or not lines[i + 1].startswith("|")
                    or not lines[i + 2].startswith("|")
                    or lines[i + 2].startswith("|split|")
                    or lines[i + 1].startswith("|split|")):
                raise ParseError("malformed visibility split")
            out.append(lines[i + 2])
            i += 3
        else:
            out.append(lines[i])
            i += 1
    return "\n".join(out)


def label(value):
    """Keep bounded plain protocol labels; never serialize chat or slot nicknames."""
    if not value or len(value) > 90 or any(not c.isprintable() or c in "<>|" for c in value):
        raise ParseError("invalid public label")
    return value


def slot(value):
    found = SLOT.fullmatch(value)
    if not found:
        raise ParseError("unsupported active position")
    return found[1]


@dataclass
class Active:
    species: str
    hp_fraction: float | None = None
    status: str | None = None
    fainted: bool = False

    def hp(self, condition):
        if condition == "0 fnt":
            self.hp_fraction, self.fainted, self.status = 0.0, True, None
            return
        match = HP.fullmatch(condition)
        if not match:
            # Unknown HP is not the same as full HP.
            self.hp_fraction = None
            self.status = None
            return
        current, maximum = int(match[1]), int(match[2])
        if maximum <= 0 or not 0 <= current <= maximum:
            raise ParseError("invalid HP fraction")
        self.hp_fraction = current / maximum
        self.status = match[3]
        self.fainted = current == 0


class Timeline:
    def __init__(self, perspective):
        self.side = perspective
        self.active = {}
        self.turns = []
        self.turn = None
        self.started = False
        self.finished = False
        self.unknown_events = Counter()

    def snapshot(self):
        return {k: asdict(v) for k, v in sorted(self.active.items())}

    def actor(self, value):
        s = slot(value)
        if s not in self.active:
            raise ParseError("unresolved active reference")
        return s, self.active[s]

    def event(self, kind, **fields):
        if self.turn is not None:
            self.turn["events"].append({"kind": kind, **fields})

    def note(self, category, explanation, **evidence):
        if self.turn is not None:
            self.turn["review_points"].append({"category": category, "explanation": explanation,
                                               "evidence": evidence})

    def close_turn(self):
        if self.turn is None:
            return
        self.turn["end"] = self.snapshot()
        counts = Counter(e["side"] for e in self.turn["events"] if e["kind"] == "faint")
        own = counts[self.side]
        other = sum(counts.values()) - own
        if own > other:
            self.note("unfavorable_faint_exchange",
                      f"Your side lost {own} Pokémon and the opponent lost {other} in this logged turn. Review the preceding actions; this alone does not establish a mistake.",
                      own_faints=own, opponent_faints=other)
        self.turns.append(self.turn)
        self.turn = None

    def feed(self, line):
        p = line.split("|")
        if len(p) < 2 or p[0]:
            return
        kind, a = p[1], p[2:]
        if kind == "start":
            self.started = True
            return
        if not self.started or self.finished:
            return
        if kind in ("win", "tie"):
            self.close_turn()
            self.finished = True
            return
        try:
            self.event_line(kind, a)
        except IndexError:
            raise ParseError("malformed battle event") from None

    def event_line(self, kind, a):
        if kind == "turn":
            self.close_turn()
            self.turn = {"turn": int(a[0]), "start": self.snapshot(), "events": [],
                         "review_points": []}
        elif kind in ("switch", "drag"):
            s = slot(a[0])
            pokemon = Active(label(species(a[1])))
            pokemon.hp(a[2])
            self.active[s] = pokemon
            self.event("entry", slot=s, species=pokemon.species, forced_drag=kind == "drag",
                       hp_fraction=pokemon.hp_fraction)
        elif kind in ("detailschange", "-formechange"):
            s, mon = self.actor(a[0])
            mon.species = label(species(a[1]))
            self.event("form_change", slot=s, species=mon.species)
        elif kind == "swap":
            s, mon = self.actor(a[0])
            if a[1] not in ("0", "1"):
                raise ParseError("unsupported active swap")
            other = s[:2] + ("a" if a[1] == "0" else "b")
            if other not in self.active:
                raise ParseError("unresolved active swap")
            self.active[s], self.active[other] = self.active[other], mon
            self.event("position_swap", slot=s, other_slot=other)
        elif kind in ("-damage", "-heal", "-sethp"):
            # -sethp can update more than one slot. Do not treat tags as targets.
            pairs = [(a[0], a[1])]
            if kind == "-sethp" and len(a) >= 4 and SLOT.fullmatch(a[2]):
                pairs.append((a[2], a[3]))
            for target, condition in pairs:
                s, mon = self.actor(target)
                before = mon.hp_fraction
                mon.hp(condition)
                self.event(kind[1:], slot=s, species=mon.species, previous_hp_fraction=before,
                           hp_fraction=mon.hp_fraction)
        elif kind in ("-status", "-curestatus"):
            s, mon = self.actor(a[0])
            if a[1] not in STATUSES:
                raise ParseError("unsupported status")
            mon.status = a[1] if kind == "-status" else None
            self.event("status", slot=s, species=mon.species, status=mon.status)
        elif kind == "faint":
            s, mon = self.actor(a[0])
            mon.hp_fraction, mon.fainted, mon.status = 0.0, True, None
            self.event("faint", slot=s, side=s[:2], species=mon.species)
        elif kind == "move":
            s, mon = self.actor(a[0])
            # A target can be absent, a side, or a specific slot. Never infer all targets.
            target = SLOT.fullmatch(a[2]) if len(a) > 2 else None
            self.event("move", slot=s, species=mon.species, move=label(a[1]),
                       target_slot=target[1] if target else None)
        elif kind in ("-miss", "-fail", "-immune", "cant", "-crit", "-block"):
            # These reference different roles by event type. Do not assign a missed
            # target or crit to a specific prior action without reliable causality.
            s, mon = self.actor(a[0])
            self.event("signal", signal=kind.lstrip("-"), slot=s, species=mon.species)
            if kind == "-miss" and s.startswith(self.side):
                self.note("missed_move", f"{mon.species} missed. A miss can reflect accuracy or other mechanics, not necessarily a poor decision.", slot=s)
            elif kind in ("-fail", "cant") and s.startswith(self.side):
                self.note("action_interrupted", f"The log reports a failed or prevented action involving {mon.species}. Review the surrounding events and available information.", slot=s, signal=kind.lstrip("-"))
            elif kind == "-crit" and s.startswith(self.side):
                self.note("critical_hit_received", f"{mon.species} received a critical hit. Account for randomness before assessing the decision.", slot=s)
        elif kind == "-activate" and len(a) > 1 and a[1] == "move: Protect":
            s, mon = self.actor(a[0])
            self.event("signal", signal="protect_activated", slot=s, species=mon.species)
        elif kind.startswith("-") or kind in ("replace", "cant"):
            self.unknown_events[kind if re.fullmatch(r"-[a-z]{1,40}", kind) else "other"] += 1


def review(log, perspective):
    if perspective not in SIDES:
        raise ValueError("choose p1 or p2")
    if not isinstance(log, str) or len(log.encode("utf-8")) > MAX_BYTES:
        raise ParseError("replay log too large or malformed")
    safe_log = public_log(log)
    # Existing parser rejects unsupported identity changes and incomplete openings.
    parsed = parse_replay("review", [0, safe_log], "review", "Showdown review")
    if parsed.result not in ("win", "tie"):
        raise ParseError("completed replay with resolved result required")
    timeline = Timeline(perspective)
    for line in safe_log.splitlines():
        timeline.feed(line)
    if not timeline.finished or not timeline.turns:
        raise ParseError("completed turn timeline required")
    counts = Counter(p["category"] for t in timeline.turns for p in t["review_points"])
    return {
        "schema_version": 1, "format": parsed.format, "regulation": parsed.regulation,
        "perspective": perspective,
        "result": "tie" if parsed.result == "tie" else "win" if parsed.winner_side == perspective else "loss",
        "turn_count": len(timeline.turns), "review_point_counts": dict(counts),
        "untracked_mechanic_counts": dict(timeline.unknown_events),
        "turns": timeline.turns, "limitations": LIMITATIONS,
    }


def read_log(path, battle_id=None):
    if path.stat().st_size > (64 * MAX_BYTES if battle_id else MAX_BYTES):
        raise ParseError("input file exceeds size limit")
    if battle_id:
        data = read_dataset(path)
        row = data.get(battle_id)
        if not isinstance(row, list) or len(row) != 2 or not isinstance(row[1], str):
            raise ParseError("battle ID missing or malformed")
        return row[1]
    if path.suffix.lower() == ".json":
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or not isinstance(data.get("log"), str):
            raise ParseError("expected Showdown replay JSON with log")
        return data["log"]
    return path.read_text(encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True, help="Local completed Showdown .json or .log")
    parser.add_argument("--side", required=True, choices=SIDES)
    parser.add_argument("--battle-id", help="Select one replay from a local dataset JSON")
    parser.add_argument("--model", type=Path, help="Optional locally trained public-board model JSON")
    args = parser.parse_args()
    try:
        report = review(read_log(args.input, args.battle_id), args.side)
        if args.model:
            from src.review_model import annotate
            report = annotate(report, json.loads(args.model.read_text(encoding="utf-8")))
        print(json.dumps(report, indent=2))
    except (ValueError, OSError, UnicodeError) as exc:
        # No raw protocol lines or user-supplied names in CLI errors.
        parser.exit(1, "Review unavailable: " + (str(exc) if isinstance(exc, ParseError) else "invalid input file") + "\n")


if __name__ == "__main__":
    main()
