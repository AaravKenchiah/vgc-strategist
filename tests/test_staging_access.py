"""Staging ingress security: exact Host/Origin and TLS-proxy-only Basic auth."""
import base64
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import threading
import json
from unittest.mock import patch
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
