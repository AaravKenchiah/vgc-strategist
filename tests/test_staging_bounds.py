"""Actual HTTP sockets for staging overload, framing and recovery regressions."""
from http.client import HTTPConnection
import json
import socket
import threading
from http.server import ThreadingHTTPServer
import unittest
from unittest.mock import patch

from src import review_web

class BoundsTests(unittest.TestCase):
    def setUp(self):
        server_type = getattr(review_web, "BoundedReviewServer", ThreadingHTTPServer)
        self.server = server_type(("127.0.0.1", 0), review_web.handler(None))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.server.server_port

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self, headers=(), body=b"", method="POST", path="/api/review"):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=2)
        try:
            conn.putrequest(method, path)
            if method == "POST":
                conn.putheader("Content-Type", "application/json")
            for k, v in headers:
                conn.putheader(k, v)
            conn.endheaders(body)
            response = conn.getresponse()
            return response.status, response.getheader("Retry-After"), json.loads(response.read())
        finally:
            conn.close()

    def test_ambiguous_framing_rejected_before_body(self):
        for headers, expected in [
            ([("Content-Length", "2"), ("Content-Length", "2")], 400),
            ([("Content-Length", "2, 2")], 400),
            ([("Content-Length", "+2")], 400),
            ([("Content-Length", "-2")], 400),
            ([("Content-Length", "2"), ("Transfer-Encoding", "")], 415),
            ([("Content-Length", "2"), ("Transfer-Encoding", "chunked")], 415),
            ([("Content-Length", "9000000")], 413),
            ([], 411),
        ]:
            with self.subTest(headers=headers):
                self.assertEqual(self.request(headers)[0], expected)
        self.assertEqual(self.request(method="GET", path="/api/health")[0], 200)

    def test_single_analysis_and_recovery(self):
        entered, release = threading.Event(), threading.Event()
        response = []
        def slow(*args):
            entered.set()
            if not release.wait(5):
                raise RuntimeError("fixture timed out")
            return {"done": True}
        with patch.object(review_web, "analyze", side_effect=slow) as call:
            worker = threading.Thread(target=lambda: response.append(self.request([("Content-Length", "2")], b"{}")))
            worker.start()
            try:
                self.assertTrue(entered.wait(2))
                self.assertEqual(self.request([("Content-Length", "2")], b"{}")[:2], (503, "1"))
                self.assertEqual(self.request([("Content-Length", "2")], b"{}", path="/api/team")[:2], (503, "1"))
                self.assertEqual(self.request(method="GET", path="/api/health")[0], 200)
                self.assertEqual(call.call_count, 1)
            finally:
                release.set()
                worker.join()
            self.assertEqual(response[0][0], 200)
            self.assertEqual(self.request([("Content-Length", "2")], b"{}")[0], 200)
            self.assertEqual(self.request([("Content-Length", "1")], b"{")[0], 400)
            self.assertEqual(self.request([("Content-Length", "2")], b"{}")[0], 200)

    def test_connection_overload_closed_and_slot_recovered(self):
        sockets = []
        limit = getattr(review_web, "MAX_CONNECTIONS", 8)
        releasing, allow_release, released, release_timed_out = (threading.Event() for _ in range(4))
        release = self.server._connections.release

        def delayed_release():
            # Socketserver shuts down the client socket before returning
            # the worker's admission permit. Force that ordering explicitly.
            releasing.set()
            if not allow_release.wait(5):
                release_timed_out.set()
            release()
            released.set()

        def assert_overload_closed():
            with socket.create_connection(("127.0.0.1", self.port), timeout=2) as excess:
                try:
                    excess.sendall(f"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\n\r\n".encode())
                    self.assertEqual(excess.recv(4096), b"")
                except (ConnectionResetError, BrokenPipeError):
                    pass

        with patch.object(self.server._connections, "release", side_effect=delayed_release):
            try:
                for _ in range(limit):
                    sock = socket.create_connection(("127.0.0.1", self.port), timeout=2)
                    sockets.append(sock)
                    sock.sendall(b"GET / HTTP/1.1\r\n")
                assert_overload_closed()
                sockets[0].sendall(f"Host: 127.0.0.1:{self.port}\r\n\r\n".encode())
                self.assertIn(b"200 OK", sockets[0].recv(4096))
                while sockets[0].recv(4096):
                    pass
                self.assertTrue(releasing.wait(2), "worker did not reach permit release")
                # EOF alone is not proof that a connection permit is free.
                self.assertFalse(released.is_set())
                assert_overload_closed()
                allow_release.set()
                self.assertTrue(released.wait(2), "worker did not return its permit")
                self.assertFalse(release_timed_out.is_set())
                self.assertEqual(self.request(method="GET", path="/api/health")[0], 200)
            finally:
                allow_release.set()
                for sock in sockets:
                    sock.close()

    def test_log_event_count_bounded_before_review(self):
        payload = {"format": "log", "side": "p1", "content": "|turn|1\n" * 10001}
        with patch.object(review_web, "review") as parse:
            with self.assertRaises(ValueError):
                review_web.analyze(payload, None)
            parse.assert_not_called()

    def test_other_work_dimensions(self):
        for log in (
            "a" * (review_web.MAX_LOG_LINE_CHARS + 1),
            "|turn|1\n" * (review_web.MAX_LOG_TURNS + 1),
            "|move|p1a: mon|Tackle\n" * (review_web.MAX_LOG_MOVES + 1),
            "".join(f"|move|p1a: mon|Move {i}\n" for i in range(review_web.MAX_LOG_REVEALS + 1)),
        ):
            with self.subTest(length=len(log)), self.assertRaises(ValueError):
                review_web.check_log_work(log)
