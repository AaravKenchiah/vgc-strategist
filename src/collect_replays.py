"""Collect a bounded, resumable sample of public M-D Showdown replay logs."""

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from src.replay_parser import ROOT

BASE = "https://replay.pokemonshowdown.com"
FORMATS = {"bo1": "gen9championsvgc2026regmd",
           "bo3": "gen9championsvgc2026regmdbo3"}
TITLES = {"bo1": "[Gen 9 Champions] VGC 2026 Reg M-D",
          "bo3": "[Gen 9 Champions] VGC 2026 Reg M-D (Bo3)"}
PAGE_SIZE = 50  # the 51st result is a continuation indicator
MAX_BODY = 8 * 1024 * 1024


class CollectionError(RuntimeError):
    pass


class ReplayClient:
    def __init__(self, delay=1.0):
        if delay < 1:
            raise ValueError("request delay must be at least one second")
        self.delay = delay
        self.last_request = None

    def get(self, route):
        if self.last_request is not None:
            time.sleep(max(0, self.delay - (time.monotonic() - self.last_request)))
        try:
            request = Request(BASE + route,
                              headers={"User-Agent": "VGC-Strategist/0.1 educational replay collection",
                                       "Accept": "application/json"})
            with urlopen(request, timeout=20) as response:
                content = response.read(MAX_BODY + 1)
            if len(content) > MAX_BODY:
                raise CollectionError("response exceeds size limit")
            return json.loads(content)
        except HTTPError as exc:
            if exc.code == 404:
                return None
            # Stop rather than retrying throttling or access restrictions.
            raise CollectionError(f"Showdown request stopped: HTTP {exc.code}") from None
        except (URLError, TimeoutError, json.JSONDecodeError):
            raise CollectionError("Showdown connection or JSON response failed") from None
        finally:
            self.last_request = time.monotonic()

    def search(self, fmt, before=None):
        params = {"format": fmt}
        if before is not None:
            params["before"] = before
        data = self.get("/search.json?" + urlencode(params))
        if not isinstance(data, list):
            raise CollectionError("unexpected search response")
        return data

    def replay(self, replay_id):
        return self.get("/" + replay_id + ".json")


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + ".tmp")
    with temp.open("w", encoding="utf-8") as file:
        json.dump(value, file, ensure_ascii=False, separators=(",", ":"))
        file.write("\n")
    temp.replace(path)


def digest(log):
    return hashlib.sha256(log.encode("utf-8")).hexdigest()


def load_checkpoint(output, manifest_path):
    raw = json.loads(output.read_text(encoding="utf-8")) if output.exists() else {}
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    if not isinstance(raw, dict) or not isinstance(manifest, dict):
        raise CollectionError("checkpoint must contain JSON objects")
    for replay_id, record in raw.items():
        if (not isinstance(record, list) or len(record) != 2 or not isinstance(record[1], str)
                or replay_id not in manifest or not isinstance(manifest[replay_id], dict)
                or manifest[replay_id].get("sha256") != digest(record[1])):
            raise CollectionError("raw checkpoint and manifest disagree")
    # If interrupted between the two atomic writes, remove unsaved manifest rows.
    return raw, {k: manifest[k] for k in raw}


def is_public(record):
    return record.get("private") in (0, False) and not record.get("password")


def collect(client, formats, limit, max_pages, output, manifest_path, before=None):
    raw, manifest = load_checkpoint(output, manifest_path)
    quality = Counter()
    for label in formats:
        fmt = FORMATS[label]
        cursor = before
        added = 0
        for _ in range(max_pages):
            rows = client.search(fmt, cursor)
            if not rows:
                break
            for record in rows[:PAGE_SIZE]:
                if added >= limit:
                    break
                if not isinstance(record, dict):
                    quality["invalid_search_row"] += 1
                    continue
                replay_id = record.get("id")
                if (not isinstance(replay_id, str) or not re.fullmatch(re.escape(fmt) + r"-\d+", replay_id)
                        or not is_public(record) or record.get("format") != TITLES[label]):
                    quality["excluded_search_row"] += 1
                    continue
                if replay_id in raw:
                    quality["already_collected"] += 1
                    continue
                detail = client.replay(replay_id)
                if (not isinstance(detail, dict) or detail.get("id") != replay_id
                        or detail.get("formatid") != fmt or detail.get("format") != TITLES[label]
                        or not is_public(detail) or type(detail.get("uploadtime")) is not int
                        or not isinstance(detail.get("log"), str) or not detail["log"]):
                    quality["excluded_replay_detail"] += 1
                    continue
                log = detail["log"]
                raw[replay_id] = [detail["uploadtime"], log]
                rating = detail.get("rating")
                manifest[replay_id] = {
                    "source": BASE, "format_id": fmt, "format": TITLES[label],
                    "uploadtime": detail["uploadtime"],
                    "rating": rating if type(rating) in (int, float) else None,
                    "collected_at": datetime.now(timezone.utc).isoformat(),
                    "sha256": digest(log),
                }
                # Write metadata first; any orphan row is recoverable on resume.
                atomic_json(manifest_path, manifest)
                atomic_json(output, raw)
                added += 1
                quality[f"collected_{label}"] += 1
                if added % 5 == 0:
                    print(f"{label}: collected {added} new public replays", flush=True)
            if added >= limit or len(rows) <= PAGE_SIZE:
                break
            boundary = rows[PAGE_SIZE - 1]
            next_cursor = boundary.get("uploadtime") if isinstance(boundary, dict) else None
            if type(next_cursor) is not int or (cursor is not None and next_cursor >= cursor):
                quality["pagination_stopped"] += 1
                break
            cursor = next_cursor
    return {"new": dict(quality), "total": len(raw),
            "formats": dict(Counter(m["format_id"] for m in manifest.values())),
            "rated": sum(m["rating"] is not None for m in manifest.values())}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--format", choices=("bo1", "bo3", "both"), default="both")
    cli.add_argument("--limit-per-format", type=int, default=25)
    cli.add_argument("--max-pages", type=int, default=5)
    cli.add_argument("--before", type=int)
    cli.add_argument("--delay", type=float, default=1.0)
    cli.add_argument("--output", type=Path, default=ROOT / "data/raw/reg_md.json")
    args = cli.parse_args()
    if not 1 <= args.limit_per_format <= 100 or not 1 <= args.max_pages <= 10 or args.delay < 1:
        cli.error("limit 1–100 per format, max-pages 1–10, delay at least 1 second")
    manifest = args.output.with_name(args.output.stem + "_manifest.json")
    labels = tuple(FORMATS) if args.format == "both" else (args.format,)
    try:
        print(json.dumps(collect(ReplayClient(args.delay), labels, args.limit_per_format,
                                 args.max_pages, args.output, manifest, args.before), indent=2))
    except CollectionError as exc:
        cli.exit(1, f"{exc}. Completed records are checkpointed; retry later.\n")


if __name__ == "__main__":
    main()
