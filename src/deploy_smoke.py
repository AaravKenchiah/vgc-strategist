"""Synthetic loopback smoke for staged replay-review deployments (stdlib only)."""
import argparse
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

DEMO = Path(__file__).resolve().parents[1] / "web" / "demo.log"
REVIEW_PATH = "/api/review"


def check(base: str, timeout: float = 15.0) -> list[str]:
    """Return a list of failure messages; empty means success."""
    errors: list[str] = []
    base = base.rstrip("/")

    def get(path: str):
        return urllib.request.urlopen(f"{base}{path}", timeout=timeout)

    def post(path: str, payload: dict):
        data = json.dumps(payload).encode()
        req = urllib.request.Request(
            f"{base}{path}",
            data=data,
            method="POST",
            headers={"Content-Type": "application/json", "Content-Length": str(len(data))},
        )
        return urllib.request.urlopen(req, timeout=timeout)

    try:
        with get("/api/health") as resp:
            if resp.status != 200:
                errors.append(f"/api/health status {resp.status}")
            else:
                body = json.loads(resp.read())
                if body.get("status") != "ok":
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
    args = parser.parse_args()
    failures = check(args.base)
    if failures:
        for line in failures:
            print(line, file=sys.stderr)
        print(f"deploy smoke failed ({len(failures)} checks)", file=sys.stderr)
        return 1
    print("deploy smoke passed: health, index and synthetic upload")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())