"""Synthetic loopback smoke for staged replay-review deployments (stdlib only)."""
import argparse
import http.client
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse
from src.review_web import staging_credential, LOOPBACK_HOSTS, normalize_trusted_origin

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
                    representative: bool, observations: list[str], perspective: str = "p1") -> list[str]:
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
    if report.get("result") != ("loss" if perspective == "p1" else "win") or report.get("perspective") != perspective:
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


def check_staging(base: str, staging_password: str | None, *,
                  timeout: float = 75.0, connect_base: str | None = None,
                  opener=None) -> list[str]:
    """Verify the hosted synthetic-only boundary; never send user data.

    Test-only connect_base/opener allow a certificate-validated loopback
    proxy. The CLI always uses the supplied HTTPS origin and system trust.
    No redirects, request/response content or credentials in diagnostics.
    """
    try:
        base = base.rstrip("/")
        origin = normalize_trusted_origin(base)
        parsed = urlparse(origin)
        if parsed.scheme != "https" or parsed.hostname in LOOPBACK_HOSTS:
            raise ValueError("Expected externally named HTTPS staging.")
        credential = staging_credential(origin, staging_password)
        headers = smoke_headers(base)
    except (ValueError, UnicodeError):
        return ["staging acceptance requires an exact external HTTPS origin and valid staging password"]
    connect = (connect_base or base).rstrip("/")
    opener = opener or urllib.request.build_opener(NoRedirect())
    authenticated = {**headers, "Authorization": credential.decode("ascii")}
    errors = []
    marker = "SYNTHETIC-REJECTED-PROBE"
    demo = DEMO.read_text(encoding="utf-8")

    def probe(label, path, expected, request_headers, payload=None, verify=None):
        h = dict(request_headers)
        data = None
        if payload is not None:
            data = json.dumps(payload).encode()
            h["Content-Type"] = "application/json"
        req = urllib.request.Request(connect + path, headers=h, data=data,
                                     method="POST" if data is not None else "GET")
        try:
            try:
                response = opener.open(req, timeout=timeout)
            except urllib.error.HTTPError as exc:
                response = exc
            with response:
                if response.code != expected:
                    errors.append(f"{label}: expected {expected}, got {response.code}")
                    return False
                body = response.read(8 * 1024 * 1024 + 1)
                if len(body) > 8 * 1024 * 1024:
                    errors.append(f"{label}: response exceeded probe limit")
                    return False
                if marker.encode() in body:
                    errors.append(f"{label}: synthetic rejection marker reflected")
                    return False
                if expected == 401 and not response.headers.get("WWW-Authenticate", "").startswith("Basic "):
                    errors.append(f"{label}: missing Basic authentication challenge")
                    return False
                if verify:
                    errors.extend(f"{label}: {reason}" for reason in verify(body))
        except (urllib.error.URLError, TimeoutError, ValueError, OSError, UnicodeError, http.client.HTTPException):
            errors.append(f"{label}: request or response validation failed")
            return False
        return True

    # Start unauthenticated to allow a free host's cold start without sending
    # credentials until the intended minimal health endpoint answers.
    if not probe("health", "/api/health", 200, headers,
                 verify=lambda body: [] if json.loads(body) == {"status": "ok"} else ["unexpected health body"]):
        return errors
    if errors:
        return errors
    for route in ("/", "/app.js", "/style.css", "/forest-arena.webp", "/demo.log", "/api/sprites"):
        probe("unauthenticated " + route, route, 401, headers)
    payload = {"side": "p1", "format": "log", "content": demo}
    probe("unauthenticated review", REVIEW_PATH, 401, headers, payload)
    probe("unauthenticated team", "/api/team", 401, headers, {"team": marker})
    if errors:
        return errors
    if not probe("authenticated preview page", "/", 200, authenticated,
                 verify=lambda body: [] if b'data-preview="synthetic"' in body else ["missing synthetic-only marker"]):
        return errors
    if errors:
        return errors
    for route in ("/app.js", "/style.css", "/forest-arena.webp"):
        probe("authenticated " + route, route, 200, authenticated,
              verify=lambda body: [] if body else ["empty static asset"])
    probe("hostile Origin", REVIEW_PATH, 403,
          {**authenticated, "Origin": "https://rejected.example.invalid"}, payload)
    probe("non-demo rejection", REVIEW_PATH, 403, authenticated,
          {**payload, "content": marker})
    probe("team field rejection", REVIEW_PATH, 403, authenticated,
          {**payload, "team": marker})
    probe("team endpoint rejection", "/api/team", 403, authenticated, {"team": marker})
    probe("empty sprite manifest", "/api/sprites", 200, authenticated,
          verify=lambda body: [] if json.loads(body) == {"front": [], "back": [], "icon": []}
          else ["unexpected sprite manifest"])
    if errors:
        return errors
    def validate_preview(body, side):
        report = json.loads(body)
        issues = validate_report(report, 6, True, False, [], side)
        model = report.get("probability_model") if isinstance(report, dict) else None
        if not isinstance(model, dict) or model.get("available") is not False:
            issues.append("unexpected model availability")
        return issues

    for side in ("p1", "p2"):
        probe(f"synthetic {side}", REVIEW_PATH, 200, authenticated,
              {**payload, "side": side}, verify=lambda body, side=side: validate_preview(body, side))
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8000", help="Service origin, e.g. http://127.0.0.1:8000")
    parser.add_argument("--require-mechanics", action="store_true", help="Fail if the demo mechanics calculator is unavailable")
    parser.add_argument("--representative", action="store_true",
                        help="Check the extended synthetic replay; distinguish mechanics from disclosed fallback")
    parser.add_argument("--staging-acceptance", action="store_true",
                        help="Require authenticated HTTPS synthetic preview, private-input rejection and working mechanics for both perspectives")
    args = parser.parse_args()
    if args.staging_acceptance:
        if args.representative:
            parser.error("Hosted staging only accepts the bundled demo, not extended fixtures.")
        failures = check_staging(args.base, os.environ.get("VGC_STAGING_PASSWORD"))
        for failure in failures:
            print(failure, file=sys.stderr)
        if failures:
            return 1
        print("staging acceptance passed: authenticated synthetic-only boundary and mechanics for both perspectives")
        return 0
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