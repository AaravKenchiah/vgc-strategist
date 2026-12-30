"""Loopback-first replay review app; no uploads saved, no cloud calls."""
import argparse
import base64
from contextlib import ExitStack
import hmac
import io
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
import stat
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

from src.replay_parser import ROOT, ParseError
from src.replay_review import MAX_BYTES, decode_replay, review
from src.review_inference import annotate, validate_model
from src.review_mechanics import attach_mechanics, validate_team, TeamImportError
from src.sprite_pack import SpritePack

WEB = ROOT / "web"
MAX_REQUEST = MAX_BYTES
MAX_CONNECTIONS = 8
SOCKET_IDLE_TIMEOUT = 10
HEADER_DEADLINE = 15
BODY_DEADLINE = 30
MAX_JSON_TOKENS = 4096
MAX_JSON_DEPTH = 16
_JSON_TOKEN = re.compile(r'["{}\[\],:]')


class DeadlineSocketReader(io.RawIOBase):
    """Bound every underlying receive by idle and monotonic phase limits.

    A buffered readline/read can perform many socket receives. Updating the
    timeout only at the BufferedReader boundary would still permit trickling.
    The server owns the socket; closing this wrapper only closes the stream.
    """

    def __init__(self, connection):
        super().__init__()
        self.connection = connection
        self.deadline = None

    def readable(self):
        return True

    def begin(self, seconds):
        self.deadline = time.monotonic() + seconds

    def remaining(self):
        if self.deadline is None:
            return SOCKET_IDLE_TIMEOUT
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("request read deadline")
        return min(remaining, SOCKET_IDLE_TIMEOUT)

    def readinto(self, buffer):
        self.connection.settimeout(self.remaining())
        return self.connection.recv_into(buffer)


def check_json_shape(text):
    # Skip strings using the stdlib C JSON-string scanner; count structural
    # tokens outside strings before allocating JSON trees. Covers both outer
    # request and optional nested replay container.
    index = depth = count = 0
    while match := _JSON_TOKEN.search(text, index):
        token = match[0]
        index = match.end()
        count += 1
        if count > MAX_JSON_TOKENS:
            raise ValueError("JSON token limit")
        if token == '"':
            _, index = json.decoder.scanstring(text, index, True)
            continue
        if token in "{[":
            depth += 1
        elif token in "}]":
            depth -= 1
        if not 0 <= depth <= MAX_JSON_DEPTH:
            raise ValueError("JSON structure limit")
    # json.loads still validates the grammar and top-level request shape.

MAX_LOG_LINES = 10_000
MAX_LOG_LINE_CHARS = 16_384
MAX_LOG_TURNS = 200
MAX_LOG_MOVES = 1_000
MAX_LOG_REVEALS = 128


class BoundedReviewServer(ThreadingHTTPServer):
    """Reject excess sockets before ThreadingMixIn creates a worker."""
    request_queue_size = MAX_CONNECTIONS

    def __init__(self, server_address, RequestHandlerClass, *args, **kwargs):
        if (getattr(RequestHandlerClass, "_private_serve", False)
                and server_address[0] != "127.0.0.1"):
            raise ValueError("Private Serve requires an exact IPv4 loopback bind.")
        self._connections = threading.BoundedSemaphore(MAX_CONNECTIONS)
        super().__init__(server_address, RequestHandlerClass, *args, **kwargs)

    def handle_error(self, request, client_address):
        # Exception traces can contain request-derived data or client addresses.
        # Keep diagnostics deliberately generic (disconnects are routine).
        pass

    def process_request(self, request, client_address):
        if not self._connections.acquire(blocking=False):
            # HTTP headers have not been read/authenticated. Close rather than
            # emitting an unsolicited HTTP response that could block accept().
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._connections.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._connections.release()


def check_log_work(log):
    # Timeline snapshots clone cumulative public move/item/ability evidence.
    # Bound those dimensions before constructing a report or Node payload.
    # Scope these stricter staging limits to the web entry point.
    lines = log.splitlines()
    if len(lines) > MAX_LOG_LINES:
        raise ValueError("too many replay lines")
    turns = moves = 0
    reveals = set()
    for line in lines:
        if len(line) > MAX_LOG_LINE_CHARS:
            raise ValueError("replay line too long")
        parts = line.split("|", 4)
        if len(parts) < 2 or parts[0]:
            continue
        kind = parts[1]
        turns += kind == "turn"
        moves += kind == "move"
        if kind in ("move", "-ability", "-item", "-enditem") and len(parts) >= 4:
            reveals.add(("item" if kind in ("-item", "-enditem") else kind, parts[3]))
        if turns > MAX_LOG_TURNS or moves > MAX_LOG_MOVES or len(reveals) > MAX_LOG_REVEALS:
            raise ValueError("replay work limit")

DEFAULT_SPRITE_PACK = ROOT / ".local" / "smogon-sprites"
SPRITE_ROUTE = re.compile(r"/sprite-pack/(front|back|icon)/([a-z0-9]{1,100})\Z")
STATIC = {"/": ("index.html", "text/html; charset=utf-8"),
          "/app.js": ("app.js", "text/javascript; charset=utf-8"),
          "/style.css": ("style.css", "text/css; charset=utf-8"),
          "/demo.log": ("demo.log", "text/plain; charset=utf-8"),
          "/forest-arena.webp": ("forest-arena.webp", "image/webp")}
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
RENDER_SECRET_ROOT = Path("/etc/secrets")
RENDER_MODEL_NAMES = {"bo3": "review-model-render-bo3.json", "bo1": "review-model-render-bo1.json"}
RENDER_SECRET_MAX_BYTES = 1_000_000
RENDER_SPRITE_ROOT = Path("/app/deploy-sprites")


def analyze(payload, model, bo1_model=None, mechanics=False):
    if not isinstance(payload, dict) or set(payload) not in ({"side", "format", "content"}, {"side", "format", "content", "team"}):
        raise ValueError("Expected replay file and player side.")
    side, kind, content = payload["side"], payload["format"], payload["content"]
    if side not in ("p1", "p2") or kind not in ("json", "log", "html") or not isinstance(content, str):
        raise ValueError("Invalid replay type or player side.")
    if kind == "json":
        check_json_shape(content)
    log = decode_replay(content, kind)
    check_log_work(log)
    report = review(log, side)
    if "team" in payload and not isinstance(payload["team"], str):
        raise TeamImportError("Use a Showdown team text export.")
    if mechanics or "team" in payload:
        attach_mechanics(report, log, payload.get("team"))
    if not report["format"].endswith("(Bo3)") and bo1_model is not None:
        return annotate(report, bo1_model)
    return annotate(report, model)


def single_header(headers, name: str) -> str | None:
    if hasattr(headers, "get_all"):
        values = headers.get_all(name) or []
        if len(values) > 1:
            raise ValueError(f"ambiguous {name}")
        return values[0] if values else None
    value = headers.get(name)
    if value and "," in value:
        raise ValueError(f"ambiguous {name}")
    return value


def validate_trusted_host(value: str, default_port: int | None = None) -> str:
    """Canonicalize an exact ASCII DNS/IPv4 authority, without wildcards."""
    match = re.fullmatch(
        r"([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?::([0-9]{1,5}))?", value or "")
    if not match:
        raise ValueError("Trusted host must be an exact DNS name or IPv4 address.")
    host, supplied_port = match.groups()
    if len(host) > 253 or any(not label or len(label) > 63 or label[0] == "-" or label[-1] == "-"
                             for label in host.split(".")):
        raise ValueError("Invalid trusted host.")
    port = int(supplied_port) if supplied_port is not None else default_port
    if port is None or not 1 <= port <= 65535:
        raise ValueError("Trusted host requires a valid port or origin scheme.")
    return f"{host.lower()}:{port}"


def normalize_trusted_origin(value: str) -> str:
    match = re.fullmatch(r"(https?)://([^/?#\s]+)", value or "")
    if not match:
        raise ValueError("Trusted origin must be http(s) with an exact authority only.")
    scheme, authority = match.groups()
    canonical = validate_trusted_host(authority, 443 if scheme == "https" else 80)
    return f"{scheme}://{canonical}"


def origin_host_port(origin: str) -> str:
    return normalize_trusted_origin(origin).split("://", 1)[1]


def origin_default_port(origin: str) -> int:
    return 443 if origin.startswith("https://") else 80


def staging_credential(origin: str, password: str | None) -> bytes | None:
    """Require a user-supplied secret for externally named HTTPS staging."""
    parsed = urlparse(normalize_trusted_origin(origin))
    external = parsed.hostname not in LOOPBACK_HOSTS
    if external and parsed.scheme != "https":
        raise ValueError("Remote staging requires an HTTPS origin behind trusted TLS termination.")
    if not password and not external:
        return None
    if not password or not re.fullmatch(r"[!-~]{24,128}", password):
        raise ValueError("Remote staging requires a strong 24–128 character VGC_STAGING_PASSWORD.")
    if parsed.scheme != "https":
        raise ValueError("Staging credentials require an HTTPS origin.")
    return b"Basic " + base64.b64encode(("review:" + password).encode("ascii"))


def credentials_authorized(headers, credential: bytes | None) -> bool:
    if credential is None:
        return True
    try:
        authorization = single_header(headers, "Authorization")
        return authorization is not None and hmac.compare_digest(authorization.encode("ascii"), credential)
    except (ValueError, UnicodeError):
        return False


def resolve_trusted_access(bind_host: str, port: int, trusted_host: str | None, trusted_origin: str | None):
    bind_non_loopback = bind_host not in LOOPBACK_HOSTS
    if bind_non_loopback and (not trusted_host or not trusted_origin):
        raise ValueError(
            "Non-loopback bind requires explicit --trusted-host and --trusted-origin "
            "(or VGC_TRUSTED_HOST and VGC_TRUSTED_ORIGIN)."
        )
    origin = normalize_trusted_origin(trusted_origin or f"http://127.0.0.1:{port}")
    host_hdr = validate_trusted_host(trusted_host or f"127.0.0.1:{port}", origin_default_port(origin))
    if origin_host_port(origin) != host_hdr:
        raise ValueError("Trusted origin host/port must match trusted Host.")
    return host_hdr, origin, bind_non_loopback


def request_authorized(headers, trusted_host: str, trusted_origin: str) -> bool:
    try:
        host = single_header(headers, "Host")
        if host is None:
            return False
        if validate_trusted_host(host, origin_default_port(trusted_origin)) != trusted_host:
            return False
        if hasattr(headers, "get_all"):
            origins = headers.get_all("Origin") or []
        else:
            raw = headers.get("Origin")
            origins = [raw] if raw else []
        if len(origins) > 1:
            return False
        if not origins:
            return True
        origin = origins[0]
        if "," in origin:
            return False
        try:
            return normalize_trusted_origin(origin) == trusted_origin
        except ValueError:
            return False
    except ValueError:
        return False


def require_strong_staging_credential(origin: str, credential: bytes | None, message: str):
    try:
        if not credential or not credential.startswith(b"Basic "):
            raise ValueError
        decoded = base64.b64decode(credential[6:], validate=True).decode("ascii")
        if not decoded.startswith("review:") or staging_credential(origin, decoded[7:]) != credential:
            raise ValueError
    except (ValueError, UnicodeError, TypeError):
        raise ValueError(message) from None


def validate_render_origin(origin: str, credential: bytes | None) -> str:
    parsed = urlparse(normalize_trusted_origin(origin))
    if (parsed.scheme != "https" or parsed.port != 443
            or not re.fullmatch(r"[^.]+\.onrender\.com", parsed.hostname or "")):
        raise ValueError("Full cloud mode requires an exact HTTPS Render-assigned onrender.com origin.")
    require_strong_staging_credential(origin, credential, "Full cloud mode requires a strong staging password.")
    return parsed.hostname


def validate_render_full(bind_host: str, origin: str, credential: bytes | None, env):
    # This is a configuration gate, not authentication of network traffic.
    # Only Render's managed HTTPS edge can establish the transport boundary.
    hostname = validate_render_origin(origin, credential)
    if bind_host != "0.0.0.0":
        raise ValueError("Full cloud mode requires the Render web service bind.")
    if (env.get("RENDER") != "true" or env.get("RENDER_SERVICE_TYPE") != "web"
            or env.get("IS_PULL_REQUEST") != "false"
            or env.get("RENDER_EXTERNAL_HOSTNAME") != hostname
            or env.get("RENDER_EXTERNAL_URL") != "https://" + hostname):
        raise ValueError("Full cloud mode requires matching Render web-service metadata, not a preview.")


def read_render_secret(expected: Path, remaining: int) -> bytes:
    """Read a provider-projected file only through a contained descriptor walk.

    Render may expose the exact configured filename as a symlink to a
    versioned file inside the runtime secret root. Resolve it for containment,
    then reopen every resolved directory and the final file without following
    any symlink. A rotation or changed file during the read fails closed.
    """
    try:
        root = RENDER_SECRET_ROOT.resolve(strict=True)
        target = expected.resolve(strict=True)
        relative = target.relative_to(root)
    except RuntimeError:  # pathlib's symlink-loop error on older Python versions
        raise ValueError from None
    if not relative.parts:
        raise ValueError

    def stamp(info):
        return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)

    directory_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    with ExitStack() as stack:
        directory_fd = os.open(root, directory_flags)
        stack.callback(os.close, directory_fd)
        for part in relative.parts[:-1]:
            directory_fd = os.open(part, directory_flags, dir_fd=directory_fd)
            stack.callback(os.close, directory_fd)
        name = relative.parts[-1]
        before = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
        if not stat.S_ISREG(before.st_mode) or not 0 < before.st_size <= remaining:
            raise ValueError
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                     dir_fd=directory_fd)
        with os.fdopen(fd, "rb") as source:
            info = os.fstat(source.fileno())
            if not stat.S_ISREG(info.st_mode) or stamp(info) != stamp(before):
                raise ValueError
            raw = source.read(remaining + 1)
            if (len(raw) != info.st_size or len(raw) > remaining
                    or stamp(os.fstat(source.fileno())) != stamp(info)):
                raise ValueError
        try:
            if (RENDER_SECRET_ROOT.resolve(strict=True) != root
                    or expected.resolve(strict=True) != target
                    or stamp(os.stat(name, dir_fd=directory_fd, follow_symlinks=False)) != stamp(info)):
                raise ValueError
        except RuntimeError:
            raise ValueError from None
        return raw


def render_models(bo3_path, bo1_path):
    """Read only the explicitly selected, bounded portable JSON secret files.

    Never copy these into an image or expose them through HTTP. Suppress file
    and JSON details on startup failure; the operator can verify files locally.
    """
    remaining = RENDER_SECRET_MAX_BYTES
    models = []
    try:
        for domain, selected in (("bo3", bo3_path), ("bo1", bo1_path)):
            if selected is None:
                models.append(None)
                continue
            expected = RENDER_SECRET_ROOT / RENDER_MODEL_NAMES[domain]
            if selected != expected:
                raise ValueError
            raw = read_render_secret(expected, remaining)
            remaining -= len(raw)
            model = validate_model(json.loads(raw))
            if model.get("domain", "bo3") != domain:
                raise ValueError
            models.append(model)
    except (OSError, ValueError, UnicodeError, RecursionError, OverflowError):
        raise ValueError("Invalid or unavailable Render model secret; check exact runtime filenames and combined size.") from None
    return tuple(models)


def validate_private_serve(bind_host: str, origin: str, owner_login: str,
                           credential: bytes | None) -> bytes:
    """Explicit owner-only Tailscale Serve mode; ordinary HTTPS stays synthetic.

    Serve injects identity headers after removing incoming client values.
    The only trust boundary for these headers is a loopback-only upstream.
    Local processes are inherently trusted. Tagged/Funnel traffic lacks identity.
    """
    if bind_host != "127.0.0.1":
        raise ValueError("Private Serve requires an exact IPv4 loopback bind.")
    parsed = urlparse(normalize_trusted_origin(origin))
    # Standard MagicDNS device + tailnet + ts.net, HTTPS default port only.
    if (parsed.scheme != "https" or parsed.port != 443
            or not re.fullmatch(r"[^.]+\.[^.]+\.ts\.net", parsed.hostname or "")):
        raise ValueError("Private Serve requires an exact HTTPS device.tailnet.ts.net origin.")
    require_strong_staging_credential(origin, credential, "Private Serve requires a strong staging password.")
    # Explicit ASCII email-form login, not a display name, group, wildcard or list.
    if (not isinstance(owner_login, str) or len(owner_login) > 254
            or not re.fullmatch(r"[A-Za-z0-9.!#$%&'+/=?^_`{|}~-]{1,64}@[A-Za-z0-9.-]+", owner_login)):
        raise ValueError("Private Serve requires an exact ASCII owner login.")
    domain = owner_login.rsplit("@", 1)[1]
    if "." not in domain:
        raise ValueError("Private Serve requires an exact ASCII owner login.")
    try:
        validate_trusted_host(domain, 443)
    except ValueError:
        raise ValueError("Private Serve requires an exact ASCII owner login.") from None
    return owner_login.encode("ascii")


def serve_identity_authorized(headers, expected: bytes) -> bool:
    try:
        login = single_header(headers, "Tailscale-User-Login")
        return login is not None and hmac.compare_digest(login.encode("ascii"), expected)
    except (ValueError, UnicodeError):
        return False


def unique_preview_fields(pairs):
    """Reject hidden duplicate JSON fields even if the final value is allowed."""
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate preview field.")
        result[key] = value
    return result


def handler(model, bo1_model=None, mechanics=False, sprite_pack=None,
            trusted_host: str | None = None, trusted_origin: str | None = None,
            staging_auth: bytes | None = None, private_serve_owner: str | None = None,
            render_full: bool = False):
    if bool(trusted_host) != bool(trusted_origin):
        raise ValueError("Trusted Host and Origin must be configured together.")
    if trusted_origin:
        trusted_origin = normalize_trusted_origin(trusted_origin)
        trusted_host = validate_trusted_host(trusted_host, origin_default_port(trusted_origin))
        if trusted_host != origin_host_port(trusted_origin):
            raise ValueError("Trusted Host and Origin must match.")
    external = bool(trusted_origin and urlparse(trusted_origin).hostname not in LOOPBACK_HOSTS)
    if external and not trusted_origin.startswith("https://"):
        raise ValueError("Remote preview requires HTTPS.")
    if external and staging_auth is None:
        raise ValueError("Remote staging handler requires authentication.")
    private_serve = private_serve_owner is not None
    expected_login = (validate_private_serve("127.0.0.1", trusted_origin or "",
                                             private_serve_owner, staging_auth)
                      if private_serve else None)
    if render_full:
        if private_serve:
            raise ValueError("Full cloud and private Serve modes are mutually exclusive.")
        validate_render_origin(trusted_origin or "", staging_auth)
    synthetic_preview = (external or staging_auth is not None) and not (private_serve or render_full)
    if synthetic_preview and (model is not None or bo1_model is not None):
        raise ValueError("Synthetic staging does not serve model artifacts.")
    demo = (WEB / "demo.log").read_text(encoding="utf-8") if synthetic_preview else None
    preview_error = {"error": "Synthetic preview only. Use the bundled example."}
    preview_page = None
    if synthetic_preview or render_full:
        index = (WEB / "index.html").read_bytes()
        if index.count(b"<body>") != 1:
            raise ValueError("Synthetic preview mode marker unavailable.")
        if render_full:
            old_notice = b"If hosted remotely, use the synthetic example only; do not upload private data."
            notice = (b"Authenticated Render cloud analysis: Render receives and processes these uploads. "
                      b"Only submit replays and team data you are authorized to share with this service.")
            if index.count(old_notice) != 1:
                raise ValueError("Cloud upload privacy notice unavailable.")
            preview_page = index.replace(b"<body>", b'<body data-preview="render-full">', 1).replace(old_notice, notice, 1)
        else:
            preview_page = index.replace(b"<body>", b'<body data-preview="synthetic">', 1)
    analysis_slot = threading.BoundedSemaphore(1)
    pack = (SpritePack() if synthetic_preview else
            sprite_pack if isinstance(sprite_pack, SpritePack) else SpritePack(sprite_pack))
    class Handler(BaseHTTPRequestHandler):
        _private_serve = private_serve
        _fixed_trusted_host = trusted_host
        _fixed_trusted_origin = trusted_origin

        def setup(self):
            # Browsers may open speculative sockets before sending any HTTP bytes.
            # Bound idle header reads as well as request-body reads.
            self.request.settimeout(SOCKET_IDLE_TIMEOUT)
            super().setup()
            self.rfile.close()
            self._reader = DeadlineSocketReader(self.request)
            self._reader.begin(HEADER_DEADLINE)
            self.rfile = io.BufferedReader(self._reader)

        def parse_request(self):
            parsed = super().parse_request()
            if parsed:
                self._reader.remaining()
            return parsed

        def send_error(self, code, message=None, explain=None):
            # Default HTTP parser errors can include raw request fragments.
            self.connection.settimeout(SOCKET_IDLE_TIMEOUT)
            super().send_error(code)

        def log_message(self, *_):
            pass  # Never log paths, raw inputs or user details.

        def trusted_pair(self):
            port = self.server.server_port
            host_hdr = self._fixed_trusted_host or f"127.0.0.1:{port}"
            origin = self._fixed_trusted_origin or f"http://127.0.0.1:{port}"
            origin = normalize_trusted_origin(origin)
            return validate_trusted_host(host_hdr, origin_default_port(origin)), origin

        def authorized(self):
            host_hdr, origin = self.trusted_pair()
            return request_authorized(self.headers, host_hdr, origin)

        def send_bytes(self, status, body, mime, extra_headers=None):
            self.connection.settimeout(SOCKET_IDLE_TIMEOUT)
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if render_full:
                self.send_header("Vary", "Authorization")
                self.send_header("Strict-Transport-Security", "max-age=31536000")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
            for header, value in (extra_headers or {}).items():
                self.send_header(header, value)
            self.end_headers()
            self.wfile.write(body)

        def send_json(self, status, result):
            self.send_bytes(status, json.dumps(result, allow_nan=False).encode(), "application/json")

        def staging_allowed(self):
            if render_full:
                # Render's edge terminates TLS. A single exact scheme is a
                # fail-closed consistency check, not proof of proxy identity.
                try:
                    secure_edge = single_header(self.headers, "X-Forwarded-Proto") == "https"
                except ValueError:
                    secure_edge = False
                if not secure_edge:
                    self.send_json(403, {"error": "HTTPS access only."})
                    return False
            if private_serve:
                # Defense in depth for callers constructing a generic server.
                # Only the local Serve proxy may supply a trusted identity.
                if (self.server.server_address[0] != "127.0.0.1"
                        or self.client_address[0] != "127.0.0.1"
                        or not serve_identity_authorized(self.headers, expected_login)):
                    self.send_json(403, {"error": "Private access only."})
                    return False
            if credentials_authorized(self.headers, staging_auth):
                return True
            self.send_bytes(401, b'{"error":"Authentication required."}', "application/json",
                            {"WWW-Authenticate": 'Basic realm="VGC private staging", charset="UTF-8"'})
            return False

        def do_GET(self):
            if not self.authorized():
                return self.send_json(403, {"error": "Local access only."})
            if self.path == "/api/health" and not private_serve:
                return self.send_json(200, {"status": "ok"})
            if not self.staging_allowed():
                return
            if self.path == "/api/health":
                return self.send_json(200, {"status": "ok"})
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
            body = preview_page if preview_page is not None and self.path == "/" else (WEB/name).read_bytes()
            self.send_bytes(200, body, mime)

        def do_POST(self):
            if not self.authorized():
                return self.send_json(403, {"error": "Local access only."})
            if not self.staging_allowed():
                return
            if render_full and not self.headers.get_all("Origin"):
                return self.send_json(403, {"error": "Same-origin access only."})
            if self.path not in ("/api/review", "/api/team"):
                return self.send_json(404, {"error": "Not found."})
            if synthetic_preview and self.path == "/api/team":
                return self.send_json(403, preview_error)
            if self.headers.get_content_type() != "application/json" or self.headers.get_all("Transfer-Encoding") is not None:
                return self.send_json(415, {"error": "Expected JSON without transfer encoding."})
            lengths = self.headers.get_all("Content-Length") or []
            if not lengths:
                return self.send_json(411, {"error": "Content length required."})
            if len(lengths) != 1 or not re.fullmatch(r"[0-9]+", lengths[0]):
                return self.send_json(400, {"error": "Invalid content length."})
            digits = lengths[0].lstrip("0")
            if not digits or len(digits) > len(str(MAX_REQUEST)) or int(digits) > MAX_REQUEST:
                return self.send_json(413, {"error": "Replay request too large (8 MiB maximum)."})
            n = int(digits)
            if not analysis_slot.acquire(blocking=False):
                return self.send_bytes(503, b'{"error":"Review busy. Please retry shortly."}',
                                       "application/json", {"Retry-After": "1"})
            try:
                self._reader.begin(BODY_DEADLINE)
                try:
                    body = self.rfile.read(n)
                    self._reader.remaining()
                    if len(body) != n:
                        raise ValueError("incomplete request")
                    text = body.decode("utf-8-sig")
                    check_json_shape(text)
                    if synthetic_preview:
                        try:
                            payload = json.loads(text, object_pairs_hook=unique_preview_fields)
                            allowed = (isinstance(payload, dict) and
                                       set(payload) == {"side", "format", "content"} and
                                       payload["side"] in ("p1", "p2") and
                                       payload["format"] == "log" and
                                       payload["content"] == demo)
                        except ValueError:
                            allowed = False
                        if not allowed:
                            return self.send_json(403, preview_error)
                    else:
                        payload = json.loads(text)
                    if self.path == "/api/team":
                        if not isinstance(payload, dict) or set(payload) != {"team"}:
                            raise TeamImportError("Expected a Showdown team text export.")
                        result = validate_team(payload["team"])
                    else:
                        result = analyze(payload, model, bo1_model, mechanics)
                    self.send_json(200, result)
                except TimeoutError:
                    self.send_json(408, {"error": "Request timed out."})
                except TeamImportError as e:
                    self.send_json(400, {"error": str(e)})
                except (ValueError, UnicodeError, RecursionError, OverflowError):
                    # Never reflect uploaded log fragments.
                    self.send_json(400, {"error": "Review unavailable. Use a completed supported VGC doubles replay in HTML, JSON or plain-text log format."})
            finally:
                analysis_slot.release()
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
    parser.add_argument("--sprite-pack", type=Path, help="Optional explicitly authorized Smogon sprite checkout")
    parser.add_argument("--trusted-host", default=os.environ.get("VGC_TRUSTED_HOST"),
                        help="Exact Host header clients must send (default: 127.0.0.1:PORT on loopback bind)")
    parser.add_argument("--trusted-origin", default=os.environ.get("VGC_TRUSTED_ORIGIN"),
                        help="Exact Origin for browser POSTs (default: http://127.0.0.1:PORT on loopback bind)")
    access_mode = parser.add_mutually_exclusive_group()
    access_mode.add_argument("--render-full", action="store_true",
                             help="Explicit authenticated full analysis on an assigned Render HTTPS web service")
    access_mode.add_argument("--private-serve", action="store_true",
                        help="Explicit owner-only Tailscale Serve via exact loopback bind and HTTPS origin")
    args = parser.parse_args()
    try:
        trusted_host, trusted_origin, bind_non_loopback = resolve_trusted_access(
            args.host, args.port, args.trusted_host, args.trusted_origin)
        credential = staging_credential(trusted_origin, os.environ.get("VGC_STAGING_PASSWORD"))
        owner = os.environ.get("VGC_TAILSCALE_OWNER_LOGIN", "") if args.private_serve else None
        if args.private_serve:
            validate_private_serve(args.host, trusted_origin, owner, credential)
        if args.render_full:
            validate_render_full(args.host, trusted_origin, credential, os.environ)
            if args.sprite_pack is not None and (args.sprite_pack != RENDER_SPRITE_ROOT
                    or not args.sprite_pack.is_dir() or args.sprite_pack.is_symlink()):
                raise ValueError("Full cloud mode requires an explicit authorized runtime sprite directory.")
            model, bo1_model = render_models(args.model, args.bo1_model)
            sprite_pack = args.sprite_pack
        else:
            sprite_pack = args.sprite_pack if args.sprite_pack is not None else DEFAULT_SPRITE_PACK
    except ValueError as exc:
        parser.error(str(exc))
    if credential is not None and not (args.private_serve or args.render_full) and (args.model or args.bo1_model):
        parser.error("Synthetic staging does not serve model artifacts.")
    if not args.render_full:
        model = validate_model(json.loads(args.model.read_text())) if args.model else None
        bo1_model = validate_model(json.loads(args.bo1_model.read_text())) if args.bo1_model else None
    if model is not None and model.get("domain", "bo3") != "bo3":
        parser.error("--model requires a BO3 model")
    if bo1_model is not None and bo1_model.get("domain") != "bo1":
        parser.error("--bo1-model requires a BO1 model")
    with BoundedReviewServer((args.host, args.port),
                             handler(model, bo1_model, args.mechanics, sprite_pack=sprite_pack,
                                     trusted_host=trusted_host, trusted_origin=trusted_origin,
                                     staging_auth=credential, private_serve_owner=owner,
                                     render_full=args.render_full)) as http:
        scope = ("Render full analysis" if args.render_full else "private Serve" if args.private_serve else
                 "loopback defaults" if not bind_non_loopback else "explicit trusted Host/Origin")
        print(f"Replay review: http://{args.host}:{http.server_port} ({scope})", flush=True)
        if not (args.private_serve or args.render_full):
            print(f"Trusted Host: {trusted_host}", flush=True)
            print(f"Trusted Origin: {trusted_origin}", flush=True)
        if args.private_serve:
            print("Private Serve requires an owner-only tailnet, HTTPS, and no Funnel. "
                  "Verify the actual proxy boundary before private uploads.", flush=True)
        if args.render_full:
            print("Authenticated Render HTTPS edge required; verify access, transport and caching before private uploads.",
                  flush=True)
        if bind_non_loopback:
            print("Warning: staging only; bounded concurrency, no per-client rate limits or production hardening. "
                  "Use loopback publish or trusted HTTPS proxy; never enable unauthenticated public access.",
                  flush=True)
        http.serve_forever()


if __name__ == "__main__":
    main()
