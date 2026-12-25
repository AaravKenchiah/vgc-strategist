"""Portable, data-only export and online-free inference for the fixed logistic model."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re

from src.compare_models import FEATURE_NAMES
from src.compare_models import vector
from src.replay_parser import ROOT
from src.review_explanation import explain
from src.turn_lake import VERSION, python_derived, review_rows

MODEL_NAME = "extended_logistic"
MODEL_VERSION = 1


def export_model(benchmark):
    """Explicit offline export from a trusted locally trained artifact, never an upload."""
    import joblib
    report = json.loads((benchmark / "report.json").read_text())
    if report["feature_names"] != list(FEATURE_NAMES):
        raise ValueError("benchmark feature contract differs")
    artifact = benchmark / "models.joblib"
    scaler, estimator = joblib.load(artifact)[MODEL_NAME]
    if list(estimator.classes_) != [0, 1] or estimator.fit_intercept:
        raise ValueError("unexpected estimator configuration")
    return validate_model({
        "version": MODEL_VERSION, "model": MODEL_NAME, "turn_schema": VERSION,
        "feature_names": list(FEATURE_NAMES), "mean": scaler.mean_.tolist(),
        "scale": scaler.scale_.tolist(), "coefficients": estimator.coef_[0].tolist(),
        "lake_sha256": report["lake_sha256"],
        "artifact_sha256": hashlib.sha256(artifact.read_bytes()).hexdigest(),
    })


def validate_model(model):
    if not isinstance(model, dict) or model.get("version") != MODEL_VERSION or model.get("model") != MODEL_NAME or model.get("turn_schema") != VERSION or model.get("feature_names") != list(FEATURE_NAMES):
        raise ValueError("incompatible inference model")
    if model.get("domain", "bo3") not in ("bo1", "bo3"):
        raise ValueError("invalid model domain")
    for field in ("mean", "scale", "coefficients"):
        values = model.get(field)
        if not isinstance(values, list) or len(values) != len(FEATURE_NAMES) or not all(type(n) in (float, int) and math.isfinite(n) for n in values):
            raise ValueError("invalid model parameters")
    if any(n <= 0 for n in model["scale"]):
        raise ValueError("invalid scaler")
    if any(not isinstance(model.get(k), str) or not re.fullmatch("[a-f0-9]{64}", model[k]) for k in ("lake_sha256", "artifact_sha256")):
        raise ValueError("invalid model provenance")
    return model


def probability(model, own, other):
    def logistic(values):
        z = math.fsum((v-m)/s*c for v,m,s,c in zip(values, model["mean"], model["scale"], model["coefficients"], strict=True))
        if z >= 0:
            return 1 / (1 + math.exp(-z))
        e = math.exp(z)
        return e / (1 + e)
    return 0.5 + (logistic(own) - logistic(other))/2


def annotate(report, model):
    # The observed timeline is available for supported formats even when the
    # probability model is out of domain. Never silently substitute a model.
    reason = None
    domain = model.get("domain", "bo3") if model is not None else None
    replay_domain = "bo3" if report["format"].endswith("(Bo3)") else "bo1"
    if model is None:
        reason = "No local model loaded for this format. The observed timeline is still available."
    elif report["regulation"] != "M-D" or domain != replay_domain:
        reason = "Probability model was evaluated only on Regulation M-D " + ("best-of-one" if domain == "bo1" else "best-of-three") + " games."
    report["probability_model"] = {"available": reason is None, "name": MODEL_NAME if reason is None else None,
                                   "domain": domain if reason is None else None,
                                   "reason": reason, "validation": "Exploratory holdout; not independently validated."}
    if reason:
        return report
    model = validate_model(model)
    rows = iter(review_rows(report))
    previous = None
    previous_vectors = None
    for turn in report["turns"]:
        a,b = next(rows),next(rows)
        own,other = (a,b) if report["perspective"] == "p1" else (b,a)
        vectors = (vector({**own, **python_derived(own)}),
                   vector({**other, **python_derived(other)}))
        p = probability(model, *vectors)
        turn["estimated_win_probability_at_start"] = p
        turn["probability_explanation"] = {"before": explain(model, vectors)}
        if previous is not None:
            previous["change_to_next_turn"] = p - previous["estimated_win_probability_at_start"]
            previous["probability_explanation"]["change"] = explain(model, vectors, previous_vectors)
        previous = turn
        previous_vectors = vectors
    report["limitations"].append("Changes compare successive observed turn starts, not a specific action. No estimate is fabricated after the last logged turn.")
    report["limitations"].append("Model explanations are grouped probability contributions relative to a neutral 50% input or the prior observed state. They are not causal, legal move simulations, or assessments of species matchups. Counts of revealed information are observational, not necessarily strategic advantages.")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--benchmark", required=True, type=Path, help="Trusted local benchmark directory")
    parser.add_argument("--output", required=True, type=Path, help="Fresh JSON under data/processed")
    args = parser.parse_args()
    output = args.output.resolve()
    if not output.is_relative_to(ROOT/"data/processed") or output.suffix != ".json":
        parser.error("private JSON output under data/processed required")
    result = export_model(args.benchmark)
    with output.open("x", encoding="utf-8") as f:
        json.dump(result, f, indent=2)
        f.write("\n")
    print(f"Exported {len(FEATURE_NAMES)} inputs to {output.name}")


if __name__ == "__main__":
    main()
