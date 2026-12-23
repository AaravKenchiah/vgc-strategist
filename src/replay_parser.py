"""Parse historical Champions doubles replays without guessing hidden selections."""

import argparse
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
SIDES = ("p1", "p2")
FORMAT = re.compile(r"\[Gen 9 Champions\] VGC \d{4} Reg (M-[A-Z])(?: \(Bo3\))?")
SERIES = re.compile(r'Game (\d+).*?href="/(game-bestof3-[a-z0-9-]+)"')
POSITION = re.compile(r"(p[12])([ab])(?::.*)?")


class ParseError(ValueError):
    """A reason safe to report without replay content or player names."""


def key(value):
    return re.sub(r"[^a-z0-9]", "", value.lower())


def species(details):
    return details.split(",", 1)[0].strip()


def position(value):
    match = POSITION.fullmatch(value)
    if not match:
        raise ParseError("invalid active position")
    return match[1], 1 if match[2] == "a" else 2


@dataclass
class SetData:
    held_item: str | None
    ability: str | None
    nature: str | None
    level: int | None
    gender: str | None
    moves: tuple[str, ...]


@dataclass
class Selection:
    role: str
    lead_position: int | None
    first_seen_turn: int


@dataclass
class Member:
    species: str
    set_data: SetData | None = None
    selection: Selection | None = None
    forms: set[str] = field(default_factory=set, repr=False)


@dataclass
class Replay:
    battle_id: str
    source_dataset: str
    source_file: str
    replay_sha256: str
    uploaded_at: datetime
    format: str
    regulation: str
    series_id: str | None
    series_game_no: int | None
    result: str
    winner_side: str | None
    sides: dict[str, list[Member]]


def match_member(members, name, allow_forms=False):
    normalized = key(name)
    matches = [
        i for i, member in enumerate(members)
        if normalized == key(member.species) or
        (allow_forms and normalized in member.forms)
    ]
    if not normalized or len(matches) != 1:
        raise ParseError("ambiguous or unmatched species")
    return matches[0]


def parse_sheet(payload, members):
    """Match by unique normalized species; never assume sheet order equals preview."""
    entries = payload.split("]")
    if len(entries) != len(members):
        raise ParseError("incomplete team sheet")
    matched = set()
    for entry in entries:
        fields = entry.split("|")
        if len(fields) != 12:
            raise ParseError("unsupported packed set shape")
        name, explicit_species, item, ability, moves, nature = fields[:6]
        index = match_member(members, explicit_species or name)
        if index in matched:
            raise ParseError("duplicate team sheet species")
        matched.add(index)
        gender = fields[7] or None
        if gender not in (None, "M", "F", "N"):
            raise ParseError("invalid team sheet gender")
        try:
            level = int(fields[10]) if fields[10] else None
        except ValueError:
            raise ParseError("invalid team sheet level") from None
        if level is not None and not 1 <= level <= 100:
            raise ParseError("invalid team sheet level")
        move_list = tuple(moves.split(",")) if moves else ()
        if len(move_list) > 4 or any(not move.strip() for move in move_list):
            raise ParseError("invalid team sheet moves")
        # Empty or omitted packed fields are unknown. Do not infer defaults,
        # nor interpret Champions stat allocation fields as conventional EVs.
        members[index].set_data = SetData(
            item or None, ability or None, nature or None, level, gender, move_list
        )


def parse_replay(battle_id, record, source_file, source_dataset="VGC-Bench"):
    if not isinstance(battle_id, str) or not battle_id.strip():
        raise ParseError("invalid battle ID")
    if (not isinstance(record, list) or len(record) != 2
            or not isinstance(record[1], str)
            or type(record[0]) not in (int, float)):
        raise ParseError("malformed replay record")
    timestamp, log = record
    try:
        uploaded_at = datetime.fromtimestamp(timestamp, timezone.utc)
    except (ValueError, OverflowError, OSError):
        raise ParseError("invalid replay timestamp") from None

    sides = {side: [] for side in SIDES}
    sheets = {side: set() for side in SIDES}
    names = {}
    active = {}
    formats = set()
    gametypes = set()
    series = set()
    outcomes = []
    started = False
    turn = 0

    for line in log.splitlines():
        parts = line.split("|")
        if len(parts) < 2 or parts[0]:
            continue
        event = parts[1]
        if event == "player" and len(parts) >= 4 and parts[2] in SIDES and parts[3]:
            names[parts[2]] = parts[3]
        elif event == "tier" and len(parts) >= 3:
            formats.add(parts[2])
        elif event == "gametype" and len(parts) >= 3:
            gametypes.add(parts[2])
        elif event == "uhtml" and len(parts) >= 4 and parts[2] == "bestof":
            marker = SERIES.search(parts[3])
            if marker:
                game_no = int(marker[1])
                if not 1 <= game_no <= 3:
                    raise ParseError("invalid best-of-three game number")
                series.add((marker[2], game_no))
            else:
                raise ParseError("unrecognized series marker")
        elif event == "clearpoke" and not started:
            sides = {side: [] for side in SIDES}
            sheets = {side: set() for side in SIDES}
        elif event == "poke" and not started:
            if len(parts) < 4 or parts[2] not in SIDES or not key(species(parts[3])):
                raise ParseError("invalid preview entry")
            sides[parts[2]].append(Member(species(parts[3])))
        elif event == "showteam" and not started:
            if len(parts) < 4 or parts[2] not in SIDES:
                raise ParseError("invalid team sheet event")
            sheets[parts[2]].add("|".join(parts[3:]))
        elif event == "start":
            if started:
                raise ParseError("multiple starts")
            started = True
            for side, members in sides.items():
                if len(members) != 6 or len({key(m.species) for m in members}) != 6:
                    raise ParseError("incomplete or ambiguous preview")
                if len(sheets[side]) > 1:
                    raise ParseError("conflicting team sheets")
                if sheets[side]:
                    parse_sheet(next(iter(sheets[side])), members)
        elif event == "turn" and started:
            try:
                next_turn = int(parts[2])
            except (ValueError, IndexError):
                raise ParseError("invalid turn marker") from None
            if next_turn <= turn or (turn == 0 and next_turn != 1):
                raise ParseError("invalid turn sequence")
            turn = next_turn
        elif event in ("switch", "drag") and started:
            if len(parts) < 4:
                raise ParseError("malformed switch")
            side, slot = position(parts[2])
            member_index = match_member(sides[side], species(parts[3]), allow_forms=turn > 0)
            member = sides[side][member_index]
            if turn == 0:
                if event != "switch" or (side, slot) in active or member.selection:
                    raise ParseError("ambiguous opening")
                member.selection = Selection("lead", slot, 0)
            elif member.selection is None:
                member.selection = Selection("reserve", None, turn)
            active[(side, slot)] = member_index
        elif event in ("detailschange", "-formechange") and started:
            if len(parts) < 4:
                raise ParseError("malformed form change")
            side, slot = position(parts[2])
            if (side, slot) not in active or not key(species(parts[3])):
                raise ParseError("unresolved form change")
            # Form changes belong to the already active member. A returning
            # Mega/form-shifted species can match this witnessed alias.
            sides[side][active[(side, slot)]].forms.add(key(species(parts[3])))
        elif event == "swap" and started:
            if len(parts) < 4 or parts[3] not in ("0", "1"):
                raise ParseError("unsupported active swap")
            side, old = position(parts[2])
            new = int(parts[3]) + 1
            if (side, old) not in active or (side, new) not in active:
                raise ParseError("unresolved active swap")
            active[(side, old)], active[(side, new)] = active[(side, new)], active[(side, old)]
        elif event == "replace" and started:
            # Illusion replacement requires a separate identity model.
            raise ParseError("unsupported identity replacement")
        elif event == "win":
            if len(parts) < 3:
                raise ParseError("invalid winner event")
            winners = [side for side in SIDES if names.get(side) == parts[2]]
            outcomes.append(("win", winners[0]) if len(winners) == 1 else ("unknown", None))
        elif event == "tie":
            outcomes.append(("tie", None))

    if gametypes != {"doubles"} or len(formats) != 1:
        raise ParseError("missing or unsupported format")
    fmt = next(iter(formats))
    fmt_match = FORMAT.fullmatch(fmt)
    if not fmt_match:
        raise ParseError("unsupported regulation format")
    if not started or turn == 0:
        raise ParseError("incomplete opening")
    for members in sides.values():
        observed = [m.selection for m in members if m.selection]
        leads = [s.lead_position for s in observed if s.role == "lead"]
        if sorted(leads) != [1, 2] or len(observed) > 4:
            raise ParseError("invalid selection cardinality")
    if len(outcomes) > 1:
        raise ParseError("conflicting outcomes")
    if len(series) > 1:
        raise ParseError("conflicting series markers")
    result, winner = outcomes[0] if outcomes else ("unknown", None)
    series_id, game_no = next(iter(series)) if series else (None, None)
    return Replay(
        battle_id, source_dataset, source_file, hashlib.sha256(log.encode()).hexdigest(),
        uploaded_at, fmt, fmt_match[1], series_id, game_no, result, winner, sides,
    )


def read_dataset(path):
    def unique_keys(pairs):
        obj = {}
        for k, value in pairs:
            if k in obj:
                raise ParseError("duplicate JSON battle ID")
            obj[k] = value
        return obj

    with path.open(encoding="utf-8") as file:
        data = json.load(file, object_pairs_hook=unique_keys)
    if not isinstance(data, dict):
        raise ParseError("expected a JSON object of replays")
    return data


def parse_dataset(data, source_file, source_dataset="VGC-Bench"):
    accepted = []
    quality = Counter()
    digests = set()
    series_games = set()
    for battle_id, record in data.items():
        try:
            replay = parse_replay(battle_id, record, source_file, source_dataset)
            if replay.replay_sha256 in digests:
                quality["duplicate exact replay"] += 1
                continue
            series_key = (replay.series_id, replay.series_game_no)
            if replay.series_id and series_key in series_games:
                raise ParseError("duplicate known series game")
        except ParseError as exc:
            quality[f"rejected: {exc}"] += 1
            continue
        digests.add(replay.replay_sha256)
        if replay.series_id:
            series_games.add(series_key)
        accepted.append(replay)
        quality["accepted"] += 1
    return accepted, quality


def audit(replays):
    counts = Counter()
    regulations = Counter()
    series = set()
    for replay in replays:
        counts["battles"] += 1
        counts[f"result_{replay.result}"] += 1
        regulations[replay.regulation] += 1
        if replay.series_id:
            counts["games_with_series_marker"] += 1
            series.add(replay.series_id)
        for members in replay.sides.values():
            counts["sides"] += 1
            counts["preview_members"] += len(members)
            selected = sum(m.selection is not None for m in members)
            counts["sides_complete" if selected == 4 else "sides_partial"] += 1
            for m in members:
                if m.set_data:
                    counts["pokemon_sets"] += 1
                    counts["set_moves"] += len(m.set_data.moves)
                if m.selection:
                    counts["observed_selections"] += 1
                    counts[f"observed_{m.selection.role}s"] += 1
                else:
                    counts["not_selected" if selected == 4 else "unknown_selection"] += 1
    counts["distinct_series"] = len(series)
    return {"counts": dict(counts), "regulations": dict(regulations)}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--input", type=Path, default=ROOT / "data/raw/reg_mb.json")
    cli.add_argument("--source-dataset", default="VGC-Bench")
    args = cli.parse_args()
    data = read_dataset(args.input)
    replays, quality = parse_dataset(data, args.input.name, args.source_dataset)
    print(json.dumps({"input_games": len(data), "quality": dict(quality), **audit(replays)}, indent=2))


if __name__ == "__main__":
    main()
