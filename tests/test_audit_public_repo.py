import unittest

from src.audit_public_repo import reasons


class PublicRepoAuditTests(unittest.TestCase):
    def test_private_artifacts_flagged(self):
        for name in (".env", ".env.local", "data/raw/replays.json",
                     ".aws/credentials", ".local/smogon-sprites/src/sprites/gen5/example.png", "tmp/snapshot.zip", "review-model-bo1.json",
                     "Gen9VGC2026-sample.html", "key.pem"):
            with self.subTest(name=name):
                self.assertIn("private file path", reasons(name, b""))

    def test_safe_example_and_source_allowed(self):
        for name in (".env.example", "data/raw/.gitkeep", "web/index.html", "infra/aws-lake.json"):
            self.assertEqual([], reasons(name, b"sample"))

    def test_credential_signatures(self):
        # Split fixture strings to avoid committing literal-looking credentials.
        for value, label in ((b"AK" + b"IA" + b"A" * 16, "AWS access key ID"),
                             (b"gh" + b"p_" + b"x" * 32, "GitHub access token"),
                             (b"-----BEGIN " + b"PRIVATE" + b" KEY-----", "private key")):
            with self.subTest(label=label):
                self.assertIn(label, reasons("src/example.py", value))
