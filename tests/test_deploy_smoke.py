"""Deploy smoke helper and integration with the loopback review server."""
import json
import subprocess
import threading
import unittest
from unittest.mock import patch
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer

from src.deploy_smoke import check, smoke_headers, representative_log, validate_report, REPRESENTATIVE_TURNS
from src.replay_review import review
from src.review_web import handler, normalize_trusted_origin, request_authorized
from test_review_web import model_fixture


class _Headers:
    def __init__(self, items: dict[str, str]):
        self._items = {k.lower(): v for k, v in items.items()}

    def get(self, name, default=None):
        return self._items.get(name.lower(), default)

    def get_all(self, name):
        value = self._items.get(name.lower())
        return [value] if value is not None else None


class DeploySmokeTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler(model_fixture()))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def test_check_passes_against_running_server(self):
        self.assertEqual(check(self.base), [])

    def test_check_reports_health_failure(self):
        failures = check("http://127.0.0.1:1")
        self.assertTrue(any("health" in f.lower() for f in failures))

    def test_smoke_headers_match_base(self):
        base = "http://127.0.0.1:18080"
        self.assertEqual(smoke_headers(base), {"Host": "127.0.0.1:18080", "Origin": "http://127.0.0.1:18080"})


class RepresentativeSmokeTests(unittest.TestCase):
    def test_generator_is_deterministic_and_preserves_opening_and_result(self):
        log = representative_log()
        self.assertEqual(log, representative_log())
        actual = review(log, "p1")
        self.assertEqual(actual["result"], "loss")
        self.assertEqual([turn["turn"] for turn in actual["turns"]],
                         list(range(1, REPRESENTATIVE_TURNS + 1)))
        self.assertTrue(actual["turns"][-1]["end"]["p1a"]["fainted"])

    def test_validator_rejects_partial_and_undisclosed_mechanics(self):
        report = review(representative_log(), "p1")
        self.assertTrue(validate_report(report, REPRESENTATIVE_TURNS, False, True, []))
        report["mechanics"] = {"available": True}
        self.assertTrue(validate_report(report, REPRESENTATIVE_TURNS, False, True, []))
        report["mechanics"] = {"available": False, "reason": "Synthetic fallback"}
        observations = []
        self.assertEqual(validate_report(report, REPRESENTATIVE_TURNS, False, True, observations), [])
        self.assertTrue(observations[0].startswith("WARNING:"))
        self.assertTrue(validate_report(report, REPRESENTATIVE_TURNS, True, True, []))
        report["turns"].pop()
        self.assertTrue(validate_report(report, REPRESENTATIVE_TURNS, False, True, []))

    def test_running_handler_timeout_fallback_visible_and_strict_rejected(self):
        # Force the existing calculator timeout path, no Node dependency or
        # sleeping fake workload. Exercise the actual synthetic HTTP report.
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, mechanics=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        try:
            with patch("src.review_mechanics.run_calculator",
                       side_effect=subprocess.TimeoutExpired("synthetic", 12)):
                observations = []
                self.assertEqual(check(base, representative=True, observations=observations), [])
                self.assertEqual(len(observations), 1)
                self.assertIn("mechanics unavailable", observations[0])
                self.assertTrue(check(base, representative=True, require_mechanics=True))
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


class TrustedAccessTests(unittest.TestCase):
    def test_trusted_origin_requires_explicit_port(self):
        self.assertEqual(normalize_trusted_origin("http://127.0.0.1:8000"), "http://127.0.0.1:8000")
        with self.assertRaises(ValueError):
            normalize_trusted_origin("http://127.0.0.1/evil")

    def test_rejects_hostile_origin_and_host(self):
        trusted_host = "127.0.0.1:8000"
        trusted_origin = "http://127.0.0.1:8000"
        self.assertFalse(request_authorized(_Headers({"Host": "attacker.invalid", "Origin": "https://attacker.invalid"}),
                                             trusted_host, trusted_origin))
        self.assertFalse(request_authorized(_Headers({"Host": trusted_host, "Origin": "https://malicious.invalid"}),
                                             trusted_host, trusted_origin))
        self.assertTrue(request_authorized(_Headers({"Host": trusted_host}), trusted_host, trusted_origin))


class ContainerBindSecurityTests(unittest.TestCase):
    """Non-loopback bind keeps Host/Origin enforcement via explicit trusted pair."""

    def setUp(self):
        self.trusted_host = "127.0.0.1:18080"
        self.trusted_origin = "http://127.0.0.1:18080"
        self.server = ThreadingHTTPServer(
            ("127.0.0.1", 0),
            handler(
                model_fixture(),
                trusted_host=self.trusted_host,
                trusted_origin=self.trusted_origin,
            ),
        )
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.conn_port = self.server.server_port

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self, path="/", method="GET", headers=None, body=None):
        c = HTTPConnection("127.0.0.1", self.conn_port, timeout=5)
        try:
            c.request(method, path, body=body, headers=headers or {})
            r = c.getresponse()
            return r.status, r.read()
        finally:
            c.close()

    def test_hostile_host_and_origin_rejected(self):
        self.assertEqual(self.request(headers={"Host": "attacker.invalid"})[0], 403)
        self.assertEqual(
            self.request(
                "/api/review",
                method="POST",
                headers={
                    "Host": self.trusted_host,
                    "Origin": "https://malicious.invalid",
                    "Content-Type": "application/json",
                    "Content-Length": "2",
                },
                body=b"{}",
            )[0],
            403,
        )
        self.assertEqual(self.request("/api/health", headers={"Host": "attacker.invalid"})[0], 403)

    def test_missing_and_duplicate_host_rejected(self):
        for values in ([], [self.trusted_host, self.trusted_host]):
            c = HTTPConnection("127.0.0.1", self.conn_port, timeout=5)
            try:
                c.putrequest("GET", "/api/health", skip_host=True)
                for value in values:
                    c.putheader("Host", value)
                c.endheaders()
                response = c.getresponse()
                self.assertEqual(response.status, 403)
                response.read()
            finally:
                c.close()

    def test_trusted_smoke_against_simulated_publish(self):
        publish = "http://127.0.0.1:18080"
        connect = f"http://127.0.0.1:{self.conn_port}"
        self.assertEqual(check(publish, connect_base=connect), [])


if __name__ == "__main__":
    unittest.main()
