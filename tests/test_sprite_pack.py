"""Local sprite-pack tests; all images are synthetic header fixtures."""
import http.client
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from src.review_web import handler
from src.sprite_pack import SpritePack


def png(marker=b"fixture", width=16, height=16):
    return (b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR"
            + width.to_bytes(4, "big") + height.to_bytes(4, "big") + marker)


def gif(marker=b"fixture", width=16, height=16):
    return b"GIF89a" + width.to_bytes(2, "little") + height.to_bytes(2, "little") + marker


class SpritePackTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.battle = self.root / "src/sprites/gen5"
        self.gen6 = self.root / "src/minisprites/pokemon/gen6"
        self.gen8 = self.root / "src/minisprites/pokemon/gen8"
        for directory in (self.battle, self.gen6, self.gen8):
            directory.mkdir(parents=True)

    def put(self, directory, name, data):
        path = directory / name
        path.write_bytes(data)
        return path

    def test_exact_forms_roles_and_precedence(self):
        self.put(self.battle, "scharizard.gif", gif())
        self.put(self.battle, "scharizard.png", png())
        self.put(self.battle, "scharizard-b.gif", gif())
        self.put(self.battle, "scharizard-omega_x.png", png(b"mega"))
        self.put(self.battle, "smr_mime.png", png())
        self.put(self.battle, "snidoran_f.png", png())
        self.put(self.gen6, "scharizard.png", png(b"gen6"))
        self.put(self.gen8, "scharizard.png", png(b"gen8"))
        self.put(self.gen8, "ssneasler.png", png())
        self.put(self.gen6, "ssneasler-vsmogon.png", png(b"vendor"))
        self.put(self.gen6, "sheatran-vsmogon.png", png(b"vendor"))
        self.put(self.gen8, "sheatran-vsmogon.png", png(b"vendor8"))
        pack = SpritePack(self.root)
        self.assertEqual(pack.manifest(), {
            "front": ["charizard", "charizardmegax", "mrmime", "nidoranf"],
            "back": ["charizard"], "icon": ["charizard", "heatran", "sneasler"]})
        self.assertEqual(pack.read("front", "charizard"), (png(), "image/png"))
        self.assertEqual(pack.read("back", "charizard"), (gif(), "image/gif"))
        self.assertEqual(pack.read("front", "charizardmegax"), (png(b"mega"), "image/png"))
        self.assertEqual(pack.read("icon", "charizard"), (png(b"gen6"), "image/png"))
        self.assertEqual(pack.read("icon", "sneasler"), (png(), "image/png"))
        self.assertEqual(pack.read("icon", "heatran"), (png(b"vendor"), "image/png"))
        self.assertIsNone(pack.read("back", "charizardmegax"))
        self.assertIsNone(pack.read("front", "charizardmegay"))
        self.assertIsNone(pack.read("front", "sneasler"))

    def test_validation_and_unsafe_names(self):
        invalid = {
            "sbad.png": b"not a png",
            "sbadextension.svg": png(),
            "sfoo-vsmogon.png": png(),
            "sfoo-unknown.png": png(),
            "snidoran-f.png": png(),
            "swide.png": png(width=2049),
            "szero.gif": gif(height=0),
            "soversize.png": png(b"x" * (2 * 1024 * 1024)),
            "sother.png": gif(),
        }
        for name, data in invalid.items():
            self.put(self.battle, name, data)
        self.put(self.battle, "svalid.png", b"invalid PNG")
        self.put(self.battle, "svalid.gif", gif())
        self.put(self.gen6, "svalid-b.png", png())
        pack = SpritePack(self.root)
        self.assertEqual(pack.manifest(), {"front": ["valid"], "back": [], "icon": []})
        self.assertEqual(pack.read("front", "valid"), (gif(), "image/gif"))
        for role, key in [("unknown", "valid"), ("front", "../valid"),
                          ("front", "VALID"), ("front", "%76alid"),
                          ("front", "v" * 101), ("front", None)]:
            self.assertIsNone(pack.read(role, key))

    def test_missing_and_scan_bound(self):
        self.assertEqual(SpritePack().manifest(), {"front": [], "back": [], "icon": []})
        self.assertEqual(SpritePack(self.root / "missing").manifest(), SpritePack().manifest())
        self.put(self.battle, "sfoo.png", png())
        self.put(self.battle, "sbar.png", png())
        with patch("src.sprite_pack.MAX_DIRECTORY_ENTRIES", 1):
            self.assertEqual(SpritePack(self.root).manifest()["front"], [])

    def test_symlink_and_changed_files_are_not_served(self):
        outside = self.put(self.root, "outside.png", png(b"outside"))
        (self.battle / "slink.png").symlink_to(outside)
        active = self.put(self.battle, "sactive.png", png())
        changed = self.put(self.battle, "schanged.png", png())
        pack = SpritePack(self.root)
        self.assertEqual(pack.manifest()["front"], ["active", "changed"])
        self.assertIsNone(pack.read("front", "link"))
        changed.write_bytes(png(b"changed"))
        self.assertIsNone(pack.read("front", "changed"))
        active.unlink()
        active.symlink_to(outside)
        self.assertIsNone(pack.read("front", "active"))
        self.battle.rename(self.root / "relocated")
        self.battle.symlink_to(self.root / "relocated", target_is_directory=True)
        self.assertIsNone(pack.read("front", "active"))
        self.assertEqual(SpritePack(self.root).manifest()["front"], [])
        link_root = self.root / "alias"
        link_root.symlink_to(self.root, target_is_directory=True)
        self.assertEqual(SpritePack(link_root).manifest(), SpritePack().manifest())

    def test_local_http_manifest_images_and_not_found(self):
        self.put(self.battle, "scharizard-omega_x.png", png())
        self.put(self.battle, "scharizard-b.gif", gif())
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(None, sprite_pack=self.root))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            def get(path, headers=None, method="GET"):
                conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
                try:
                    conn.request(method, path, headers=headers or {})
                    reply = conn.getresponse()
                    return reply.status, dict(reply.getheaders()), reply.read()
                finally:
                    conn.close()
            status, headers, body = get("/api/sprites")
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body), {"front": ["charizardmegax"], "back": ["charizard"], "icon": []})
            self.assertEqual(headers["Cache-Control"], "no-store")
            for path, mime, expected in [
                ("/sprite-pack/front/charizardmegax", "image/png", png()),
                ("/sprite-pack/back/charizard", "image/gif", gif()),
            ]:
                status, headers, body = get(path)
                self.assertEqual((status, body), (200, expected))
                self.assertEqual(headers["Content-Type"], mime)
                self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
                self.assertIn("img-src 'self' blob:", headers["Content-Security-Policy"])
            for path in ("/sprite-pack/front/charizard", "/sprite-pack/front/%63harizardmegax",
                         "/sprite-pack/front/../charizardmegax", "/sprite-pack/front/charizardmegax?x=1",
                         "/sprite-pack/unknown/charizardmegax", "/api/sprites?x=1"):
                self.assertEqual(get(path)[0], 404)
            for path in ("/api/sprites", "/sprite-pack/front/charizardmegax"):
                self.assertEqual(get(path, {"Host": "example.invalid"})[0], 403)
                self.assertEqual(get(path, {"Origin": "https://example.invalid"})[0], 403)
                self.assertEqual(get(path, method="POST")[0], 404)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(3)


if __name__ == "__main__":
    unittest.main()
