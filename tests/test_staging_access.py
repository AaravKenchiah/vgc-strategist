"""Staging ingress security: exact Host/Origin and TLS-proxy-only Basic auth."""
import base64
from http.client import HTTPConnection, HTTPSConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import json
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
        credential = review_web.staging_credential(ORIGIN, PASSWORD)
        self.token = credential.decode("ascii")
        upstream = stack.enter_context(review_web.BoundedReviewServer(
            ("127.0.0.1", 0), review_web.handler(
                None, mechanics=True, trusted_host=HOST, trusted_origin=ORIGIN, staging_auth=credential)))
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
                with_connection = HTTPConnection("127.0.0.1", upstream.server_port, timeout=5)
                try:
                    with_connection.request(self.command, self.path, body=payload, headers=forward)
                    response = with_connection.getresponse()
                    body = response.read()
                    self.send_response(response.status)
                    for name in ("Content-Type", "Content-Length", "Cache-Control",
                                 "Content-Security-Policy", "WWW-Authenticate"):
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
                         headers={"Host": "preview.example.invalid", **(headers or {})})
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
