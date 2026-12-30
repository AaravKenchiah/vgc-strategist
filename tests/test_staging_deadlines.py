"""Local socket deadline and bounded upload-shape regressions."""
from http.client import HTTPConnection
import json
from pathlib import Path
import select
import socket
import threading
import time
import unittest
from unittest.mock import patch

from src import review_web

DEMO = (Path(__file__).resolve().parents[1] / "web" / "demo.log").read_text()


class DeadlineTests(unittest.TestCase):
    def setUp(self):
        # Accelerate total deadlines only: every trickled byte arrives well
        # within the unchanged ten-second inactivity timeout.
        self.enterContext(patch.object(review_web, "HEADER_DEADLINE", .8, create=True))
        self.enterContext(patch.object(review_web, "BODY_DEADLINE", .8, create=True))
        self.server = review_web.BoundedReviewServer(("127.0.0.1", 0), review_web.handler(None))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.server.server_port

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def post(self, payload):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=3)
        try:
            conn.request("POST", "/api/review", json.dumps(payload),
                         {"Content-Type": "application/json"})
            response = conn.getresponse()
            return response.status, response.read()
        finally:
            conn.close()

    def valid_upload(self):
        status, body = self.post({"side": "p1", "format": "log", "content": DEMO})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["turn_count"], 6)

    def trickle_until_closed(self, sock, byte):
        start = time.monotonic()
        data = bytearray()
        while time.monotonic() - start < 2.5:
            try:
                sock.sendall(byte)
                ready, _, _ = select.select([sock], [], [], .05)
                if ready:
                    chunk = sock.recv(8192)
                    if not chunk:
                        break
                    data.extend(chunk)
            except (BrokenPipeError, ConnectionResetError):
                break
        else:
            self.fail("trickled request remained open beyond total deadline")
        self.assertLess(time.monotonic() - start, 2.5)
        self.assertNotIn(b"private-test-fragment", data)
        return bytes(data)

    def test_header_trickle_closes_and_recovers(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=3) as sock:
            sock.sendall(b"GET /private-test-fragment HTTP/1.1\r\nX-Partial: ")
            self.trickle_until_closed(sock, b"x")
        self.valid_upload()

    def test_body_trickle_releases_post_slot_without_analysis(self):
        with patch.object(review_web, "analyze", wraps=review_web.analyze) as analyze:
            with socket.create_connection(("127.0.0.1", self.port), timeout=3) as sock:
                sock.sendall((f"POST /api/review HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\n"
                              "Content-Type: application/json\r\nContent-Length: 10000\r\n\r\n"
                              '{"content":"private-test-fragment').encode())
                response = self.trickle_until_closed(sock, b"x")
                self.assertNotIn(b"200 OK", response)
            analyze.assert_not_called()
            self.valid_upload()
            self.assertEqual(analyze.call_count, 1)

    def test_excess_inner_and_outer_json_shape_rejected(self):
        excessive = [0] * 5000
        status, _ = self.post({"side": "p1", "format": "log", "content": excessive})
        self.assertEqual(status, 400)
        inner = json.dumps({"log": DEMO, "extras": excessive})
        status, _ = self.post({"side": "p1", "format": "json", "content": inner})
        self.assertEqual(status, 400)
        # Punctuation in escaped log strings is not structural JSON.
        inner = json.dumps({"log": DEMO + "\n|c|Player|{},[]\\\" " * 100,
                            "metadata": {"array": ["{}[]", None, True]}})
        status, _ = self.post({"side": "p1", "format": "json", "content": inner})
        self.assertEqual(status, 200)

    def test_depth_and_quote_token_limits(self):
        for text in ('"x"' * 5000, '[' * 17 + '0' + ']' * 17):
            with self.assertRaises(ValueError):
                review_web.check_json_shape(text)

    def test_malformed_request_error_does_not_reflect_method(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=3) as sock:
            sock.sendall(b"private-test-fragment / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            response = bytearray()
            while chunk := sock.recv(4096):
                response.extend(chunk)
            self.assertIn(b"501", response)
            self.assertNotIn(b"private-test-fragment", response)
        self.valid_upload()
