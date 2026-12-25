"""Offline AWS contracts and SDK stubs; no real credentials or cloud calls."""
import base64
from collections import defaultdict
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import quote

from src.aws_lake import (TABLES, SCAN_LIMIT, digest, inspect_snapshot, partition_inputs,
                          partition_values, put_once, register, table_input, verify)
from src.analytics import REPORTS, reference
from src.lake_features import reference_tables, label_split, check_tables
from src.replay_parser import parse_dataset
from test_replay_parser import fixture

OPTIONAL = all(importlib.util.find_spec(m) for m in ("boto3", "pyarrow"))


class BasicCloudTests(unittest.TestCase):
    def test_safe_template(self):
        r = json.loads(Path("infra/aws-lake.json").read_text())["Resources"]
        bucket = r["LakeBucket"]["Properties"]
        self.assertTrue(all(bucket["PublicAccessBlockConfiguration"].values()))
        self.assertEqual(bucket["BucketName"], {"Fn::Sub": "vgc-lake-${AWS::AccountId}-${AWS::Region}"})
        self.assertEqual(bucket["OwnershipControls"]["Rules"][0]["ObjectOwnership"], "BucketOwnerEnforced")
        self.assertEqual(bucket["BucketEncryption"]["ServerSideEncryptionConfiguration"][0]["ServerSideEncryptionByDefault"]["SSEAlgorithm"], "AES256")
        self.assertEqual(r["LakeBucket"]["DeletionPolicy"], "Retain")
        wg = r["AthenaWorkGroup"]["Properties"]["WorkGroupConfiguration"]
        self.assertTrue(wg["EnforceWorkGroupConfiguration"])
        self.assertEqual(wg["BytesScannedCutoffPerQuery"], SCAN_LIMIT)
        self.assertEqual(wg["ResultConfiguration"]["EncryptionConfiguration"]["EncryptionOption"], "SSE_S3")
        self.assertEqual({v["Type"] for v in r.values()}, {"AWS::S3::Bucket", "AWS::S3::BucketPolicy", "AWS::Glue::Database", "AWS::Athena::WorkGroup"})

    def test_deployer_policy_scope(self):
        policy = json.loads(Path("infra/vgc-deployer-policy.json").read_text())
        actions = {a for s in policy["Statement"] for a in s["Action"]}
        self.assertNotIn("*", actions)
        self.assertNotIn("iam:CreateUser", actions)
        self.assertNotIn("iam:AttachUserPolicy", actions)
        self.assertNotIn("iam:PassRole", actions)
        self.assertNotIn("s3:DeleteObject", actions)
        self.assertNotIn("s3:DeleteBucket", actions)
        self.assertIn("ACCOUNT_ID", json.dumps(policy))

    def test_partition_decoding(self):
        self.assertEqual(partition_values(Path("regulation=M-D/format=%5BGen%209%5D/part.parquet"), ("regulation", "format")), ("M-D", "[Gen 9]"))
        with self.assertRaises(ValueError):
            partition_values(Path("wrong=M-D/part.parquet"), ("regulation",))


@unittest.skipUnless(OPTIONAL, "requires optional boto3 and pyarrow")
class CloudContractTests(unittest.TestCase):
    def setUp(self):
        import pyarrow as pa
        import pyarrow.parquet as pq
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "lake"
        self.root.mkdir()
        self.raw = Path(self.tmp.name) / "reg_md.json"
        meta = self.raw.with_name("reg_md_manifest.json")
        cutoff = datetime(2026, 12, 19, tzinfo=timezone.utc)
        raw = {}
        for i, day in enumerate((18, 19)):
            log = fixture().replace("Reg M-B", "Reg M-D (Bo3)").replace("game-bestof3-example", f"game-bestof3-example-{i}")
            raw[str(i)] = [int(datetime(2026, 12, day, tzinfo=timezone.utc).timestamp()), log]
        self.raw.write_text(json.dumps(raw))
        meta.write_text(json.dumps({k: {"sha256": hashlib.sha256(v[1].encode()).hexdigest()} for k, v in raw.items()}))
        replays, quality = parse_dataset(raw, self.raw.name, "Pokemon Showdown")
        features, labels = reference_tables(replays, cutoff)
        splits = check_tables(features, labels)
        reports = {"descriptive": reference(replays), "train_only": reference([r for r in replays if label_split(replays, cutoff)[r.battle_id] == "train"])}
        allrows = {"features": features, "labels": labels}
        allrows.update({f"{scope}/{name}": rows for scope, reports_ in reports.items() for name, rows in reports_.items()})
        for table, rows in allrows.items():
            groups = defaultdict(list)
            keys = TABLES[table]
            for row in rows:
                groups[tuple(row[k] for k in keys)].append({k: v for k, v in row.items() if k not in keys})
            for vals, values in groups.items():
                out = self.root / table / Path(*[f"{k}={quote(v, safe='')}" for k, v in zip(keys, vals)])
                out.mkdir(parents=True)
                pq.write_table(pa.Table.from_pylist(values), out / "part.parquet")
        (self.root / "manifest.json").write_text(json.dumps({"backend": "pyspark", "input_sha256": digest(self.raw), "source_manifest_sha256": digest(meta),
            "cutoff_utc": cutoff.isoformat(), "quality": dict(quality), "split_sides": splits,
            "reports": {s: {r: len(v) for r, v in rr.items()} for s, rr in reports.items()}}))
        self.snapshot = inspect_snapshot(self.root, self.raw)

    def test_plan_stable_and_safe_locations(self):
        s = self.snapshot
        self.assertEqual(len(s.counts), 10)
        self.assertEqual(s.snapshot, inspect_snapshot(self.root, self.raw).snapshot)
        for t in TABLES:
            self.assertEqual(set(partition_inputs(s, t, "test-bucket")), set(s.counts[t]))
            for vals, p in partition_inputs(s, t, "test-bucket").items():
                self.assertEqual(p["Values"], list(vals))
                loc = p["StorageDescriptor"]["Location"]
                self.assertNotIn("%", loc)
                self.assertNotIn(" ", loc)
        self.raw.write_text("{}")
        with self.assertRaisesRegex(ValueError, "does not match"):
            inspect_snapshot(self.root, self.raw)

    def test_put_once_and_conflict(self):
        import boto3
        from botocore.stub import Stubber, ANY
        s3 = boto3.client("s3", region_name="us-east-2", aws_access_key_id="fake", aws_secret_access_key="fake")
        p = self.raw
        sha = digest(p)
        encoded = base64.b64encode(bytes.fromhex(sha)).decode()
        params = {"Bucket": "test-bucket", "Key": "test", "Body": ANY, "Metadata": {"sha256": sha},
                  "ServerSideEncryption": "AES256", "ExpectedBucketOwner": "123456789012", "IfNoneMatch": "*", "ChecksumSHA256": encoded}
        head = {"Bucket": "test-bucket", "Key": "test", "ExpectedBucketOwner": "123456789012", "ChecksumMode": "ENABLED"}
        with Stubber(s3) as stub:
            stub.add_response("put_object", {}, params)
            put_once(s3, "test-bucket", "123456789012", "test", p, sha)
            stub.add_client_error("put_object", "PreconditionFailed", expected_params=params)
            stub.add_response("head_object", {"ContentLength": p.stat().st_size, "Metadata": {"sha256": sha}, "ChecksumSHA256": encoded}, head)
            put_once(s3, "test-bucket", "123456789012", "test", p, sha)
            stub.add_client_error("put_object", "PreconditionFailed", expected_params=params)
            stub.add_response("head_object", {"ContentLength": 0, "Metadata": {}}, head)
            with self.assertRaisesRegex(ValueError, "conflicts"):
                put_once(s3, "test-bucket", "123456789012", "test", p, sha)
            stub.assert_no_pending_responses()
        with self.assertRaisesRegex(ValueError, "changed"):
            put_once(s3, "test-bucket", "123456789012", "test", p, "0"*64)

    def test_glue_registration_sdk_contract(self):
        import boto3
        from botocore.stub import Stubber
        glue = boto3.client("glue", region_name="us-east-2", aws_access_key_id="fake", aws_secret_access_key="fake")
        s = self.snapshot
        with Stubber(glue) as stub:
            for t in TABLES:
                spec = table_input(s, t, "test-bucket")
                stub.add_response("create_table", {}, {"CatalogId": "123456789012", "DatabaseName": "vgc_lake", "TableInput": spec})
                stub.add_response("batch_create_partition", {}, {"CatalogId": "123456789012", "DatabaseName": "vgc_lake", "TableName": spec["Name"], "PartitionInputList": list(partition_inputs(s, t, "test-bucket").values())})
            register(glue, "123456789012", "vgc_lake", s, "test-bucket")
            stub.assert_no_pending_responses()

    def test_verify_all_rows_and_mismatch(self):
        import pyarrow.dataset as ds
        s = self.snapshot
        def fake_query(_athena, _db, _wg, sql):
            for table, keys in TABLES.items():
                if f'FROM "{s.table_name(table)}"' not in sql:
                    continue
                if "GROUP BY" in sql:
                    return [[*vals, str(n)] for vals, n in s.counts[table].items()], 1
                cols = s.schemas[table] + [{"Name": k, "Type": "string"} for k in keys]
                rows = ds.dataset(s.root / table, format="parquet", partitioning="hive").to_table().to_pylist()
                return [[None if (v := r[c["Name"]]) is None else json.dumps(v) if isinstance(v, list) else str(v) for c in cols] for r in rows], 1
            raise AssertionError(sql)
        with patch("src.aws_lake.query", side_effect=fake_query) as q:
            result = verify(None, "vgc_lake", "vgc-lake", s)
            self.assertEqual(q.call_count, 18)
            self.assertEqual(result["query_count"], 18)
            self.assertEqual(len(result["verified_tables"]), 10)
        with patch("src.aws_lake.query", return_value=([], 0)):
            with self.assertRaisesRegex(ValueError, "count mismatch"):
                verify(None, "vgc_lake", "vgc-lake", s)
