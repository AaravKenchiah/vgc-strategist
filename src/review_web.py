"""Loopback-only replay review app; no uploads saved, no cloud calls."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path

from src.replay_parser import ROOT, ParseError
from src.replay_review import MAX_BYTES, review
from src.review_inference import annotate, validate_model

WEB = ROOT / "web"
MAX_REQUEST = MAX_BYTES
STATIC = {"/": ("index.html", "text/html; charset=utf-8"),
          "/app.js": ("app.js", "text/javascript; charset=utf-8"),
          "/style.css": ("style.css", "text/css; charset=utf-8"),
          "/demo.log": ("demo.log", "text/plain; charset=utf-8")}


def analyze(payload, model):
    if not isinstance(payload, dict) or set(payload) != {"side", "format", "content"}:
        raise ValueError("Expected replay file and player side.")
    side, kind, content = payload["side"], payload["format"], payload["content"]
    if side not in ("p1", "p2") or kind not in ("json", "log") or not isinstance(content, str):
        raise ValueError("Invalid replay type or player side.")
    if kind == "json":
        raw = json.loads(content)
        if not isinstance(raw, dict) or not isinstance(raw.get("log"), str):
            raise ValueError("Expected a Showdown replay JSON containing a log.")
        content = raw["log"]
    return annotate(review(content, side), model)


def handler(model):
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
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(body)

        def send_json(self, status, result):
            self.send_bytes(status, json.dumps(result, allow_nan=False).encode(), "application/json")

        def local(self):
            expected = f"127.0.0.1:{self.server.server_port}"
            host = self.headers.get("Host")
            origin = self.headers.get("Origin")
            return host == expected and (origin is None or origin == "http://" + expected)

        def do_GET(self):
            if not self.local():
                return self.send_json(403, {"error": "Local access only."})
            if self.path not in STATIC:
                return self.send_json(404, {"error": "Not found."})
            name, mime = STATIC[self.path]
            self.send_bytes(200, (WEB/name).read_bytes(), mime)

        def do_POST(self):
            if not self.local():
                return self.send_json(403, {"error": "Local access only."})
            if self.path != "/api/review":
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
                result = analyze(json.loads(body), model)
                self.send_json(200, result)
            except (ValueError, UnicodeError, RecursionError, OverflowError, TimeoutError):
                # Generic failure: unexpected protocol strings and personal data
                # never appear in errors. Do not reflect uploaded log fragments.
                self.send_json(400, {"error": "Review unavailable. Use a completed supported VGC doubles replay in JSON or plain-text log format."})
    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--model", type=Path, help="Optional trusted portable JSON model")
    args = parser.parse_args()
    model = validate_model(json.loads(args.model.read_text())) if args.model else None
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler(model)) as http:
        print(f"Replay review: http://127.0.0.1:{http.server_port} (local only)", flush=True)
        http.serve_forever()


if __name__ == "__main__":
    main()
