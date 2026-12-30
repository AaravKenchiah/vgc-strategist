"""Staging ingress security: exact Host/Origin and TLS-proxy-only Basic auth."""
import base64
from http.client import HTTPConnection, HTTPSConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import json
import os
import sys
import ssl
import subprocess
import tempfile
from pathlib import Path
from contextlib import ExitStack
import shutil
from unittest.mock import patch
import unittest
import urllib.request

from src import review_web
from src.deploy_smoke import check, check_staging, NoRedirect
from test_review_web import model_fixture, html_replay
from test_review_mechanics import demo_team

PASSWORD = "x" * 32  # Synthetic fixture, never used for deployment.
ORIGIN = "https://preview.example.invalid:443"
HOST = "preview.example.invalid:443"


class OriginTests(unittest.TestCase):
    def test_standard_https_host_port_equivalence(self):
        self.assertEqual(review_web.resolve_trusted_access(
            "0.0.0.0", 10000, "preview.example.invalid", "https://preview.example.invalid"),
            (HOST, ORIGIN, True))
        self.assertTrue(review_web.request_authorized(
            {"Host": "preview.example.invalid", "Origin": "https://preview.example.invalid"}, HOST, ORIGIN))
        self.assertFalse(review_web.request_authorized(
            {"Host": "preview.example.invalid:444", "Origin": "https://preview.example.invalid"}, HOST, ORIGIN))

    def test_malformed_origin_and_host_are_refused(self):
        for value in ("https://preview.example.invalid:0", "https://preview.example.invalid/",
                      " https://preview.example.invalid", "https://preview.example.invalid\t",
                      "https://user@preview.example.invalid", "https://preview.example.invalid,foo"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                review_web.normalize_trusted_origin(value)
        for value in ("preview.example.invalid:0", "preview.example.invalid,foo", "preview.example.invalid\n",
                      "user@preview.example.invalid:443", "*.example.invalid:443", "invalid..test:443"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                review_web.validate_trusted_host(value, 443)

    def test_external_origin_requires_https_and_long_password(self):
        for origin, secret in (("http://preview.example.invalid:80", PASSWORD), (ORIGIN, None), (ORIGIN, "short")):
            with self.subTest(origin=origin, secret_missing=secret is None), self.assertRaises(ValueError):
                review_web.staging_credential(origin, secret)
        self.assertIsNone(review_web.staging_credential("http://127.0.0.1:8000", None))
        self.assertIsNotNone(review_web.staging_credential(ORIGIN, PASSWORD))


class PrivateIngressTests(unittest.TestCase):
    def setUp(self):
        self.credential = review_web.staging_credential(ORIGIN, PASSWORD)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), review_web.handler(
            None, trusted_host=HOST, trusted_origin=ORIGIN, staging_auth=self.credential))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.token = "Basic " + base64.b64encode(("review:" + PASSWORD).encode()).decode()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self, path="/", method="GET", headers=None, body=None):
        conn = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            conn.request(method, path, body=body,
                         headers={"Host": "preview.example.invalid", **(headers or {})})
            response = conn.getresponse()
            return response.status, response.getheader("WWW-Authenticate"), response.read()
        finally:
            conn.close()

    def test_every_nonhealth_route_requires_auth(self):
        for path in ("/", "/app.js", "/demo.log", "/api/sprites", "/sprite-pack/front/test"):
            self.assertEqual(self.request(path)[0], 401)
        for path in ("/api/review", "/api/team"):
            self.assertEqual(self.request(path, "POST", {"Content-Type": "application/json"}, b"{}")[0], 401)
        self.assertIn("Basic", self.request()[1])
        self.assertEqual(self.request(headers={"Authorization": "Basic garbage"})[0], 401)
        self.assertEqual(self.request(headers={"Authorization": self.token})[0], 200)

    def test_authenticated_synthetic_upload(self):
        self.assertEqual(check("https://preview.example.invalid", staging_password=PASSWORD,
                               connect_base=f"http://127.0.0.1:{self.server.server_port}"), [])

    def test_external_handler_fails_closed_when_secret_unset(self):
        with self.assertRaises(ValueError):
            review_web.handler(None, trusted_host=HOST, trusted_origin=ORIGIN)

    def test_duplicate_auth_rejected(self):
        conn = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            conn.putrequest("GET", "/", skip_host=True)
            conn.putheader("Host", HOST)
            conn.putheader("Authorization", self.token)
            conn.putheader("Authorization", self.token)
            conn.endheaders()
            response = conn.getresponse()
            self.assertEqual(response.status, 401)
            response.read()
        finally:
            conn.close()

    def test_health_is_minimal_and_host_checked(self):
        self.assertEqual(self.request("/api/health")[2], b'{"status": "ok"}')
        self.assertEqual(self.request("/api/health", headers={"Host":"attacker.invalid"})[0], 403)
        self.assertEqual(self.request(headers={"Origin":"https://attacker.invalid",
                                              "Authorization":self.token})[0], 403)

    def test_preview_rejects_non_demo_or_team_before_analysis(self):
        demo = (review_web.WEB / "demo.log").read_text()
        headers = {"Authorization": self.token, "Content-Type": "application/json",
                   "Origin": "https://preview.example.invalid"}
        invalid = [
            {"side": "p1", "format": "log", "content": demo + "\n|c|synthetic-private-marker"},
            {"side": "p1", "format": "json", "content": demo},
            {"side": "p1", "format": "log", "content": demo, "team": "synthetic-private-marker"},
            {"side": "p1", "format": "log", "content": demo, "extra": "synthetic-private-marker"},
            {"side": "p3", "format": "log", "content": demo},
        ]
        with patch.object(review_web, "analyze") as analyze, patch.object(review_web, "validate_team") as validate:
            for payload in invalid:
                with self.subTest(keys=sorted(payload)):
                    status, _, response = self.request("/api/review", "POST", headers, json.dumps(payload).encode())
                    self.assertEqual(status, 403)
                    self.assertNotIn(b"synthetic-private-marker", response)
            duplicate = ('{"content":"synthetic-private-marker","side":"p1","format":"log","content":'
                         + json.dumps(demo) + '}').encode()
            self.assertEqual(self.request("/api/review", "POST", headers, duplicate)[0], 403)
            self.assertEqual(self.request("/api/team", "POST", headers, b'{"team":"synthetic-private-marker"}')[0], 403)
            analyze.assert_not_called()
            validate.assert_not_called()

    def test_preview_both_perspectives_and_server_rendered_mode(self):
        demo = (review_web.WEB / "demo.log").read_text()
        headers = {"Authorization": self.token, "Content-Type": "application/json",
                   "Origin": "https://preview.example.invalid"}
        self.assertIn(b'data-preview="synthetic"', self.request(headers=headers)[2])
        for side, outcome in (("p1","loss"),("p2","win")):
            status, _, response = self.request("/api/review", "POST", headers,
                json.dumps({"side": side, "format":"log", "content":demo}).encode())
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(response)["result"], outcome)

    def test_external_preview_refuses_model_artifacts(self):
        with self.assertRaises(ValueError):
            review_web.handler({"test": True}, trusted_host=HOST, trusted_origin=ORIGIN,
                               staging_auth=self.credential)

    def test_preview_does_not_read_configured_sprite_pack(self):
        with patch.object(review_web, "SpritePack", wraps=review_web.SpritePack) as pack:
            review_web.handler(None, sprite_pack="/nonexistent-local-art",
                               trusted_host=HOST, trusted_origin=ORIGIN,
                               staging_auth=self.credential)
            pack.assert_called_once_with()
        headers={"Authorization": self.token}
        manifest=json.loads(self.request("/api/sprites", headers=headers)[2])
        self.assertEqual(manifest, {"front": [], "back": [], "icon": []})
        self.assertEqual(self.request("/sprite-pack/front/incineroar", headers=headers)[0],404)

    def test_handler_rejects_incomplete_or_mismatched_trusted_boundary(self):
        for options in ({"trusted_host":HOST},
                        {"trusted_origin":ORIGIN},
                        {"trusted_host":HOST,"trusted_origin":"http://127.0.0.1:8000"},
                        {"trusted_host":"preview.example.invalid","trusted_origin":"http://preview.example.invalid",
                         "staging_auth":self.credential}):
            with self.subTest(options=options.keys()), self.assertRaises(ValueError):
                review_web.handler(None, **options)


@unittest.skipUnless(shutil.which("openssl"), "test-only ephemeral TLS certificate requires openssl")
class TLSProxyTests(unittest.TestCase):
    """Real TLS on loopback plus plaintext loopback upstream, not a deployable proxy.

    The certificate represents the loopback test address, while the explicit
    simulated external Host/Origin are preserved to the backend. The client
    trusts only the temporary certificate; never relax certificate validation.
    """

    def setUp(self):
        self._setup_proxy()

    def _setup_proxy(self, private=False, render=False):
        stack = ExitStack()
        self.addCleanup(stack.close)
        directory = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        key, cert = directory / "key.pem", directory / "cert.pem"
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
             "-keyout", str(key), "-out", str(cert), "-days", "1",
             "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15,
        )
        self.client_context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        self.client_context.load_verify_locations(cafile=str(cert))
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.minimum_version = ssl.TLSVersion.TLSv1_2
        tls.load_cert_chain(str(cert), str(key))
        self.proxy_host = SERVE_HOST if private else RENDER_HOST if render else "preview.example.invalid"
        origin = SERVE_ORIGIN if private else RENDER_ORIGIN if render else ORIGIN
        credential = review_web.staging_credential(origin, SERVE_PASSWORD if private else PASSWORD)
        self.token = credential.decode("ascii")
        self.edge_login = SERVE_OWNER if private else None
        self.edge_scheme = "https" if render else None
        kwargs = {}
        if private or render:
            sprite_dir = directory / "src" / "sprites" / "gen5"
            sprite_dir.mkdir(parents=True)
            self.sprite_fixture = base64.b64decode(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD0sAAAAASUVORK5CYII=")
            (sprite_dir / "ssynthetic.png").write_bytes(self.sprite_fixture)
            kwargs = {"sprite_pack": directory}
            if private:
                kwargs["private_serve_owner"] = SERVE_OWNER
            if render:
                kwargs["render_full"] = True
        upstream = stack.enter_context(review_web.BoundedReviewServer(
            ("127.0.0.1", 0), review_web.handler(
                model_fixture() if private or render else None, mechanics=True, trusted_host=self.proxy_host,
                trusted_origin=origin, staging_auth=credential, **kwargs)))
        self.upstream = upstream
        fixture = self
        upstream_thread = threading.Thread(target=upstream.serve_forever, daemon=True)
        upstream_thread.start()
        stack.callback(upstream_thread.join)
        stack.callback(upstream.shutdown)

        class TestEdge(BaseHTTPRequestHandler):
            def do_GET(self):
                self.forward()

            def do_POST(self):
                self.forward()

            def log_message(self, *_):
                pass

            def forward(self):
                # Minimal test shim: preserve boundary headers exactly, no
                # X-Forwarded-Host or Origin rewriting. Not a production proxy,
                # supports only these bounded fixtures, no streaming/upgrades.
                n = int(self.headers.get("Content-Length", "0"))
                if not 0 <= n <= 16_384:
                    self.send_error(413)
                    return
                payload = self.rfile.read(n) if n else None
                forward = {name: self.headers[name] for name in
                           ("Host", "Origin", "Authorization", "Content-Type",
                            "Content-Length", "X-Forwarded-Host", "X-Forwarded-Proto")
                           if name in self.headers}
                # Simulate documented Serve behavior: drop client-supplied
                # identity and inject the authenticated login out of band.
                if private and fixture.edge_login is not None:
                    forward["Tailscale-User-Login"] = fixture.edge_login
                if render:
                    # Simulate the TLS edge replacing the submitted scheme.
                    forward.pop("X-Forwarded-Proto", None)
                    if fixture.edge_scheme is not None:
                        forward["X-Forwarded-Proto"] = fixture.edge_scheme
                with_connection = HTTPConnection("127.0.0.1", upstream.server_port, timeout=5)
                try:
                    with_connection.request(self.command, self.path, body=payload, headers=forward)
                    response = with_connection.getresponse()
                    body = response.read()
                    self.send_response(response.status)
                    for name in ("Content-Type", "Content-Length", "Cache-Control",
                                 "Content-Security-Policy", "WWW-Authenticate", "Strict-Transport-Security", "Vary"):
                        value = response.getheader(name)
                        if value:
                            self.send_header(name, value)
                    self.end_headers()
                    self.wfile.write(body)
                finally:
                    with_connection.close()

        self.edge = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", 0), TestEdge))
        self.edge.socket = tls.wrap_socket(self.edge.socket, server_side=True)
        edge_thread = threading.Thread(target=self.edge.serve_forever, daemon=True)
        edge_thread.start()
        stack.callback(edge_thread.join)
        stack.callback(self.edge.shutdown)

    def request(self, path, method="GET", headers=None, payload=None, context=None):
        conn = HTTPSConnection("127.0.0.1", self.edge.server_port, timeout=5,
                               context=context or self.client_context)
        try:
            conn.request(method, path, body=None if payload is None else json.dumps(payload).encode(),
                         headers={"Host": self.proxy_host, **(headers or {})})
            response = conn.getresponse()
            return response.status, response.getheader("WWW-Authenticate"), response.read()
        finally:
            conn.close()

    def test_tls_trust_auth_static_and_health(self):
        # A default client must not trust our intentionally self-signed cert.
        with self.assertRaises(ssl.SSLCertVerificationError):
            self.request("/api/health", context=ssl.create_default_context())
        self.assertEqual(self.request("/api/health"), (200, None, b'{"status": "ok"}'))
        self.assertEqual(self.request("/")[0], 401)
        self.assertIn("Basic", self.request("/")[1])
        self.assertEqual(self.request("/app.js")[0], 401)
        headers = {"Authorization": self.token}
        self.assertIn(b'data-preview="synthetic"', self.request("/", headers=headers)[2])
        for path in ("/app.js", "/style.css", "/forest-arena.webp", "/demo.log"):
            self.assertEqual(self.request(path, headers=headers)[0], 200)

    def test_tls_proxy_preserves_external_boundary_and_synthetic_guard(self):
        headers = {"Authorization": self.token, "Origin": "https://preview.example.invalid",
                   "Content-Type": "application/json"}
        demo = (review_web.WEB / "demo.log").read_text(encoding="utf-8")
        with patch.object(review_web, "analyze", wraps=review_web.analyze) as analyze:
            for side, result in (("p1", "loss"), ("p2", "win")):
                payload = {"side": side, "format": "log", "content": demo}
                status, _, body = self.request("/api/review", "POST", headers, payload)
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(body)["result"], result)
                self.assertEqual(json.loads(body)["turn_count"], 6)
            self.assertEqual(analyze.call_count, 2)
            for altered in (
                {"Host": "attacker.invalid", "X-Forwarded-Host": "preview.example.invalid"},
                {"Origin": "https://attacker.invalid"},
                {"Origin": "http://preview.example.invalid", "X-Forwarded-Proto": "https"},
                {"Host": "preview.example.invalid:444"},
            ):
                self.assertEqual(self.request("/api/review", "POST", {**headers, **altered}, payload)[0], 403)
            self.assertEqual(self.request("/api/review", "POST",
                                         {**headers, "Authorization": "Basic garbage"}, payload)[0], 401)
            self.assertEqual(self.request("/api/health", headers={"Host": "attacker.invalid"})[0], 403)
            self.assertEqual(self.request("/api/review", "POST", headers,
                                         {**payload, "content": "synthetic-rejected"})[0], 403)
            self.assertEqual(self.request("/api/team", "POST", headers, {"team":"synthetic-rejected"})[0], 403)
            self.assertEqual(analyze.call_count, 2)

    def test_hosted_acceptance_through_real_tls(self):
        opener = urllib.request.build_opener(
            NoRedirect(), urllib.request.HTTPSHandler(context=self.client_context))
        args = dict(connect_base=f"https://127.0.0.1:{self.edge.server_port}", opener=opener)
        # An absent or wrong password must not pass the hosted acceptance gate.
        self.assertTrue(check_staging("https://preview.example.invalid", None, **args))
        self.assertTrue(check_staging("https://preview.example.invalid", "y" * 32, **args))
        # Strict mechanics are mandatory: runners lacking the pinned package
        # must report unavailability, not a successful timeline-only preview.
        with patch("src.review_mechanics.run_calculator",
                   side_effect=subprocess.TimeoutExpired("synthetic", 12)):
            failures = check_staging("https://preview.example.invalid", PASSWORD, **args)
            self.assertEqual(len(failures), 2)
            self.assertTrue(all("mechanics unavailable" in failure for failure in failures))
        failures = check_staging("https://preview.example.invalid", PASSWORD, **args)
        if (review_web.ROOT / "mechanics" / "node_modules" / "@smogon" / "calc").exists():
            self.assertEqual(failures, [])
        else:
            self.assertTrue(failures)
            self.assertTrue(all("mechanics unavailable" in failure for failure in failures))

# Fixed fabricated fixtures; never use an actual tailnet name, owner or secret.
SERVE_HOST = "review-device.synthetic-tailnet.ts.net"
SERVE_ORIGIN = "https://" + SERVE_HOST
SERVE_OWNER = "synthetic-owner@example.invalid"
SERVE_PASSWORD = "synthetic-fixture-" + "x" * 24


class PrivateServeBoundaryTests(unittest.TestCase):
    def test_private_mode_requires_loopback_exact_tailnet_https_and_owner(self):
        secret = review_web.staging_credential(SERVE_ORIGIN, SERVE_PASSWORD)
        self.assertEqual(review_web.validate_private_serve("127.0.0.1", SERVE_ORIGIN, SERVE_OWNER, secret),
                         SERVE_OWNER.encode("ascii"))
        for bind, origin, owner, credential in (
            ("0.0.0.0", SERVE_ORIGIN, SERVE_OWNER, secret),
            ("localhost", SERVE_ORIGIN, SERVE_OWNER, secret),
            ("127.0.0.1", "https://example.invalid", SERVE_OWNER, secret),
            ("127.0.0.1", SERVE_ORIGIN + ":8443", SERVE_OWNER, secret),
            ("127.0.0.1", "http://" + SERVE_HOST, SERVE_OWNER, secret),
            ("127.0.0.1", "https://synthetic-tailnet.ts.net", SERVE_OWNER, secret),
            ("127.0.0.1", SERVE_ORIGIN, "", secret),
            ("127.0.0.1", SERVE_ORIGIN, "a,b@example.invalid", secret),
            ("127.0.0.1", SERVE_ORIGIN, SERVE_OWNER, None),
            ("127.0.0.1", SERVE_ORIGIN, SERVE_OWNER, b"Basic garbage"),
        ):
            with self.subTest(bind=bind, origin=origin), self.assertRaises(ValueError):
                review_web.validate_private_serve(bind, origin, owner, credential)

    def test_private_handler_refuses_nonloopback_server(self):
        secret = review_web.staging_credential(SERVE_ORIGIN, SERVE_PASSWORD)
        handler = review_web.handler(None, trusted_host=SERVE_HOST, trusted_origin=SERVE_ORIGIN,
                                     staging_auth=secret, private_serve_owner=SERVE_OWNER)
        with self.assertRaises(ValueError):
            review_web.BoundedReviewServer(("0.0.0.0", 0), handler)

    def test_tailnet_hostname_alone_is_still_synthetic_only(self):
        secret = review_web.staging_credential(SERVE_ORIGIN, SERVE_PASSWORD)
        with self.assertRaises(ValueError):
            review_web.handler(model_fixture(), trusted_host=SERVE_HOST,
                               trusted_origin=SERVE_ORIGIN, staging_auth=secret)

@unittest.skipUnless(shutil.which("openssl"), "test-only ephemeral TLS certificate requires openssl")
class PrivateServeTLSProxyTests(unittest.TestCase):
    _setup_proxy = TLSProxyTests._setup_proxy
    request = TLSProxyTests.request

    def setUp(self):
        self._setup_proxy(private=True)
        self.headers = {"Authorization": self.token, "Origin": SERVE_ORIGIN,
                        "Content-Type": "application/json"}
        self.demo = (review_web.WEB / "demo.log").read_text(encoding="utf-8")

    def test_private_routes_require_both_identity_and_authentication(self):
        routes = (("/", "GET", None), ("/api/health", "GET", None),
                  ("/app.js", "GET", None), ("/api/sprites", "GET", None),
                  ("/sprite-pack/front/synthetic", "GET", None),
                  ("/api/review", "POST", {"side": "p1", "format": "log", "content": self.demo}),
                  ("/api/team", "POST", {"team": "fabricated-test-fixture"}))
        with patch.object(review_web, "analyze") as analyze, patch.object(review_web, "validate_team") as validate:
            for route, method, payload in routes:
                with self.subTest(route=route):
                    self.edge_login = None
                    self.assertEqual(self.request(route, method, self.headers, payload)[0], 403)
                    self.edge_login = "other-fixture@example.invalid"
                    # Client spoofing has no effect through the test Serve edge.
                    self.assertEqual(self.request(route, method,
                        {**self.headers, "Tailscale-User-Login": SERVE_OWNER}, payload)[0], 403)
                    self.edge_login = SERVE_OWNER
                    self.assertEqual(self.request(route, method,
                        {**self.headers, "Authorization": "Basic garbage"}, payload)[0], 401)
                    self.assertEqual(self.request(route, method,
                        {**self.headers, "Origin": "https://attacker.invalid"}, payload)[0], 403)
                    self.assertEqual(self.request(route, method,
                        {**self.headers, "Host": "attacker.invalid"}, payload)[0], 403)
            analyze.assert_not_called()
            validate.assert_not_called()

    def test_private_owner_can_access_full_review_and_synthetic_sprite(self):
        status, _, body = self.request("/", headers=self.headers)
        self.assertEqual(status, 200)
        self.assertNotIn(b'data-preview="synthetic"', body)
        self.assertEqual(self.request("/api/health", headers=self.headers)[0], 200)
        self.assertEqual(json.loads(self.request("/api/sprites", headers=self.headers)[2]),
                         {"front": ["synthetic"], "back": [], "icon": []})
        self.assertEqual(self.request("/sprite-pack/front/synthetic", headers=self.headers)[2],
                         self.sprite_fixture)
        model_log = self.demo + "\n|c|Synthetic speaker|Synthetic uploaded comment"
        for side in ("p1", "p2"):
            payload = {"side": side, "format": "html", "content": html_replay(model_log)}
            status, _, body = self.request("/api/review", "POST", self.headers, payload)
            self.assertEqual(status, 200)
            report = json.loads(body)
            self.assertEqual(report["perspective"], side)
            self.assertTrue(report["probability_model"]["available"])
            self.assertNotIn(b"Synthetic uploaded comment", body)
        # The real team parser runs with the pinned dependency. Otherwise
        # verify the authorized request reaches that same entry point and
        # reports explicit calculator unavailability rather than access denial.
        status, _, body = self.request("/api/team", "POST", self.headers, {"team": demo_team()})
        if (review_web.ROOT / "mechanics" / "node_modules" / "@smogon" / "calc").exists():
            self.assertEqual(status, 200)
            self.assertEqual(len(json.loads(body)["team"]), 6)
        else:
            self.assertEqual(status, 400)

    def test_duplicate_identity_is_rejected_at_loopback_upstream(self):
        # Exercise actual duplicate headers independently of edge stripping.
        c = HTTPConnection("127.0.0.1", self.upstream.server_port, timeout=5)
        try:
            c.putrequest("GET", "/", skip_host=True)
            c.putheader("Host", SERVE_HOST)
            c.putheader("Authorization", self.token)
            c.putheader("Tailscale-User-Login", SERVE_OWNER)
            c.putheader("Tailscale-User-Login", SERVE_OWNER)
            c.endheaders()
            res = c.getresponse()
            self.assertEqual(res.status, 403)
            self.assertNotIn(SERVE_OWNER.encode(), res.read())
        finally:
            c.close()


# Fabricated Render metadata, not a real account/service.
RENDER_HOST = "synthetic-review.onrender.com"
RENDER_ORIGIN = "https://" + RENDER_HOST
RENDER_ENV = {"RENDER": "true", "RENDER_SERVICE_TYPE": "web", "IS_PULL_REQUEST": "false",
              "RENDER_EXTERNAL_HOSTNAME": RENDER_HOST, "RENDER_EXTERNAL_URL": RENDER_ORIGIN}


class RenderFullBoundaryTests(unittest.TestCase):
    def test_full_mode_requires_exact_render_runtime_metadata_and_https(self):
        credential = review_web.staging_credential(RENDER_ORIGIN, PASSWORD)
        review_web.validate_render_full("0.0.0.0", RENDER_ORIGIN, credential, RENDER_ENV)
        for bind, origin, auth, env in (
            ("127.0.0.1", RENDER_ORIGIN, credential, RENDER_ENV),
            ("0.0.0.0", "https://not-render.example.invalid", credential, RENDER_ENV),
            ("0.0.0.0", RENDER_ORIGIN + ":444", credential, RENDER_ENV),
            ("0.0.0.0", RENDER_ORIGIN, b"Basic malformed", RENDER_ENV),
            ("0.0.0.0", RENDER_ORIGIN, credential, {}),
            ("0.0.0.0", RENDER_ORIGIN, credential, {**RENDER_ENV, "IS_PULL_REQUEST": "true"}),
            ("0.0.0.0", RENDER_ORIGIN, credential, {**RENDER_ENV, "RENDER_EXTERNAL_HOSTNAME": "other.onrender.com"}),
        ):
            with self.subTest(bind=bind, origin=origin), self.assertRaises(ValueError):
                review_web.validate_render_full(bind, origin, auth, env)

    def test_render_hostname_by_itself_does_not_unlock_full_mode(self):
        credential = review_web.staging_credential(RENDER_ORIGIN, PASSWORD)
        with self.assertRaises(ValueError):
            review_web.handler(model_fixture(), trusted_host=RENDER_HOST,
                               trusted_origin=RENDER_ORIGIN, staging_auth=credential)

    def test_render_sprite_path_must_be_explicit_private_image_directory(self):
        self.assertEqual(review_web.RENDER_SPRITE_ROOT, Path("/app/deploy-sprites"))
        env = {**os.environ, **RENDER_ENV, "VGC_STAGING_PASSWORD": PASSWORD}
        for path in ("/tmp/vgc-render-sprites", "/etc/secrets", "/app", "/app/deploy-sprites/../src"):
            with self.subTest(path=path):
                result = subprocess.run(
                    [sys.executable, "-m", "src.review_web", "--render-full", "--host", "0.0.0.0",
                     "--trusted-host", RENDER_HOST, "--trusted-origin", RENDER_ORIGIN,
                     "--sprite-pack", path],
                    env=env, capture_output=True, text=True, timeout=10)
                self.assertEqual(result.returncode, 2)
                self.assertIn("explicit authorized runtime sprite directory", result.stderr)

    def test_runtime_models_only_read_the_specific_bounded_secret_files(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
                review_web, "RENDER_SECRET_ROOT", Path(directory)):
            root = Path(directory)
            bo3 = root / review_web.RENDER_MODEL_NAMES["bo3"]
            bo1 = root / review_web.RENDER_MODEL_NAMES["bo1"]
            bo3.write_text(json.dumps(model_fixture()))
            bo1.write_text(json.dumps({**model_fixture(), "domain": "bo1"}))
            self.assertEqual(review_web.render_models(bo3, bo1)[1]["domain"], "bo1")
            self.assertEqual(review_web.render_models(None, None), (None, None))
            with self.assertRaises(ValueError):
                review_web.render_models(bo1, bo3)
            with self.assertRaises(ValueError):
                review_web.render_models(root / "other.json", None)
            with patch.object(review_web, "RENDER_SECRET_MAX_BYTES", 10), self.assertRaises(ValueError):
                review_web.render_models(bo3, bo1)
            # Exact selected filename may be a provider-projected symlink.
            alias_target = root / "alias.json"
            bo3.rename(alias_target)
            bo3.symlink_to(alias_target)
            self.assertEqual(review_web.render_models(bo3, None)[0], model_fixture())

    def test_projection_links_require_contained_regular_files_and_valid_domains(self):
        with tempfile.TemporaryDirectory() as directory, tempfile.TemporaryDirectory() as outside:
            root = Path(directory)
            name = review_web.RENDER_MODEL_NAMES["bo3"]
            selected = root / name
            version = root / "..version"
            version.mkdir()
            target = version / name
            target.write_text(json.dumps(model_fixture()))
            (root / "..data").symlink_to(version.name, target_is_directory=True)
            selected.symlink_to(Path("..data") / name)
            with patch.object(review_web, "RENDER_SECRET_ROOT", root):
                self.assertEqual(review_web.render_models(selected, None)[0], model_fixture())
                target.write_text(json.dumps({**model_fixture(), "domain": "bo1"}))
                with self.assertRaises(ValueError):
                    review_web.render_models(selected, None)
                target.write_text(json.dumps(model_fixture()))
                with patch.object(review_web, "RENDER_SECRET_MAX_BYTES", 10), self.assertRaises(ValueError):
                    review_web.render_models(selected, None)
                outside_file = Path(outside) / name
                outside_file.write_text(json.dumps(model_fixture()))
                target.unlink()
                target.symlink_to(outside_file)
                with self.assertRaises(ValueError):
                    review_web.render_models(selected, None)
                target.unlink()
                target.mkdir()
                with self.assertRaises(ValueError):
                    review_web.render_models(selected, None)
                target.rmdir()
                os.mkfifo(target)
                with self.assertRaises(ValueError):
                    review_web.render_models(selected, None)

    def test_projected_link_rotation_during_open_fails_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            name = review_web.RENDER_MODEL_NAMES["bo3"]
            selected = root / name
            for revision in ("..revision1", "..revision2"):
                version = root / revision
                version.mkdir()
                (version / name).write_text(json.dumps(model_fixture()))
            link = root / "..data"
            link.symlink_to("..revision1", target_is_directory=True)
            selected.symlink_to(Path("..data") / name)
            real_open = os.open
            def rotate_after_open(path, *args, **kwargs):
                fd = real_open(path, *args, **kwargs)
                if path == name and kwargs.get("dir_fd") is not None:
                    link.unlink()
                    link.symlink_to("..revision2", target_is_directory=True)
                return fd
            with patch.object(review_web, "RENDER_SECRET_ROOT", root), patch.object(
                    review_web.os, "open", side_effect=rotate_after_open), self.assertRaises(ValueError):
                review_web.render_models(selected, None)


@unittest.skipUnless(shutil.which("openssl"), "test-only ephemeral TLS certificate requires openssl")
class RenderFullTLSProxyTests(unittest.TestCase):
    _setup_proxy = TLSProxyTests._setup_proxy
    request = TLSProxyTests.request

    def setUp(self):
        self._setup_proxy(render=True)
        self.headers = {"Authorization": self.token, "Origin": RENDER_ORIGIN,
                        "Content-Type": "application/json"}
        self.demo = (review_web.WEB / "demo.log").read_text(encoding="utf-8")

    def test_full_cloud_unauthenticated_denied_before_analysis(self):
        routes = (("/", "GET", None), ("/app.js", "GET", None), ("/api/sprites", "GET", None),
                  ("/sprite-pack/front/synthetic", "GET", None),
                  ("/api/review", "POST", {"side": "p1", "format": "log", "content": self.demo}),
                  ("/api/team", "POST", {"team": "synthetic-fixture"}))
        with patch.object(review_web, "analyze") as analyze, patch.object(review_web, "validate_team") as validate:
            for route, method, payload in routes:
                with self.subTest(route=route):
                    self.assertEqual(self.request(route, method, {}, payload)[0], 401)
                    self.assertEqual(self.request(route, method,
                        {**self.headers, "Authorization": "Basic garbage"}, payload)[0], 401)
                    self.assertEqual(self.request(route, method,
                        {**self.headers, "Origin": "https://attacker.invalid"}, payload)[0], 403)
                    self.assertEqual(self.request(route, method,
                        {**self.headers, "Host": "attacker.invalid"}, payload)[0], 403)
                    self.edge_scheme = None
                    self.assertEqual(self.request(route, method, self.headers, payload)[0], 403)
                    self.edge_scheme = "http"
                    self.assertEqual(self.request(route, method,
                        {**self.headers, "X-Forwarded-Proto": "https"}, payload)[0], 403)
                    self.edge_scheme = "https"
                    if method == "POST":
                        self.assertEqual(self.request(route, method,
                            {k: v for k, v in self.headers.items() if k != "Origin"}, payload)[0], 403)
            analyze.assert_not_called()
            validate.assert_not_called()

    def test_authenticated_full_review_model_sprite_and_team(self):
        self.assertEqual(self.request("/api/health"), (200, None, b'{"status": "ok"}'))
        status, _, body = self.request("/", headers=self.headers)
        self.assertEqual(status, 200)
        self.assertIn(b'data-preview="render-full"', body)
        self.assertIn(b"Render receives and processes these uploads", body)
        self.assertNotIn(b'data-preview="synthetic"', body)
        self.assertEqual(json.loads(self.request("/api/sprites", headers=self.headers)[2]),
                         {"front": ["synthetic"], "back": [], "icon": []})
        self.assertEqual(self.request("/sprite-pack/front/synthetic", headers=self.headers)[2],
                         self.sprite_fixture)
        for side in ("p1", "p2"):
            payload = {"side": side, "format": "html",
                       "content": html_replay(self.demo + "\n|c|Synthetic speaker|Fabricated cloud upload")}
            status, _, body = self.request("/api/review", "POST", self.headers, payload)
            self.assertEqual(status, 200)
            report = json.loads(body)
            self.assertEqual(report["perspective"], side)
            self.assertTrue(report["probability_model"]["available"])
            for secret in (b"Fabricated cloud upload", b"coefficients", b"lake_sha256"):
                self.assertNotIn(secret, body)
        status, _, body = self.request("/api/team", "POST", self.headers, {"team": demo_team()})
        if (review_web.ROOT / "mechanics" / "node_modules" / "@smogon" / "calc").exists():
            self.assertEqual(status, 200)
            self.assertEqual(len(json.loads(body)["team"]), 6)
        else:
            self.assertEqual(status, 400)
        for path in ("/etc/secrets/review-model-render-bo3.json", "/review-model-render-bo3.json",
                     "/sprite-pack/front/../../etc/secrets/review-model-render-bo3.json"):
            self.assertEqual(self.request(path, headers=self.headers)[0], 404)
        conn = HTTPSConnection("127.0.0.1", self.edge.server_port, timeout=5, context=self.client_context)
        try:
            conn.request("GET", "/", headers={"Host": RENDER_HOST, **self.headers})
            response = conn.getresponse()
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            self.assertEqual(response.getheader("Vary"), "Authorization")
            self.assertEqual(response.getheader("Strict-Transport-Security"), "max-age=31536000")
            response.read()
        finally:
            conn.close()

    def test_duplicate_scheme_and_auth_are_denied_at_actual_upstream(self):
        for name, values, expected in (
            ("X-Forwarded-Proto", ("https", "https"), 403),
            ("Authorization", (self.token, self.token), 401),
        ):
            conn = HTTPConnection("127.0.0.1", self.upstream.server_port, timeout=5)
            try:
                conn.putrequest("GET", "/", skip_host=True)
                conn.putheader("Host", RENDER_HOST)
                if name != "Authorization":
                    conn.putheader("Authorization", self.token)
                if name != "X-Forwarded-Proto":
                    conn.putheader("X-Forwarded-Proto", "https")
                for value in values:
                    conn.putheader(name, value)
                conn.endheaders()
                response = conn.getresponse()
                self.assertEqual(response.status, expected)
                self.assertNotIn(self.token.encode(), response.read())
            finally:
                conn.close()
