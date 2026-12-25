"""Exact grouped Shapley attribution of the existing paired logistic estimate.

A neutral reference has identical all-zero feature vectors and thus probability
0.5. For change attribution, compare the two actual observed turn-start vectors.
Hybrid inputs used for attribution are not simulated or legal battle states.
"""
import math

from src.compare_models import FEATURE_NAMES

GROUP_LABELS = {
    "faints": "Fainted Pokémon",
    "hp": "Active HP and availability",
    "status": "Status conditions",
    "stages": "Stat stages",
    "field": "Field and side conditions",
    "mega": "Mega evolution observed",
    "information": "Information revealed",
}
LABELS = {
    "faint_advantage": "Fainted Pokémon (opponent minus yours)",
    "active_hp_advantage": "Combined active HP (your minus opponent, full HP bars)",
    "active_available_advantage": "Non-fainted active Pokémon (your minus opponent)",
    "status_advantage": "Statused active Pokémon (opponent minus yours)",
    "known_hp_advantage": "Active Pokémon with known HP (your minus opponent)",
    "known_boost_advantage": "Known stat-stage counts (your minus opponent)",
    "prior_move_count_advantage": "Recorded move uses (your minus opponent)",
    "mega_observed_difference": "Mega evolution observed (your minus opponent)",
    "revealed_item_count_difference": "Revealed item counts (your minus opponent)",
    "revealed_ability_count_difference": "Revealed ability counts (your minus opponent)",
    "distinct_prior_move_count_difference": "Distinct revealed moves (your minus opponent)",
    "preview_disclosure_difference": "Disclosed preview members (your minus opponent)",
}
STAT_NAMES = {"atk": "Attack", "def": "Defense", "spa": "Special Attack",
              "spd": "Special Defense", "spe": "Speed", "accuracy": "Accuracy",
              "evasion": "Evasion"}


def group(name):
    if name == "faint_advantage":
        return "faints"
    if name in ("active_hp_advantage", "active_available_advantage"):
        return "hp"
    if name == "status_advantage":
        return "status"
    if name.endswith("_stage_advantage"):
        return "stages"
    if name.startswith(("weather:", "field:", "side_difference:")):
        return "field"
    if name == "mega_observed_difference":
        return "mega"
    if name in LABELS:
        return "information"
    raise ValueError("unclassified explanation feature")


def feature_label(name):
    if name in LABELS:
        return LABELS[name]
    if name.endswith("_stage_advantage"):
        return STAT_NAMES[name.removesuffix("_stage_advantage")] + " stages (your minus opponent)"
    prefix, value = name.split(":", 1)
    return value + (" (your side minus opponent)" if prefix == "side_difference" else " (recorded)")


def sigmoid(z):
    if z >= 0:
        return 1 / (1 + math.exp(-z))
    e = math.exp(z)
    return e / (1 + e)


def explain(model, target, reference=None):
    """Return a probability-space decomposition, preserving both perspectives.

    Only changing groups are enumerated. Since the logit is additive, each
    coalition reuses group deltas instead of computing 45 features repeatedly.
    The neutral explanation and turn-change explanation sum to the same
    probability difference as portable inference (up to floating point error).
    """
    if reference is None:
        reference = ((0.,) * len(FEATURE_NAMES),) * 2
    before, other_before = reference
    after, other_after = target
    weights = tuple(c/s for c,s in zip(model["coefficients"],model["scale"],strict=True))
    indices = {g: [] for g in GROUP_LABELS}
    for i, name in enumerate(FEATURE_NAMES):
        indices[group(name)].append(i)
    changes = []
    for g, ix in indices.items():
        own_delta = math.fsum(weights[i]*(after[i]-before[i]) for i in ix)
        other_delta = math.fsum(weights[i]*(other_after[i]-other_before[i]) for i in ix)
        if own_delta == other_delta == 0:
            continue
        details = []
        for i in ix:
            effect = abs(weights[i]*(after[i]-before[i])) + abs(weights[i]*(other_after[i]-other_before[i]))
            if effect:
                details.append((effect, {"label": feature_label(FEATURE_NAMES[i]),
                                         "from": before[i], "to": after[i]}))
        details.sort(key=lambda e: -e[0])
        changes.append((g, own_delta, other_delta, [e[1] for e in details]))
    def logit(values):
        return math.fsum((v-m)/s*c for v,m,s,c in zip(values,model["mean"],model["scale"],model["coefficients"],strict=True))
    own_base, other_base = logit(before), logit(other_before)
    n = len(changes)
    values = []
    for mask in range(1 << n):
        own = own_base + math.fsum(d for j,(_,d,_,_) in enumerate(changes) if mask & (1 << j))
        other = other_base + math.fsum(d for j,(_,_,d,_) in enumerate(changes) if mask & (1 << j))
        values.append(0.5 + (sigmoid(own)-sigmoid(other))/2)
    factors = []
    for j,(g,_,_,details) in enumerate(changes):
        bit = 1 << j
        impact = math.fsum((values[mask|bit]-values[mask])/(n*math.comb(n-1,mask.bit_count()))
                           for mask in range(1 << n) if not mask & bit)
        factors.append({"group":g,"label":GROUP_LABELS[g],"contribution":impact,"inputs":details})
    return sorted(factors,key=lambda x: (-abs(x["contribution"]),x["group"]))
