"""Publish a validated Spark snapshot to a private, explicitly provisioned AWS lake.

Plan is offline; publish and verify require a named AWS profile and explicit --apply.
No AWS credentials, raw values, or query result rows are logged.
"""
import argparse
import base64
from collections import Counter
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
import time
from urllib.parse import unquote

from src.analytics import REPORTS, assert_parity, reference

ROOT = Path(__file__).resolve().parents[1]
TABLES = {"features": ("regulation", "ladder", "split"), "labels": ("regulation", "ladder", "split")}
TABLES.update({f"{scope}/{name}": ("regulation", "format") for scope in ("descriptive", "train_only") for name in REPORTS})
MAX_UPLOAD_BYTES = 50 * 1024 * 1024
SCAN_LIMIT = 100 * 1024 * 1024
SERDE = "org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe"


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def hive_type(t):
    import pyarrow as pa
    for check, name in [(pa.types.is_string, "string"), (pa.types.is_boolean, "boolean"),
                        (pa.types.is_int32, "int"), (pa.types.is_int64, "bigint"), (pa.types.is_float64, "double")]:
        if check(t):
            return name
    if pa.types.is_list(t):
        return f"array<{hive_type(t.value_type)}>"
    if pa.types.is_struct(t):
        return "struct<" + ",".join(f"{f.name}:{hive_type(f.type)}" for f in t) + ">"
    raise ValueError(f"unsupported Parquet type {t}")


def partition_values(relative, keys):
    parts = relative.parts[:-1]
    if len(parts) != len(keys):
        raise ValueError("unexpected partition nesting")
    vals = []
    for part, key in zip(parts, keys):
        if not part.startswith(key + "="):
            raise ValueError("unexpected partition key")
        value = unquote(part.split("=", 1)[1])
        if not value or value == "__HIVE_DEFAULT_PARTITION__" or "/" in value:
            raise ValueError("invalid partition value")
        vals.append(value)
    return tuple(vals)


@dataclass
class Snapshot:
    root: Path
    raw: Path
    raw_manifest: Path
    snapshot: str
    objects: dict
    schemas: dict
    counts: dict
    object_hashes: dict

    @property
    def prefix(self):
        return f"snapshots/{self.snapshot}"

    def table_name(self, path):
        return f"vgc_{self.snapshot[:16]}_{path.replace('/', '_')}"

    def summary(self):
        return {"snapshot": self.snapshot, "objects": len(self.objects),
                "bytes": sum(p.stat().st_size for p in self.objects.values()),
                "tables": {self.table_name(k): sum(v.values()) for k, v in self.counts.items()}}


def inspect_snapshot(root, raw):
    """Validate source checksums, file schema consistency, and partition row counts."""
    import pyarrow.parquet as pq
    import pyarrow.dataset as ds
    from datetime import datetime
    from src.collect_replays import load_checkpoint
    from src.replay_parser import parse_dataset
    from src.lake_features import reference_tables, label_split, check_tables
    raw_manifest = raw.with_name(raw.stem + "_manifest.json")
    meta_path = root / "manifest.json"
    file_list = [raw, raw_manifest, meta_path, *root.rglob("*.parquet")]
    if len(file_list) > 500 or sum(p.stat().st_size for p in file_list) > MAX_UPLOAD_BYTES:
        raise ValueError("snapshot exceeds initial upload guardrail")
    meta = json.loads(meta_path.read_text())
    if meta.get("backend") != "pyspark" or digest(raw) != meta["input_sha256"] or digest(raw_manifest) != meta["source_manifest_sha256"]:
        raise ValueError("raw checkpoint does not match the verified Spark manifest")
    records, _ = load_checkpoint(raw, raw_manifest)
    if digest(raw) != meta["input_sha256"] or digest(raw_manifest) != meta["source_manifest_sha256"]:
        raise ValueError("raw checkpoint changed during planning")
    if len(records) != sum(meta["quality"].values()):
        raise ValueError("manifest quality totals do not match raw input")
    replays, quality = parse_dataset(records, raw.name, "Pokemon Showdown")
    if dict(quality) != meta["quality"] or not replays or any(r.regulation != "M-D" for r in replays):
        raise ValueError("parser quality differs from Spark manifest")
    cutoff = datetime.fromisoformat(meta["cutoff_utc"])
    features, labels = reference_tables(replays, cutoff)
    if check_tables(features, labels) != meta["split_sides"]:
        raise ValueError("expected split differs from manifest")
    def rows(table):
        return ds.dataset(root / table, format="parquet", partitioning="hive").to_table().to_pylist()
    def canonical(records):
        return sorted(json.dumps(r, sort_keys=True) for r in records)
    for table, expected in (("features", features), ("labels", labels)):
        if canonical(rows(table)) != canonical(expected):
            raise ValueError(f"local feature/label values mismatch: {table}")
    split = label_split(replays, cutoff)
    for scope, subset in (("descriptive", replays), ("train_only", [r for r in replays if split[r.battle_id] == "train"])):
        assert_parity(reference(subset), {r: rows(f"{scope}/{r}") for r in REPORTS})
    objects = {"raw/reg_md.json": raw, "raw/reg_md_manifest.json": raw_manifest, "lake/manifest.json": meta_path}
    schemas, counts = {}, {}
    for table, keys in TABLES.items():
        partition_rows = Counter()
        schema = None
        for p in sorted((root / table).rglob("*.parquet")):
            if p.is_symlink() or not p.resolve().is_relative_to(root.resolve()):
                raise ValueError("unsafe Parquet path")
            file = pq.ParquetFile(p)
            cols = [{"Name": f.name, "Type": hive_type(f.type)} for f in file.schema_arrow]
            if any(c["Name"] in keys for c in cols) or (schema is not None and schema != cols):
                raise ValueError("inconsistent partition schema")
            schema = cols
            values = partition_values(p.relative_to(root / table), keys)
            partition_rows[values] += file.metadata.num_rows
            # Never use Spark's percent escapes or spaces in S3 locations.
            # Glue stores the original partition values explicitly.
            safe_parts = [f"{k}={hashlib.sha256(v.encode()).hexdigest()[:24]}" if k == "format"
                          else f"{k}={v}" for k, v in zip(keys, values)]
            if any(not re.fullmatch(r"[A-Za-z0-9=_-]+", x) for x in safe_parts):
                raise ValueError("unexpected unsafe partition value")
            objects["/".join(["lake", table, *safe_parts, p.name])] = p
        expected = sum(meta["split_sides"].values()) if table in ("features", "labels") else meta["reports"][table.split("/")[0]][table.split("/")[1]]
        if not schema or sum(partition_rows.values()) != expected:
            raise ValueError(f"missing or incorrect row count in {table}")
        if table in ("features", "labels"):
            split_counts = Counter()
            for vals, count in partition_rows.items():
                split_counts[vals[2]] += count
            if dict(split_counts) != meta["split_sides"]:
                raise ValueError("split counts disagree with manifest")
        schemas[table], counts[table] = schema, partition_rows
    if counts["features"] != counts["labels"]:
        raise ValueError("feature and label partition counts differ")
    if sum(p.stat().st_size for p in objects.values()) > MAX_UPLOAD_BYTES or len(objects) > 500:
        raise ValueError("snapshot exceeds initial upload guardrail")
    hashes = {k: digest(v) for k, v in sorted(objects.items())}
    fingerprint = hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()
    return Snapshot(root, raw, raw_manifest, fingerprint, objects, schemas, counts, hashes)


def storage(columns, location):
    return {"Columns": columns, "Location": location,
            "InputFormat": "org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat",
            "OutputFormat": "org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat",
            "SerdeInfo": {"SerializationLibrary": SERDE},
            "Compressed": True}


def table_input(snapshot, table, bucket):
    return {"Name": snapshot.table_name(table), "TableType": "EXTERNAL_TABLE",
            "Parameters": {"classification": "parquet", "EXTERNAL": "TRUE", "vgc_snapshot": snapshot.snapshot},
            "StorageDescriptor": storage(snapshot.schemas[table], f"s3://{bucket}/{snapshot.prefix}/lake/{table}/"),
            "PartitionKeys": [{"Name": k, "Type": "string"} for k in TABLES[table]]}


def partition_inputs(snapshot, table, bucket):
    results = {}
    for path in snapshot.objects:
        start = f"lake/{table}/"
        if path.startswith(start):
            rel = snapshot.objects[path].relative_to(snapshot.root / table)
            vals = partition_values(rel, TABLES[table])
            location = f"s3://{bucket}/{snapshot.prefix}/{path.rsplit('/', 1)[0]}/"
            if vals in results and results[vals]["StorageDescriptor"]["Location"] != location:
                raise ValueError("multiple locations for one partition")
            results[vals] = {"Values": list(vals), "StorageDescriptor": storage(snapshot.schemas[table], location)}
    return results


def aws_context(profile, region, stack):
    import boto3
    session = boto3.Session(profile_name=profile, region_name=region)
    sts = session.client("sts")
    ident = sts.get_caller_identity()
    if ident["Arn"].endswith(":root"):
        raise ValueError("use a non-root IAM or federated role")
    cf = session.client("cloudformation")
    result = cf.describe_stacks(StackName=stack)["Stacks"][0]
    if result["StackStatus"] not in ("CREATE_COMPLETE", "UPDATE_COMPLETE"):
        raise ValueError("lake stack is not ready")
    outputs = {o["OutputKey"]: o["OutputValue"] for o in result["Outputs"]}
    bucket, db, wg = (outputs[k] for k in ("Bucket", "Database", "WorkGroup"))
    if db != "vgc_lake" or wg != "vgc-lake":
        raise ValueError("unexpected lake stack outputs")
    account = ident["Account"]
    s3, glue, athena = (session.client(s) for s in ("s3", "glue", "athena"))
    pub = s3.get_public_access_block(Bucket=bucket, ExpectedBucketOwner=account)["PublicAccessBlockConfiguration"]
    if not all(pub.get(k) for k in ("BlockPublicAcls", "BlockPublicPolicy", "IgnorePublicAcls", "RestrictPublicBuckets")):
        raise ValueError("S3 public access block is not fully enabled")
    if s3.get_bucket_policy_status(Bucket=bucket, ExpectedBucketOwner=account)["PolicyStatus"]["IsPublic"]:
        raise ValueError("S3 bucket policy is public")
    conf = athena.get_work_group(WorkGroup=wg)["WorkGroup"]["Configuration"]
    res = conf.get("ResultConfiguration", {})
    if (not conf.get("EnforceWorkGroupConfiguration") or not 0 < conf.get("BytesScannedCutoffPerQuery", 0) <= SCAN_LIMIT
            or res.get("OutputLocation") != f"s3://{bucket}/athena-results/"
            or res.get("ExpectedBucketOwner") != account
            or res.get("EncryptionConfiguration", {}).get("EncryptionOption") != "SSE_S3"):
        raise ValueError("Athena workgroup safety controls do not match")
    return s3, glue, athena, account, bucket, db, wg


def put_once(s3, bucket, account, key, path, expected_sha):
    from botocore.exceptions import ClientError
    data = path.read_bytes()
    checksum = hashlib.sha256(data).hexdigest()
    if checksum != expected_sha:
        raise ValueError("local snapshot changed after planning")
    encoded = base64.b64encode(bytes.fromhex(checksum)).decode()
    try:
        s3.put_object(Bucket=bucket, Key=key, Body=data, Metadata={"sha256": checksum},
                      ServerSideEncryption="AES256", ExpectedBucketOwner=account, IfNoneMatch="*", ChecksumSHA256=encoded)
    except ClientError as e:
        if e.response["Error"]["Code"] not in ("PreconditionFailed", "412"):
            raise
        existing = s3.head_object(Bucket=bucket, Key=key, ExpectedBucketOwner=account, ChecksumMode="ENABLED")
        if existing["ContentLength"] != len(data) or existing["Metadata"].get("sha256") != checksum or existing.get("ChecksumSHA256") != encoded:
            raise ValueError("immutable object conflicts with existing data") from None


def register(glue, account, db, snapshot, bucket):
    for table in TABLES:
        spec = table_input(snapshot, table, bucket)
        try:
            glue.create_table(CatalogId=account, DatabaseName=db, TableInput=spec)
        except glue.exceptions.AlreadyExistsException:
            current = glue.get_table(CatalogId=account, DatabaseName=db, Name=spec["Name"])["Table"]
            if (current.get("Parameters", {}).get("vgc_snapshot") != snapshot.snapshot
                    or current["StorageDescriptor"]["Location"] != spec["StorageDescriptor"]["Location"]
                    or current["StorageDescriptor"]["Columns"] != spec["StorageDescriptor"]["Columns"]
                    or current["PartitionKeys"] != spec["PartitionKeys"]):
                raise ValueError("existing catalog table differs from snapshot")
        desired = partition_inputs(snapshot, table, bucket)
        entries = list(desired.values())
        for i in range(0, len(entries), 100):
            response = glue.batch_create_partition(CatalogId=account, DatabaseName=db, TableName=spec["Name"], PartitionInputList=entries[i:i+100])
            for error in response.get("Errors", []):
                if error["ErrorDetail"]["ErrorCode"] != "AlreadyExistsException":
                    raise ValueError("Glue failed to create partition")
                vals = tuple(error["PartitionValues"])
                current = glue.get_partition(CatalogId=account, DatabaseName=db, TableName=spec["Name"], PartitionValues=list(vals))["Partition"]["StorageDescriptor"]
                if current["Location"] != desired[vals]["StorageDescriptor"]["Location"] or current["Columns"] != snapshot.schemas[table]:
                    raise ValueError("existing partition differs from snapshot")


def query(athena, db, wg, sql):
    qid = athena.start_query_execution(QueryString=sql, QueryExecutionContext={"Database": db}, WorkGroup=wg)["QueryExecutionId"]
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        execution = athena.get_query_execution(QueryExecutionId=qid)["QueryExecution"]
        state = execution["Status"]["State"]
        if state == "SUCCEEDED":
            rows = []
            for page in athena.get_paginator("get_query_results").paginate(QueryExecutionId=qid):
                rows.extend([[v.get("VarCharValue") for v in r["Data"]] for r in page["ResultSet"]["Rows"]])
            return rows[1:], execution.get("Statistics", {}).get("DataScannedInBytes", 0)
        if state in ("FAILED", "CANCELLED"):
            raise ValueError(f"Athena query {state.lower()}; inspect the workgroup")
        time.sleep(1)
    athena.stop_query_execution(QueryExecutionId=qid)
    raise TimeoutError("Athena query exceeded two minutes and was canceled")


def verify(athena, db, wg, snapshot):
    import pyarrow.dataset as ds
    totals = {}
    scanned = 0
    for table, keys in TABLES.items():
        columns = ", ".join(f'"{k}"' for k in keys)
        name = snapshot.table_name(table)
        rows, size = query(athena, db, wg, f'SELECT {columns}, count(*) FROM "{name}" GROUP BY {columns}')
        counts = {tuple(r[:-1]): int(r[-1]) for r in rows}
        if counts != snapshot.counts[table]:
            raise ValueError(f"Athena partition count mismatch for {table}")
        totals[table] = sum(counts.values())
        scanned += size
        if table in ("features", "labels"):
            continue
        # Fetch exact report values, JSON-encoding lists for unambiguous comparisons.
        cols = snapshot.schemas[table] + [{"Name": k, "Type": "string"} for k in keys]
        projection = ", ".join(f'json_format(CAST("{c["Name"]}" AS JSON))' if c["Type"].startswith("array<") else f'"{c["Name"]}"' for c in cols)
        rows, size = query(athena, db, wg, f'SELECT {projection} FROM "{name}"')
        def decode(value, kind):
            if value is None:
                return None
            if kind.startswith("array<"):
                return json.loads(value)
            if kind in ("int", "bigint"):
                return int(value)
            if kind == "double":
                return float(value)
            if kind == "boolean":
                if value.lower() not in ("true", "false"):
                    raise ValueError("invalid Athena boolean")
                return value.lower() == "true"
            return value
        actual = [{c["Name"]: decode(v, c["Type"]) for c, v in zip(cols, row, strict=True)} for row in rows]
        expected = ds.dataset(snapshot.root / table, format="parquet", partitioning="hive").to_table().to_pylist()
        report = table.split("/")[1]
        # assert_parity expects all report keys; other results are intentionally empty here.
        assert_parity({r: expected if r == report else [] for r in REPORTS},
                      {r: actual if r == report else [] for r in REPORTS})
        scanned += size
    return {"verified_tables": totals, "bytes_scanned": scanned, "query_count": 18}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("plan", "publish", "verify"))
    parser.add_argument("--lake", type=Path, required=True)
    parser.add_argument("--raw", type=Path, default=ROOT / "data/raw/reg_md.json")
    parser.add_argument("--profile")
    parser.add_argument("--region", default="us-east-2")
    parser.add_argument("--stack", default="vgc-lake")
    parser.add_argument("--apply", action="store_true", help="explicitly authorize AWS writes or paid SQL queries")
    args = parser.parse_args()
    snap = inspect_snapshot(args.lake, args.raw)
    print(json.dumps(snap.summary(), indent=2))
    if args.action == "plan":
        return
    if not (args.apply and args.profile):
        parser.error("publish/verify require --apply and a named AWS profile")
    s3, glue, athena, account, bucket, db, wg = aws_context(args.profile, args.region, args.stack)
    if args.action == "publish":
        for rel, path in snap.objects.items():
            put_once(s3, bucket, account, f"{snap.prefix}/{rel}", path, snap.object_hashes[rel])
        register(glue, account, db, snap, bucket)
        print("Published immutable snapshot and registered external tables")
    else:
        print(json.dumps(verify(athena, db, wg, snap), indent=2))


if __name__ == "__main__":
    main()
