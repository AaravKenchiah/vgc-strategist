"""Staging ingress security: exact Host/Origin and TLS-proxy-only Basic auth."""
import base64
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import threading
import unittest

from src import review_web
from src.deploy_smoke import check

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
