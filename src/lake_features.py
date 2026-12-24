"""Build a preview-only feature/label contract with a chronological BO3 split."""
from collections import Counter, defaultdict
from datetime import datetime, timezone

KEYS = ("battle_id", "side", "regulation", "ladder", "split")
FEATURE_COLUMNS = KEYS + ("series_id", "upload_day", "own_team", "opponent_team",
                          "own_sets", "opponent_sets")
LABEL_COLUMNS = KEYS + ("lead_pair", "observed_reserves", "selection_complete", "outcome")


def label_split(replays, cutoff):
    if cutoff.tzinfo is None:
        raise ValueError("cutoff must be timezone-aware")
    groups = defaultdict(list)
    for game in replays:
        if game.regulation == "M-D" and game.format.endswith("(Bo3)") and game.series_id:
            groups[game.series_id].append(game.uploaded_at)
    result = {}
    for g in replays:
        if g.regulation != "M-D" or not g.format.endswith("(Bo3)") or not g.series_id:
            result[g.battle_id] = "excluded"
            continue
        times = groups[g.series_id]
        result[g.battle_id] = ("train" if max(times) < cutoff else
                               "holdout" if min(times) >= cutoff else "excluded")
    return result


def preview_set(member):
    s = member.set_data
    return {
        "species": member.species,
        "disclosed": s is not None,
        "held_item": s.held_item if s else None,
        "ability": s.ability if s else None,
        "nature": s.nature if s else None,
        "level": s.level if s else None,
        "gender": s.gender if s else None,
        "moves": sorted(s.moves) if s else [],
    }


def side_rows(replays):
    """No nicknames, chat, turns, raw logs, ratings or post-battle features.

    Selection and outcomes are label columns only; never use them as features.
    """
    for g in replays:
        for side, members in g.sides.items():
            other = g.sides["p2" if side == "p1" else "p1"]
            members, other = (sorted(team, key=lambda m: m.species) for team in (members, other))
            leads = sorted(m.species for m in members if m.selection and m.selection.role == "lead")
            reserves = sorted(m.species for m in members if m.selection and m.selection.role == "reserve")
            yield {
                "battle_id": g.battle_id, "side": side, "regulation": g.regulation,
                "format": g.format, "ladder": "bo3" if g.format.endswith("(Bo3)") else "bo1",
                "series_id": g.series_id,
                "uploaded_at": g.uploaded_at.astimezone(timezone.utc).isoformat(),
                "upload_day": g.uploaded_at.astimezone(timezone.utc).date().isoformat(),
                "own_team": [m.species for m in members], "opponent_team": [m.species for m in other],
                "own_sets": [preview_set(m) for m in members], "opponent_sets": [preview_set(m) for m in other],
                "lead_pair": leads, "observed_reserves": reserves,
                "selection_complete": len(leads) == 2 and len(reserves) == 2,
                "outcome": ("win" if g.winner_side == side else "loss") if g.result == "win" else g.result,
            }


def reference_tables(replays, cutoff):
    split = label_split(replays, cutoff)
    features, labels = [], []
    for row in side_rows(replays):
        row["split"] = split[row["battle_id"]]
        features.append({k: row[k] for k in FEATURE_COLUMNS})
        labels.append({k: row[k] for k in LABEL_COLUMNS})
    return features, labels


def check_tables(features, labels):
    """Fail on missing/duplicate keys, future leakage or series split overlap."""
    def ids(rows):
        keys = [tuple(r[k] for k in KEYS) for r in rows]
        if len(keys) != len(set(keys)):
            raise ValueError("duplicate side key")
        return set(keys)
    if ids(features) != ids(labels):
        raise ValueError("feature/label key mismatch")
    series = defaultdict(set)
    for row in features:
        if set(row) != set(FEATURE_COLUMNS):
            raise ValueError("feature schema differs from preview-only allowlist")
        if row["split"] != "excluded":
            if not row["series_id"] or row["ladder"] != "bo3" or row["regulation"] != "M-D":
                raise ValueError("ineligible model row")
            series[row["series_id"]].add(row["split"])
    if any(len(splits) > 1 for splits in series.values()):
        raise ValueError("series leakage")
    if any(set(row) != set(LABEL_COLUMNS) for row in labels):
        raise ValueError("label schema differs from allowlist")
    return dict(Counter(r["split"] for r in features))
