"""Preview-only historical selection prediction, never a claim of optimal play."""
import argparse
from collections import Counter, defaultdict
from itertools import combinations
import json
from pathlib import Path

from src.aws_lake import inspect_snapshot
from src.lake_features import KEYS, check_tables
from src.replay_parser import ROOT


def paired_rows(features, labels):
    check_tables(features, labels)
    label_by_key = {tuple(r[k] for k in KEYS): r for r in labels}
    out = []
    for row in features:
        if row["split"] not in ("train", "holdout", "excluded"):
            raise ValueError("unexpected split")
        if row["split"] == "excluded":
            continue
        own, opp = tuple(sorted(row["own_team"])), tuple(sorted(row["opponent_team"]))
        if len(own) != 6 or len(set(own)) != 6 or len(opp) != 6 or len(set(opp)) != 6:
            raise ValueError("expected two unique six-member previews")
        lab = label_by_key[tuple(row[k] for k in KEYS)]
        leads, reserves = tuple(sorted(lab["lead_pair"])), tuple(sorted(lab["observed_reserves"]))
        if (len(leads) != 2 or len(set(leads)) != 2 or len(reserves) > 2 or len(set(reserves)) != len(reserves)
                or set(leads) & set(reserves) or not set(leads + reserves).issubset(own)
                or lab["selection_complete"] != (len(reserves) == 2)):
            raise ValueError("invalid observed selection label")
        out.append((row["split"], row["series_id"], own, opp, leads,
                    reserves if lab["selection_complete"] else None))
    return out


def pairs(team):
    return list(combinations(sorted(team), 2))


def normalize(weights):
    total = sum(weights.values())
    return {k: v / total for k, v in weights.items()}


class PairStats:
    """Exposure-denominated counts, only on examples with known target labels."""
    def __init__(self, prior):
        self.prior = prior
        self.species_n, self.species_y = Counter(), Counter()
        self.pair_n, self.pair_y = Counter(), Counter()
        self.ctx_n, self.ctx_y = Counter(), Counter()

    def observe(self, eligible, target, contexts):
        self.species_n.update(eligible)
        self.species_y.update(target)
        candidates = pairs(eligible)
        self.pair_n.update(candidates)
        self.pair_y[target] += 1
        for ctx in contexts:
            self.ctx_n.update((p, ctx) for p in candidates)
            self.ctx_y[target, ctx] += 1

    def weights(self, eligible, contexts, method):
        rates = {s: (self.species_y[s] + 6 * self.prior) / (self.species_n[s] + 6) for s in eligible}
        prior = normalize({p: rates[p[0]] * rates[p[1]] for p in pairs(eligible)})
        if method == "species":
            return prior
        score = {}
        for p, base in prior.items():
            pooled = (self.pair_y[p] + 6 * base) / (self.pair_n[p] + 6)
            if method == "context":
                # Shrink each sparse matchup or observed-lead context back to the pooled estimate.
                relevant = [((self.ctx_y[p, ctx] + 20 * pooled) / (self.ctx_n[p, ctx] + 20))
                            for ctx in contexts if self.ctx_n[p, ctx]]
                pooled = (pooled + sum(relevant)) / (1 + len(relevant))
            score[p] = pooled
        return normalize(score)


class SelectionBaseline:
    def __init__(self):
        self.leads = PairStats(1 / 3)
        self.reserves = PairStats(1 / 2)
        self.train_teams = set()
        self.train_sides = self.complete_train_sides = 0

    def fit(self, rows):
        if self.train_sides:
            raise ValueError("fit a fresh baseline")
        for split, _, own, opp, leads, reserves in rows:
            if split != "train":
                continue
            ctx = tuple(("opp", s) for s in opp)
            self.train_teams.add(own)
            self.train_sides += 1
            self.leads.observe(own, leads, ctx)
            if reserves is not None:
                self.complete_train_sides += 1
                eligible = tuple(s for s in own if s not in leads)
                self.reserves.observe(eligible, reserves, ctx + (("lead", leads),))
        if not self.train_sides or not self.complete_train_sides:
            raise ValueError("need training sides with observed leads and complete selections")
        return self

    def rank(self, own, opp, method):
        if method not in ("species", "pair", "context"):
            raise ValueError("unknown baseline")
        if len(own) != 6 or len(set(own)) != 6 or len(opp) != 6 or len(set(opp)) != 6:
            raise ValueError("preview must contain two six-member teams")
        ctx = tuple(("opp", s) for s in sorted(opp))
        lead_weights = self.leads.weights(own, ctx, method)
        lead_rank = sorted(lead_weights, key=lambda p: (-lead_weights[p], p))
        joint = {}
        for lead, w in lead_weights.items():
            eligible = tuple(s for s in own if s not in lead)
            for reserve, v in self.reserves.weights(eligible, ctx + (("lead", lead),), method).items():
                joint[lead, reserve] = w * v
        joint_rank = sorted(joint, key=lambda p: (-joint[p], p))
        return lead_rank, joint_rank


def aggregate(records):
    # Mean per side; also weight every known series equally to limit repeated-series influence.
    if not records:
        return {"sides": 0, "series": 0, "side_mean": None, "series_mean": None}
    groups = defaultdict(list)
    for series, value in records:
        groups[series].append(value)
    return {"sides": len(records), "series": len(groups),
            "side_mean": sum(v for _, v in records) / len(records),
            "series_mean": sum(sum(g) / len(g) for g in groups.values()) / len(groups)}


def evaluate(rows):
    model = SelectionBaseline().fit(rows)
    holdout = [r for r in rows if r[0] == "holdout"]
    if not holdout:
        raise ValueError("no holdout sides")
    metrics = {method: defaultdict(list) for method in ("species", "pair", "context")}
    strata = {method: defaultdict(list) for method in metrics}
    for _, series, own, opp, leads, reserves in holdout:
        for method in metrics:
            rank_lead, rank_full = model.rank(own, opp, method)
            m = metrics[method]
            hit = int(rank_lead[0] == leads)
            m["lead_top1"].append((series, hit))
            m["lead_top3"].append((series, int(leads in rank_lead[:3])))
            m["lead_overlap"].append((series, len(set(rank_lead[0]) & set(leads)) / 2))
            strata[method]["seen_team" if own in model.train_teams else "unseen_team"].append((series, hit))
            if reserves is not None:
                truth = (leads, reserves)
                m["joint_top1"].append((series, int(rank_full[0] == truth)))
                m["joint_top3"].append((series, int(truth in rank_full[:3])))
                m["bring_four_exact"].append((series, int(set(sum(rank_full[0], ())) == set(leads + reserves))))
                m["bring_overlap"].append((series, len(set(sum(rank_full[0], ())) & set(leads + reserves)) / 4))
    complete = sum(r[-1] is not None for r in holdout)
    return {
        "task": "predict observed historical choices; not win optimization",
        "train_sides": model.train_sides, "train_complete_sides": model.complete_train_sides,
        "holdout_sides": len(holdout), "holdout_complete_sides": complete,
        "holdout_missing_reserves_excluded": len(holdout) - complete,
        "random_expected": {"lead_top1": 1/15, "lead_top3": 3/15, "lead_overlap": 1/3,
                            "joint_top1": 1/90, "joint_top3": 3/90,
                            "bring_four_exact": 1/15, "bring_overlap": 2/3},
        "methods": {name: {k: aggregate(v) for k, v in m.items()} for name, m in metrics.items()},
        "lead_top1_by_team_overlap": {name: {k: aggregate(v) for k, v in m.items()} for name, m in strata.items()},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lake", type=Path, default=ROOT / "data/processed/lake-md-350")
    parser.add_argument("--raw", type=Path, default=ROOT / "data/raw/reg_md.json")
    args = parser.parse_args()
    import pyarrow.dataset as ds
    inspect_snapshot(args.lake, args.raw)
    features, labels = [ds.dataset(args.lake / name, format="parquet", partitioning="hive").to_table().to_pylist()
                        for name in ("features", "labels")]
    print(json.dumps(evaluate(paired_rows(features, labels)), indent=2))


if __name__ == "__main__":
    main()
