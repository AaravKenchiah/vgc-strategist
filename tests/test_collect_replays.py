import json
from pathlib import Path
import tempfile
import unittest

from src.collect_replays import CollectionError, FORMATS, TITLES, collect, load_checkpoint


class FakeClient:
    def __init__(self, rows, details):
        self.rows = rows
        self.details = details
        self.requested = []
        self.cursors = []

    def search(self, fmt, before=None):
        self.cursors.append((fmt, before))
        return self.rows.get((fmt, before), [])

    def replay(self, replay_id):
        self.requested.append(replay_id)
        return self.details.get(replay_id)


def record(number, label="bo1", private=0):
    return {"id": FORMATS[label] + "-" + str(number), "uploadtime": number,
            "format": TITLES[label], "private": private, "password": None}


def detail(row, label="bo1"):
    return {**row, "formatid": FORMATS[label], "log": "|start\n|turn|1",
            "rating": 1500, "players": ["not persisted"]}


class CollectorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.raw = Path(self.tmp.name) / "raw.json"
        self.manifest = Path(self.tmp.name) / "manifest.json"

    def run_collect(self, client, limit=25, pages=2):
        return collect(client, ("bo1",), limit, pages, self.raw, self.manifest)

    def test_public_only_metadata_and_resume(self):
        one, two, hidden = record(1), record(2), record(3, private=1)
        client = FakeClient({(FORMATS["bo1"], None): [one, hidden, two]},
                            {one["id"]: detail(one), two["id"]: detail(two)})
        self.assertEqual(self.run_collect(client, 1)["total"], 1)
        result = self.run_collect(client, 1)
        self.assertEqual(result["total"], 2)
        self.assertEqual(client.requested, [one["id"], two["id"]])
        raw, manifest = load_checkpoint(self.raw, self.manifest)
        self.assertEqual(raw[one["id"]], [1, "|start\n|turn|1"])
        self.assertNotIn("players", manifest[one["id"]])
        self.assertEqual(manifest[one["id"]]["rating"], 1500)

    def test_detail_validation(self):
        one, two = record(1), record(2)
        wrong = detail(one)
        wrong["formatid"] = FORMATS["bo3"]
        result = self.run_collect(FakeClient({(FORMATS["bo1"], None): [one, two]},
                                              {one["id"]: wrong, two["id"]: detail(two)}))
        self.assertEqual(result["new"]["excluded_replay_detail"], 1)
        self.assertEqual(result["total"], 1)

    def test_next_page_cursor_and_no_duplicate(self):
        rows = [record(n) for n in range(100, 49, -1)]
        extra = record(49)
        client = FakeClient({(FORMATS["bo1"], None): rows,
                             (FORMATS["bo1"], 51): [rows[-1], extra]},
                            {r["id"]: detail(r) for r in rows + [extra]})
        result = self.run_collect(client, 52)
        self.assertEqual(result["total"], 52)
        self.assertEqual(client.cursors[-1], (FORMATS["bo1"], 51))

    def test_checkpoint_conflict_detected(self):
        self.raw.write_text(json.dumps({"wrong": [1, "log"]}))
        with self.assertRaisesRegex(CollectionError, "disagree"):
            load_checkpoint(self.raw, self.manifest)

    def test_checkpoint_orphan_manifest_recovered(self):
        self.raw.write_text("{}")
        self.manifest.write_text(json.dumps({"orphan": {"rating": 123}}))
        self.assertEqual(load_checkpoint(self.raw, self.manifest), ({}, {}))

if __name__ == "__main__":
    unittest.main()
