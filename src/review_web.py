"""Loopback-first replay review app; no uploads saved, no cloud calls."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path

from src.replay_parser import ROOT, ParseError
from src.replay_review import MAX_BYTES, decode_replay, review
from src.review_inference import annotate, validate_model
from src.review_mechanics import attach_mechanics, validate_team, TeamImportError
from src.sprite_pack import SpritePack

WEB = ROOT / "web"
MAX_REQUEST = MAX_BYTES
DEFAULT_SPRITE_PACK = ROOT / ".local" / "smogon-sprites"
SPRITE_ROUTE = re.compile(r"/sprite-pack/(front|back|icon)/([a-z0-9]{1,100})\Z")
STATIC = {"/": ("index.html", "text/html; charset=utf-8"),
          "/app.js": ("app.js", "text/javascript; charset=utf-8"),
          "/style.css": ("style.css", "text/css; charset=utf-8"),
          "/demo.log": ("demo.log", "text/plain; charset=utf-8"),
          "/forest-arena.webp": ("forest-arena.webp", "image/webp")}
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


def analyze(payload, model, bo1_model=None, mechanics=False):
    if not isinstance(payload, dict) or set(payload) not in ({"side", "format", "content"}, {"side", "format", "content", "team"}):
        raise ValueError("Expected replay file and player side.")
    side, kind, content = payload["side"], payload["format"], payload["content"]
    if side not in ("p1", "p2") or kind not in ("json", "log", "html") or not isinstance(content, str):
        raise ValueError("Invalid replay type or player side.")
    log = decode_replay(content, kind)
    report = review(log, side)
    if "team" in payload and not isinstance(payload["team"], str):
        raise TeamImportError("Use a Showdown team text export.")
    if mechanics or "team" in payload:
        attach_mechanics(report, log, payload.get("team"))
    if not report["format"].endswith("(Bo3)") and bo1_model is not None:
        return annotate(report, bo1_model)
    return annotate(report, model)


def handler(model, bo1_model=None, mechanics=False, sprite_pack=None, allow_remote=False):
    pack = sprite_pack if isinstance(sprite_pack, SpritePack) else SpritePack(sprite_pack)
    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            # Browsers may open speculative sockets before sending any HTTP bytes.
            # Bound idle header reads as well as request-body reads.
            self.request.settimeout(10)
            super().setup()

        def log_message(self, *_):
            pass  # Never log paths, raw inputs or user details.

        def send_bytes(self, status, body, mime):
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(body)

        def send_json(self, status, result):
            self.send_bytes(status, json.dumps(result, allow_nan=False).encode(), "application/json")

        def local(self):
            if allow_remote:
                return True
            expected = f"127.0.0.1:{self.server.server_port}"
            host = self.headers.get("Host")
            origin = self.headers.get("Origin")
            return host == expected and (origin is None or origin == "http://" + expected)

        def do_GET(self):
            if self.path == "/api/health":
                return self.send_json(200, {"status": "ok", "service": "vgc-replay-review",
                                            "mechanics": mechanics,
                                            "probability_model": model is not None,
                                            "bo1_probability_model": bo1_model is not None})
            if not self.local():
                return self.send_json(403, {"error": "Local access only."})
            if self.path == "/api/sprites":
                return self.send_json(200, pack.manifest())
            sprite = SPRITE_ROUTE.fullmatch(self.path)
            if sprite:
                asset = pack.read(*sprite.groups())
                if asset is None:
                    return self.send_json(404, {"error": "Not found."})
                body, mime = asset
                return self.send_bytes(200, body, mime)
            if self.path not in STATIC:
                return self.send_json(404, {"error": "Not found."})
            name, mime = STATIC[self.path]
            self.send_bytes(200, (WEB/name).read_bytes(), mime)

        def do_POST(self):
            if not self.local():
                return self.send_json(403, {"error": "Local access only."})
            if self.path not in ("/api/review", "/api/team"):
                return self.send_json(404, {"error": "Not found."})
            if self.headers.get_content_type() != "application/json" or self.headers.get("Transfer-Encoding"):
                return self.send_json(415, {"error": "Expected JSON."})
            try:
                n = int(self.headers.get("Content-Length", ""))
            except ValueError:
                return self.send_json(411, {"error": "Content length required."})
            if not 0 < n <= MAX_REQUEST:
                return self.send_json(413, {"error": "Replay request too large (8 MiB maximum)."})
            self.connection.settimeout(10)
            try:
                body = self.rfile.read(n)
                if len(body) != n:
                    raise ValueError("incomplete request")
                payload = json.loads(body)
                if self.path == "/api/team":
                    if not isinstance(payload, dict) or set(payload) != {"team"}:
                        raise TeamImportError("Expected a Showdown team text export.")
                    result = validate_team(payload["team"])
                else:
                    result = analyze(payload, model, bo1_model, mechanics)
                self.send_json(200, result)
            except TeamImportError as e:
                self.send_json(400, {"error": str(e)})
            except (ValueError, UnicodeError, RecursionError, OverflowError, TimeoutError):
                # Generic failure: unexpected protocol strings and personal data
                # never appear in errors. Do not reflect uploaded log fragments.
                self.send_json(400, {"error": "Review unavailable. Use a completed supported VGC doubles replay in HTML, JSON or plain-text log format."})
    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default=os.environ.get("VGC_HOST", "127.0.0.1"),
                        help="Bind address (default: VGC_HOST or 127.0.0.1; use 0.0.0.0 in containers)")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")),
                        help="Listen port (default: PORT env or 8000)")
    parser.add_argument("--model", type=Path, help="Optional trusted portable JSON model")
    parser.add_argument("--bo1-model", type=Path, help="Optional trusted portable M-D BO1 JSON")
    parser.add_argument("--mechanics", action="store_true", help="Enable optional local Champions calculator (npm ci --prefix mechanics)")
    parser.add_argument("--sprite-pack", type=Path, default=DEFAULT_SPRITE_PACK, help="Optional local authorized Smogon sprite checkout")
    parser.add_argument("--allow-remote", action="store_true",
                        help="Disable loopback Host/Origin gate (automatic when --host is not loopback)")
    args = parser.parse_args()
    model = validate_model(json.loads(args.model.read_text())) if args.model else None
    bo1_model = validate_model(json.loads(args.bo1_model.read_text())) if args.bo1_model else None
    if model is not None and model.get("domain", "bo3") != "bo3":
        parser.error("--model requires a BO3 model")
    if bo1_model is not None and bo1_model.get("domain") != "bo1":
        parser.error("--bo1-model requires a BO1 model")
    allow_remote = args.allow_remote or args.host not in LOOPBACK_HOSTS
    with ThreadingHTTPServer((args.host, args.port),
                             handler(model, bo1_model, args.mechanics, sprite_pack=args.sprite_pack,
                                     allow_remote=allow_remote)) as http:
        scope = "remote interface enabled" if allow_remote else "local only"
        print(f"Replay review: http://{args.host}:{http.server_port} ({scope})", flush=True)
        if allow_remote:
            print("Warning: no authentication, rate limits or upload persistence controls; not production-hardened.",
                  flush=True)
        http.serve_forever()


if __name__ == "__main__":
    main()
