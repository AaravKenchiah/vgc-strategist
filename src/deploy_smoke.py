"""Synthetic loopback smoke for staged replay-review deployments (stdlib only)."""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse
from src.review_web import staging_credential

DEMO = Path(__file__).resolve().parents[1] / "web" / "demo.log"
REPRESENTATIVE_TURNS = 18
REVIEW_PATH = "/api/review"


def smoke_headers(base: str) -> dict[str, str]:
    parsed = urlparse(base)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"Invalid smoke base URL: {base!r}")
    host = parsed.netloc
    origin = f"{parsed.scheme}://{host}"
    return {"Host": host, "Origin": origin}


def representative_log() -> str:
    """Extend the bundled synthetic log without altering its opening/result.

    The inserted repeated Protect sequence is intentionally synthetic, not a
    claim about realistic play or independent simulator correctness.
    """
    log = DEMO.read_text(encoding="utf-8")
    anchor = "|turn|6\n"
    if log.count(anchor) != 1:
        raise ValueError("Synthetic replay anchor changed.")
    inserted = []
    for turn in range(6, REPRESENTATIVE_TURNS):
        inserted.extend([
            f"|turn|{turn}",
            "|move|p1a: Garchomp|Protect|p1a: Garchomp",
            "|-singleturn|p1a: Garchomp|Protect",
            "|move|p2a: Arcanine|Flare Blitz|p1a: Garchomp",
            "|-activate|p1a: Garchomp|move: Protect",
            "|move|p2b: Dragonite|Dragon Claw|p1a: Garchomp",
            "|-activate|p1a: Garchomp|move: Protect",
        ])
    return log.replace(anchor, "\n".join(inserted) + f"\n|turn|{REPRESENTATIVE_TURNS}\n")


def validate_report(report, expected_turns: int, require_mechanics: bool,
                    representative: bool, observations: list[str]) -> list[str]:
    errors = []
    if not isinstance(report, dict):
        return ["expected replay report object"]
    turns = report.get("turns")
    if report.get("turn_count") != expected_turns:
        errors.append("unexpected turn_count")
    if (not isinstance(turns, list) or len(turns) != expected_turns
            or any(not isinstance(turn, dict) or turn.get("turn") != i
                   or not isinstance(turn.get("start"), dict)
                   or not isinstance(turn.get("end"), dict)
                   or not isinstance(turn.get("events"), list)
                   for i, turn in enumerate(turns, 1))):
        return errors + ["incomplete observed replay timeline"]
    if report.get("result") != "loss" or report.get("perspective") != "p1":
        errors.append("unexpected result or perspective")
    if any(name in json.dumps(report) for name in ("Example One", "Example Two")):
        errors.append("player-identifying strings leaked in JSON response")
    mechanics = report.get("mechanics")
    if isinstance(mechanics, dict) and mechanics.get("available") is True:
        if any(not isinstance(turn.get("mechanics"), dict)
               or turn["mechanics"].get("turn") != turn["turn"] for turn in turns):
            errors.append("calculator advertised available but per-turn evidence incomplete")
        else:
            observations.append(f"{expected_turns}-turn synthetic replay: mechanics available on every turn")
    elif require_mechanics:
        errors.append("mechanics unavailable in requested smoke test")
    elif representative:
        if (not isinstance(mechanics, dict) or mechanics.get("available") is not False
                or not isinstance(mechanics.get("reason"), str) or not mechanics["reason"].strip()
                or any("mechanics" in turn for turn in turns)):
            errors.append("missing or inconsistent mechanics fallback disclosure")
        else:
            observations.append(
                f"WARNING: {expected_turns}-turn synthetic replay: mechanics unavailable; "
                "complete observed timeline with disclosed fallback. Calculator cause not identified.")
    return errors


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A smoke probe must not forward credentials to redirects."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def check(base: str, timeout: float = 15.0, connect_base: str | None = None,
          staging_password: str | None = None, require_mechanics: bool = False,
          representative: bool = False, observations: list[str] | None = None) -> list[str]:
    """Return a list of failure messages; empty means success."""
    errors: list[str] = []
    observations = observations if observations is not None else []
    base = base.rstrip("/")
    connect = (connect_base or base).rstrip("/")
    try:
        headers = smoke_headers(base)
        if staging_password:
            credential = staging_credential(headers["Origin"], staging_password)
            headers["Authorization"] = credential.decode("ascii")
    except ValueError as exc:
        return [str(exc)]

    opener = urllib.request.build_opener(NoRedirect())

    def get(path: str):
        req = urllib.request.Request(f"{connect}{path}", headers=headers, method="GET")
        return opener.open(req, timeout=timeout)

    def post(path: str, payload: dict):
        data = json.dumps(payload).encode()
        req = urllib.request.Request(
            f"{connect}{path}",
            data=data,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Content-Length": str(len(data)),
                **headers,
            },
        )
        return opener.open(req, timeout=timeout)

    try:
        with get("/api/health") as resp:
            if resp.status != 200:
                errors.append(f"/api/health status {resp.status}")
            else:
                body = json.loads(resp.read())
                if body != {"status": "ok"}:
                    errors.append(f"/api/health body {body!r}")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        errors.append(f"/api/health failed: {exc}")

    try:
        with get("/") as resp:
            if resp.status != 200:
                errors.append(f"GET / status {resp.status}")
    except (urllib.error.URLError, TimeoutError) as exc:
        errors.append(f"GET / failed: {exc}")

    try:
        log = representative_log() if representative else DEMO.read_text(encoding="utf-8")
        expected_turns = REPRESENTATIVE_TURNS if representative else 6
        with post(REVIEW_PATH, {"format": "log", "content": log, "side": "p1"}) as resp:
            if resp.status != 200:
                errors.append(f"POST {REVIEW_PATH} status {resp.status}")
            else:
                report = json.loads(resp.read())
                errors.extend(validate_report(report, expected_turns, require_mechanics,
                                              representative, observations))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        errors.append(f"POST {REVIEW_PATH} failed: {exc}")

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8000", help="Service origin, e.g. http://127.0.0.1:8000")
    parser.add_argument("--require-mechanics", action="store_true", help="Fail if the demo mechanics calculator is unavailable")
    parser.add_argument("--representative", action="store_true",
                        help="Check the extended synthetic replay; distinguish mechanics from disclosed fallback")
    args = parser.parse_args()
    observations: list[str] = []
    # Representative smoke allows extra client-side time for Python report
    # serialization after the unchanged 12-second calculator deadline.
    failures = check(args.base, timeout=25.0 if args.representative else 15.0,
                     staging_password=os.environ.get("VGC_STAGING_PASSWORD"),
                     require_mechanics=args.require_mechanics, representative=args.representative,
                     observations=observations)
    for observation in observations:
        if observation.startswith("WARNING:") and os.environ.get("GITHUB_ACTIONS") == "true":
            print("::warning::" + observation.removeprefix("WARNING: "))
        else:
            print(observation)
    if failures:
        for line in failures:
            print(line, file=sys.stderr)
        print(f"deploy smoke failed ({len(failures)} checks)", file=sys.stderr)
        return 1
    if any(observation.startswith("WARNING:") for observation in observations):
        print("deploy smoke passed: observed timeline only; representative mechanics fallback")
    else:
        print("deploy smoke passed: health, index and synthetic upload")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())