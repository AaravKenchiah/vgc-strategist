"""Deploy smoke helper and integration with the loopback review server."""
import threading
import unittest
from http.server import ThreadingHTTPServer

from src.deploy_smoke import check
from src.review_web import handler
from test_review_web import model_fixture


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


class RemoteBindTests(unittest.TestCase):
    def test_malicious_host_allowed_when_remote_flag_set(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(model_fixture(), allow_remote=True))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            import urllib.request

            port = server.server_port
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/",
                headers={"Host": "attacker.invalid"},
                method="GET",
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__ == "__main__":
    unittest.main()