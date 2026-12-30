"""One-command native loopback replay review, with an offline preflight."""

import argparse
import json
import os
from pathlib import Path
import sys

from src.replay_parser import ROOT
from src.review_inference import validate_model
from src.review_web import analyze

MODEL_PATHS = (
    (Path("data/processed/review-model-extended-v1.json"), "bo3", "--model"),
    (Path("data/processed/bo1-pilot/review-model-bo1-v1.json"), "bo1", "--bo1-model"),
)
MAX_MODEL_BYTES = 128 * 1024
INSTALL = "Install Node.js if needed, then run: npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund"


def model_arguments(root: Path, mechanics_only=False):
    """Return both compatible local model arguments or neither, never one."""
    if mechanics_only:
        return [], "Mechanics-only selected; win probabilities unavailable."
    flags = []
    for relative, domain, flag in MODEL_PATHS:
        path = root / relative
        try:
            if not path.is_file() or path.stat().st_size > MAX_MODEL_BYTES:
                raise ValueError("unavailable model")
            with path.open("rb") as source:
                raw = source.read(MAX_MODEL_BYTES + 1)
            if len(raw) > MAX_MODEL_BYTES:
                raise ValueError("oversized model")
            model = validate_model(json.loads(raw))
            if model.get("domain", "bo3") != domain:
                raise ValueError("model domain mismatch")
        except (OSError, ValueError, OverflowError, RecursionError):
            return [], ("Both local BO3/BO1 models are required for probability estimates. "
                        "At least one is missing or incompatible; using mechanics-only.")
        flags.extend((flag, str(path)))
    return flags, "Both compatible local BO3 and BO1 models found; estimates remain exploratory."


def check_mechanics(root: Path):
    """Verify the pinned installed package and actually analyze the bundled demo."""
    package = root / "mechanics" / "package.json"
    installed = root / "mechanics" / "node_modules" / "@smogon" / "calc" / "package.json"
    try:
        pin = json.loads(package.read_text())["dependencies"]["@smogon/calc"]
        if json.loads(installed.read_text())["version"] != pin:
            raise ValueError("incorrect calculator version")
        demo = (root / "web" / "demo.log").read_text(encoding="utf-8")
        report = analyze({"side": "p1", "format": "log", "content": demo}, None, mechanics=True)
        if not report.get("mechanics", {}).get("available") or report.get("turn_count") != 6:
            raise ValueError("synthetic mechanics check failed")
    except (OSError, ValueError, KeyError, TypeError, OverflowError, RecursionError):
        return False
    return True


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000, help="Local loopback port (default 8000)")
    parser.add_argument("--check", action="store_true", help="Run preflight and exit without starting a server")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--mechanics-only", action="store_true", help="Do not read or use model artifacts")
    group.add_argument("--require-models", action="store_true", help="Fail rather than start without both models")
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535:
        parser.error("Port must be in 1–65535.")
    if os.environ.get("VGC_STAGING_PASSWORD"):
        parser.error("This local launcher cannot run with VGC_STAGING_PASSWORD set; use a local shell without staging credentials.")
    if not check_mechanics(ROOT):
        parser.error("Pinned mechanics calculator or synthetic preflight unavailable. " + INSTALL)
    flags, message = model_arguments(ROOT, args.mechanics_only)
    print("Synthetic mechanics preflight passed.", flush=True)
    if args.require_models and not flags:
        print("Both compatible local model artifacts are required; server not started.", flush=True)
        return 1
    print(message, flush=True)
    if args.check:
        return 0
    host = f"127.0.0.1:{args.port}"
    print(f"Open http://{host} after server startup. Press Ctrl+C to stop.", flush=True)
    # Explicitly pin all network settings to loopback: inherited PORT/VGC_HOST
    # or staging Host/Origin settings cannot widen the local listener.
    command = [sys.executable, "-m", "src.review_web", "--mechanics",
               "--host", "127.0.0.1", "--port", str(args.port),
               "--trusted-host", host, "--trusted-origin", f"http://{host}", *flags]
    os.execv(sys.executable, command)


if __name__ == "__main__":
    raise SystemExit(main())
