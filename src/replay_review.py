"""Post-battle public-log review; observations, not counterfactual move ratings."""
import argparse
from collections import Counter
from dataclasses import asdict, dataclass, field
from html.parser import HTMLParser
import json
from pathlib import Path
import re

from src.replay_parser import ParseError, SIDES, parse_replay, read_dataset, species

MAX_BYTES = 8 * 1024 * 1024
SLOT = re.compile(r"(p[12][ab])(?::.*)?")
HP = re.compile(r"(\d+)/(\d+)(?: (brn|par|psn|tox|slp|frz))?")
STATUSES = {"brn", "par", "psn", "tox", "slp", "frz"}
BOOST_STATS = ("atk", "def", "spa", "spd", "spe", "accuracy", "evasion")
TERRAINS = {"Grassy Terrain", "Psychic Terrain", "Electric Terrain", "Misty Terrain"}
FIELD_EFFECTS = TERRAINS | {"Trick Room", "Gravity", "Wonder Room", "Magic Room"}
SIDE_EFFECTS = {"Tailwind", "Reflect", "Light Screen", "Aurora Veil", "Toxic Spikes",
                "Spikes", "Stealth Rock", "Sticky Web", "Safeguard", "Mist"}
WEATHERS = {"SunnyDay", "RainDance", "Sandstorm", "Snowscape", "Hail", "DesolateLand",
            "PrimordialSea", "DeltaStream"}


def effect_name(value):
    return value.removeprefix("move: ").removeprefix("ability: ")

LIMITATIONS = [
    "Public replay observations only; HP fractions may be rounded.",
    "Turn boundaries include logged events, not reconstructed private decision requests.",
    "A missed, blocked or failed move or a faint is not proof of a misplay.",
    "No full battle simulation, alternative move rating, or causal win explanation yet.",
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
    boosts: dict = field(default_factory=lambda: dict.fromkeys(BOOST_STATS, 0))

    def hp(self, condition):
        # Private current/max pair only for comparing like-for-like displayed
        # HP readings. Not a dataclass field: leave serialized states unchanged.
        self._observed_hp = None
        if condition == "0 fnt":
            self.hp_fraction, self.fainted, self.status = 0.0, True, None
            return
        # Downloaded Showdown HTML stores fractional HP with an escaped slash.
        # Normalize only the HP field, not arbitrary log content.
        match = HP.fullmatch(condition.replace(r"\/", "/"))
        if not match:
            # Unknown HP is not the same as full HP.
            self.hp_fraction = None
            self.status = None
            return
        current, maximum = int(match[1]), int(match[2])
        if maximum <= 0 or not 0 <= current <= maximum:
            raise ParseError("invalid HP fraction")
        self._observed_hp = (current, maximum)
        self.hp_fraction = current / maximum
        self.status = match[3]
        self.fainted = current == 0


class Timeline:
    def __init__(self, perspective, mechanics=False):
        self.side = perspective
        self.mechanics = mechanics
        self.held_items = {}
        self.mechanics_move_count = 0
        self.active = {}
        self.turns = []
        self.turn = None
        self._large_damage = {}
        self.started = False
        self.finished = False
        self.unknown_events = Counter()
        self.weather = None
        self.field_effects = set()
        self.side_effects = {s: set() for s in SIDES}
        self.prior_moves = {s: Counter() for s in SIDES}
        self.mega_observed = dict.fromkeys(SIDES, False)
        self.revealed_items = {s: set() for s in SIDES}
        self.revealed_abilities = {s: set() for s in SIDES}

    def snapshot(self):
        result = {k: asdict(v) for k, v in sorted(self.active.items())}
        if self.mechanics:
            for k, v in self.active.items():
                result[k]["observed"] = dict(v.observed)
        return result

    def context(self):
        # Fresh containers: later mutations cannot change previously captured state.
        return {"weather": self.weather, "field_effects": sorted(self.field_effects),
                "side_effects": {s: sorted(self.side_effects[s]) for s in SIDES},
                "prior_move_counts": {s: dict(self.prior_moves[s]) for s in SIDES},
                "mega_observed": dict(self.mega_observed),
                "revealed_items": {s: sorted(self.revealed_items[s]) for s in SIDES},
                "revealed_abilities": {s: sorted(self.revealed_abilities[s]) for s in SIDES}}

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
        self.turn["end_context"] = self.context()
        counts = Counter(e["side"] for e in self.turn["events"] if e["kind"] == "faint")
        own = counts[self.side]
        other = sum(counts.values()) - own
        if own > other:
            self.note("unfavorable_faint_exchange",
                      f"Your side lost {own} Pokémon and the opponent lost {other} in this logged turn. Review the preceding actions; this alone does not establish a mistake.",
                      own_faints=own, opponent_faints=other)
        # Restrict coaching to an observed, nonfatal same-slot HP reading
        # for an unchanged active identity. At most one point per turn.
        changed_slots = set()
        for event in self.turn["events"]:
            if event["kind"] in ("entry", "form_change", "position_swap", "faint"):
                changed_slots.add(event["slot"])
                if event["kind"] == "position_swap":
                    changed_slots.add(event["other_slot"])
        candidates = [(s, evidence) for s, evidence in self._large_damage.items()
                      if s not in changed_slots]
        if candidates:
            s, (species_name, before, after, loss) = max(candidates, key=lambda pair: pair[1][3])
            self.note("large_observed_hp_loss",
                      f"{species_name}'s displayed HP fell from {before:.1%} to {after:.1%} "
                      f"in one logged damage event (about {loss * 100:.1f} percentage points). "
                      "Review the surrounding effects and any supported defensive scenario. "
                      "The reading does not establish which action caused it or whether the decision was poor.",
                      slot=s, previous_hp_fraction=before, hp_fraction=after,
                      displayed_hp_loss_pp=round(loss * 100, 6))
        self.turns.append(self.turn)
        self.turn = None
        self._large_damage.clear()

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
            self.mechanics_move_count = 0
            self.turn = {"turn": int(a[0]), "start": self.snapshot(), "start_context": self.context(), "events": [],
                         "review_points": []}
        elif kind in ("switch", "drag"):
            s = slot(a[0])
            pokemon = Active(label(species(a[1])))
            pokemon.hp(a[2])
            if any(t in ("[from] Baton Pass", "[from] move: Baton Pass") for t in a[3:]):
                pokemon.boosts = dict(self.active[s].boosts) if s in self.active else dict.fromkeys(BOOST_STATS)
            if self.mechanics:
                pokemon.observed = {"item": self.held_items.get((s[:2], pokemon.species)),
                                    "item_lost_this_entry": False, "ability": None,
                                    "ability_uncertain": False,
                                    "entry_turn": 1 if self.turn is None else None}
            self.active[s] = pokemon
            self.event("entry", slot=s, species=pokemon.species, forced_drag=kind == "drag",
                       hp_fraction=pokemon.hp_fraction)
        elif kind in ("detailschange", "-formechange"):
            s, mon = self.actor(a[0])
            mon.species = label(species(a[1]))
            mon._observed_hp = None  # prior reading was for a different form
            if self.mechanics:
                # Form changes retain the publicly known item but not the old ability.
                self.held_items[(s[:2], mon.species)] = mon.observed["item"]
                mon.observed.update(ability=None, ability_uncertain=False,
                                    item_lost_this_entry=False)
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
        elif kind in ("-boost", "-unboost", "-setboost"):
            s, mon = self.actor(a[0])
            stat = a[1]
            if stat not in BOOST_STATS:
                self.unknown_events["untracked_stat"] += 1
                return
            try:
                amount = int(a[2])
            except ValueError:
                raise ParseError("invalid boost amount") from None
            if not -6 <= amount <= 6 or (kind != "-setboost" and amount < 0):
                raise ParseError("invalid boost amount")
            current = mon.boosts[stat]
            mon.boosts[stat] = (amount if kind == "-setboost" else
                                None if current is None else
                                max(-6, min(6, current + (amount if kind == "-boost" else -amount))))
            self.event("boost_change", slot=s, stat=stat, stage=mon.boosts[stat])
        elif kind in ("-clearboost", "-clearnegativeboost", "-clearpositiveboost", "-invertboost", "-clearallboost"):
            mons = list(self.active.values()) if kind == "-clearallboost" else [self.actor(a[0])[1]]
            for mon in mons:
                for stat, value in mon.boosts.items():
                    if kind in ("-clearboost", "-clearallboost"):
                        mon.boosts[stat] = 0
                    elif value is not None:
                        if kind == "-clearnegativeboost":
                            mon.boosts[stat] = max(0, value)
                        elif kind == "-clearpositiveboost":
                            mon.boosts[stat] = min(0, value)
                        else:
                            mon.boosts[stat] = -value
            self.event("boost_reset", operation=kind[1:])
        elif kind in ("-copyboost", "-swapboost"):
            _, target = self.actor(a[0])
            _, source = self.actor(a[1])
            # Protocol may specify a comma-separated stat subset.
            selected = BOOST_STATS if len(a) < 3 or a[2].startswith("[") else tuple(x.strip() for x in a[2].split(","))
            if any(stat not in BOOST_STATS for stat in selected):
                target.boosts = dict.fromkeys(BOOST_STATS)
                if kind == "-swapboost":
                    source.boosts = dict.fromkeys(BOOST_STATS)
                self.unknown_events["untracked_boost_transfer"] += 1
            else:
                for stat in selected:
                    if kind == "-swapboost":
                        target.boosts[stat], source.boosts[stat] = source.boosts[stat], target.boosts[stat]
                    else:
                        target.boosts[stat] = source.boosts[stat]
            self.event("boost_transfer", operation=kind[1:])
        elif kind == "-weather":
            # 'upkeep' reports do not imply a new weather or fresh duration.
            value = a[0]
            self.weather = value if value in WEATHERS else None
            if value not in WEATHERS and value != "none":
                self.unknown_events["untracked_weather"] += 1
            self.event("weather", weather=self.weather)
        elif kind in ("-fieldstart", "-fieldend"):
            effect = effect_name(a[0])
            if effect not in FIELD_EFFECTS:
                self.unknown_events["untracked_field_effect"] += 1
                return
            if kind == "-fieldstart":
                if effect in TERRAINS:
                    self.field_effects.difference_update(TERRAINS)
                self.field_effects.add(effect)
            else:
                self.field_effects.discard(effect)
            self.event("field_effect", effect=effect, active=kind == "-fieldstart")
        elif kind in ("-sidestart", "-sideend"):
            side = a[0].split(":", 1)[0]
            if side not in SIDES:
                raise ParseError("invalid side effect target")
            effect = effect_name(a[1])
            if effect not in SIDE_EFFECTS:
                self.unknown_events["untracked_side_effect"] += 1
                return
            if kind == "-sidestart":
                self.side_effects[side].add(effect)
            else:
                self.side_effects[side].discard(effect)
            self.event("side_effect", side=side, effect=effect, active=kind == "-sidestart")
        elif kind in ("-ability", "-item", "-enditem", "-mega"):
            s, mon = self.actor(a[0])
            if kind == "-mega":
                self.mega_observed[s[:2]] = True
            elif kind == "-ability":
                self.revealed_abilities[s[:2]].add(label(a[1]))
            else:
                self.revealed_items[s[:2]].add(label(a[1]))
            if self.mechanics:
                if kind == "-ability":
                    ability = label(a[1])
                    if ability != mon.observed["ability"]:
                        mon.observed["item_lost_this_entry"] = False
                    mon.observed.update(ability=ability, ability_uncertain=False)
                    if ability != "Unburden":
                        mon.observed["item_lost_this_entry"] = False
                elif kind == "-mega" and len(a) >= 3 and not a[2].startswith("["):
                    # The public Mega announcement identifies the stone.
                    current = label(a[2])
                    mon.observed.update(item=current, item_lost_this_entry=False)
                    self.held_items[(s[:2], mon.species)] = current
                elif kind in ("-item", "-enditem"):
                    # Empty string means observed no item; None means unknown.
                    current = label(a[1]) if kind == "-item" else ""
                    mon.observed.update(item=current, item_lost_this_entry=kind == "-enditem")
                    self.held_items[(s[:2], mon.species)] = current
            self.event("public_reveal", slot=s, reveal_type=kind[1:])
        elif kind == "-endability" and self.mechanics:
            _, mon = self.actor(a[0])
            mon.observed.update(ability=None, ability_uncertain=True, item_lost_this_entry=False)
        elif kind in ("-damage", "-heal", "-sethp"):
            # -sethp can update more than one slot. Do not treat tags as targets.
            pairs = [(a[0], a[1])]
            if kind == "-sethp" and len(a) >= 4 and SLOT.fullmatch(a[2]):
                pairs.append((a[2], a[3]))
            for target, condition in pairs:
                s, mon = self.actor(target)
                before = mon.hp_fraction
                previous_hp = getattr(mon, "_observed_hp", None)
                mon.hp(condition)
                reading = mon._observed_hp
                if (self.turn is not None and kind == "-damage" and s.startswith(self.side)
                        and previous_hp and reading and previous_hp[1] == reading[1]
                        and reading[0] > 0 and 2 * (previous_hp[0] - reading[0]) >= reading[1]):
                    loss = (previous_hp[0] - reading[0]) / reading[1]
                    if s not in self._large_damage or loss > self._large_damage[s][3]:
                        self._large_damage[s] = (mon.species, before, mon.hp_fraction, loss)
                # Untagged damage is only a candidate for direct attribution;
                # consumers must still verify a uniquely matching move/target.
                evidence = {"direct": kind == "-damage" and len(a) == 2} if self.mechanics else {}
                self.event(kind[1:], slot=s, species=mon.species, previous_hp_fraction=before,
                           hp_fraction=mon.hp_fraction, **evidence)
        elif kind in ("-status", "-curestatus"):
            s, mon = self.actor(a[0])
            if a[1] not in STATUSES:
                raise ParseError("unsupported status")
            mon.status = a[1] if kind == "-status" else None
            self.event("status", slot=s, species=mon.species, status=mon.status)
        elif kind == "faint":
            s, mon = self.actor(a[0])
            mon.hp_fraction, mon.fainted, mon.status = 0.0, True, None
            mon._observed_hp = None
            self.event("faint", slot=s, side=s[:2], species=mon.species)
        elif kind == "move":
            s, mon = self.actor(a[0])
            # A target can be absent, a side, or a specific slot. Never infer all targets.
            target = SLOT.fullmatch(a[2]) if len(a) > 2 else None
            move = label(a[1])
            # Optional calculator gets the state just before the logged action,
            # never the subsequent damage, crit, reveal or outcome.
            if self.mechanics:
                self.mechanics_move_count += 1
                if self.mechanics_move_count > 24:
                    raise ParseError("mechanics action snapshot limit")
            evidence = {"move_start": self.snapshot(), "move_context": self.context()} if self.mechanics else {}
            self.prior_moves[s[:2]][move] += 1
            self.event("move", slot=s, species=mon.species, move=move,
                       target_slot=target[1] if target else None, **evidence)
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
                self.note("critical_hit_received", f"{mon.species} received a critical hit. Some critical hits are guaranteed; the log alone does not establish whether randomness caused the outcome or whether the decision was poor.", slot=s)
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
        "schema_version": 2, "format": parsed.format, "regulation": parsed.regulation,
        "perspective": perspective,
        "result": "tie" if parsed.result == "tie" else "win" if parsed.winner_side == perspective else "loss",
        "turn_count": len(timeline.turns), "review_point_counts": dict(counts),
        "untracked_mechanic_counts": dict(timeline.unknown_events),
        "preview": {s: [{"species": label(m.species), "disclosed": m.set_data is not None}
                        for m in parsed.sides[s]] for s in SIDES},
        "turns": timeline.turns, "limitations": LIMITATIONS + [
            "Boost stages and field effects follow observed protocol events; durations and layers are not inferred.",
            "Revealed move, item and ability sets summarize earlier public events, not current ownership or legal choices."
        ],
    }


class ReplayHTML(HTMLParser):
    """Read Showdown's inert battle-log-data script, never execute the document."""

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.found = False
        self.active = False
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag != "script":
            return
        attributes = dict(attrs)
        if "battle-log-data" not in (attributes.get("class") or "").split():
            return
        if (self.found or len(attributes) != len(attrs)
                or (attributes.get("type") or "").lower() != "text/plain"
                or "src" in attributes):
            raise ParseError("invalid or ambiguous HTML battle log")
        self.found = self.active = True

    def handle_data(self, data):
        if self.active:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self.active:
            self.active = False

    def log(self):
        if not self.found or self.active or not self.parts:
            raise ParseError("expected one complete Showdown HTML battle-log-data block")
        # Script data is raw text: do not HTML-unescape protocol content.
        return "".join(self.parts)


def decode_replay(content, kind):
    """Accept only known replay containers; preserve the underlying log."""
    if not isinstance(content, str) or len(content.encode("utf-8")) > MAX_BYTES:
        raise ParseError("input file exceeds size limit or is malformed")
    if kind == "json":
        data = json.loads(content)
        if not isinstance(data, dict) or not isinstance(data.get("log"), str):
            raise ParseError("expected Showdown replay JSON with log")
        return data["log"]
    if kind == "html":
        parser = ReplayHTML()
        parser.feed(content)
        parser.close()
        return parser.log()
    if kind == "log":
        return content
    raise ParseError("unsupported replay container")


def read_log(path, battle_id=None):
    if path.stat().st_size > (64 * MAX_BYTES if battle_id else MAX_BYTES):
        raise ParseError("input file exceeds size limit")
    if battle_id:
        data = read_dataset(path)
        row = data.get(battle_id)
        if not isinstance(row, list) or len(row) != 2 or not isinstance(row[1], str):
            raise ParseError("battle ID missing or malformed")
        return row[1]
    kind = {".json": "json", ".html": "html", ".htm": "html"}.get(path.suffix.lower(), "log")
    return decode_replay(path.read_text(encoding="utf-8"), kind)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True, help="Local completed Showdown .html, .json or .log")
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
