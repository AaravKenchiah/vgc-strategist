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
REVIEW_PATH = "/api/review"


def smoke_headers(base: str) -> dict[str, str]:
    parsed = urlparse(base)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"Invalid smoke base URL: {base!r}")
    host = parsed.netloc
    origin = f"{parsed.scheme}://{host}"
    return {"Host": host, "Origin": origin}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A smoke probe must not forward credentials to redirects."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def check(base: str, timeout: float = 15.0, connect_base: str | None = None,
          staging_password: str | None = None, require_mechanics: bool = False) -> list[str]:
    """Return a list of failure messages; empty means success."""
    errors: list[str] = []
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
        with post(REVIEW_PATH, {"format": "log", "content": DEMO.read_text(encoding="utf-8"), "side": "p1"}) as resp:
            if resp.status != 200:
                errors.append(f"POST {REVIEW_PATH} status {resp.status}")
            else:
                report = json.loads(resp.read())
                if require_mechanics and not report.get("mechanics", {}).get("available"):
                    errors.append("mechanics unavailable in requested smoke test")
                if report.get("turn_count") != 6:
                    errors.append(f"unexpected turn_count {report.get('turn_count')}")
                if report.get("result") != "loss":
                    errors.append(f"unexpected result {report.get('result')!r}")
                if b"Example One" in json.dumps(report).encode():
                    errors.append("player-identifying strings leaked in JSON response")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        errors.append(f"POST {REVIEW_PATH} failed: {exc}")

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8000", help="Service origin, e.g. http://127.0.0.1:8000")
    parser.add_argument("--require-mechanics", action="store_true", help="Fail if the demo mechanics calculator is unavailable")
    args = parser.parse_args()
    failures = check(args.base, staging_password=os.environ.get("VGC_STAGING_PASSWORD"),
                     require_mechanics=args.require_mechanics)
    if failures:
        for line in failures:
            print(line, file=sys.stderr)
        print(f"deploy smoke failed ({len(failures)} checks)", file=sys.stderr)
        return 1
    print("deploy smoke passed: health, index and synthetic upload")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())