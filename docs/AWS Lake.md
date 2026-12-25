# AWS lake foundation

## Status

CloudFormation stack `vgc-lake` reached **CREATE_COMPLETE** in Ohio on December 25, 2026, using a scoped non-root IAM identity after cost approval. The bucket public access block, private policy, SSE-S3 encryption, ownership, lifecycle, Glue database and Athena workgroup controls were verified through live APIs. The developer published the private 350-replay snapshot from a Mac using the named temporary CLI profile. Independent live AWS checks confirmed 33 objects, 2,881,467 bytes and all 10 Glue tables; all 18 Athena verification queries succeeded, scanning 64,726 bytes in total. The local publisher confirmed partition-count and exact report parity. No AWS credentials are used in CI. No AWS resources are created by `plan`.

## Design

One private regional S3 general-purpose bucket named with the account and Ohio region (no actual account ID in Git), standard storage, explicitly
encrypted with SSE-S3 and blocked from public access; TLS-only bucket policy.
CloudFormation manages the bucket, Glue database and Athena engine 3 workgroup.
The stack retains the bucket on deletion to prevent accidental loss.
The Athena workgroup enforces an encrypted result prefix and a 100 MiB
per-query scanned-data cutoff. Result files expire after seven days.
No RDS, EC2, managed Spark, Glue ETL jobs, crawlers, KMS keys, NAT gateways or
capacity reservations. Region default **us-east-2 (Ohio)**, to match existing
account usage, not a binding requirement; keep all services in this region.

A content-addressed snapshot holds the original raw JSON, source manifest,
Spark lake manifest, and all 10 Parquet datasets. Raw files may contain public
player names/chat; never publish the bucket or attach these files to GitHub.
Glue registers only Parquet (not raw logs). Explicitly register partition values
instead of running a crawler; cloud-safe hashed format directory names avoid
Spark percent-escaped location ambiguities, while registered values retain the
original format strings. Separate descriptive and train-only tables and labels
from preview features. Query results remain private.

A repeated publish uses conditional S3 PUTs, verifies existing object size and
SHA-256 on conflict, and checks catalog definitions/partition locations on
already-exists. It does not overwrite conflicting data. The snapshot identity
covers the exact set of file bytes and names (different Spark runs may yield a
new identity even with identical source rows). The plan checks source hashes,
parser acceptance, exact feature/label values and report parity against Python,
partition schemas, counts and limits (50 MiB; 500 objects). Stop collection and
do not modify files during publication. Publish does not automatically remove
old snapshots.

The initial run registered 10 tables: feature, label, and four report tables
in each of descriptive and train-only scopes. Athena verification issues 18
bounded queries: partition counts for all 10 and exact comparisons of all eight
report datasets, including arrays and nulls. Feature/label value parity is
checked locally; cloud verification checks their partition counts, not all
nested fields. The initial verification passed.

## Expected costs and safety gate

Budget: $10 gross/month, alerts at $5/$8/$10. Confirm current credit eligibility,
budget excluding credits, and account's remaining gross spend before deploying.
At ~2.9 MB and 33 objects, storage and request charges should be pennies or less
per month for the initial snapshot, excluding other services/account usage.
Athena SQL on-demand is commonly $5/TB with a 10 MB billed minimum; 18 tiny
queries should be very small (roughly $0.001 at the minimum, around $0.01 at
the 100 MiB cutoff, before requests or any cutoff overshoot). AWS Glue catalog
metadata and requests fit well within standard first-million free allowances
assuming the rest of the account has not consumed them. Rates vary by region
and account. This is an estimate, not a guaranteed maximum. Budget alerts
do not cap spending. See [S3 pricing](https://aws.amazon.com/s3/pricing/),
[Athena pricing](https://aws.amazon.com/athena/pricing/),
[Glue pricing](https://aws.amazon.com/glue/pricing/), and
[Athena limits](https://docs.aws.amazon.com/athena/latest/ug/workgroups-setting-control-limits-cloudwatch.html).

## Deploy from the developer's Mac (after approval and authentication)

Use the AWS CLI v2 and a named profile from an IAM or federated identity with
temporary credentials; prefer IAM Identity Center if configured. Never use the
root account, share access keys in chat or put credentials in the repo.
[AWS CLI IAM Identity Center instructions](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html).
For the dedicated IAM identity, configure console access privately and enable MFA. Use browser-based temporary development credentials via the current AWS CLI: `aws login --profile vgc` (select the non-root session). The project-scoped policy template is `infra/vgc-deployer-policy.json`; substitute the account ID only in memory or in ignored private configuration. The IAM identity has no account administration or access-key creation grants. The AWS managed `SignInLocalDevelopmentAccess` policy supports temporary CLI OAuth credentials. The separate AWS managed `AWSMCPSignInOAuthAccessPolicy` enables MCP OAuth authentication; it grants no downstream service permissions. Do not enable AWS Organizations just for this project; it may change the free account plan.

Use the AWS Data Analytics connection in ChatGPT if available and authorized,
or perform the following commands yourself. **If the stack is already CREATE_COMPLETE, skip the change-set creation and execution steps; proceed to publication using the existing stack.** Ensure deployment privileges are
limited to this project's resources. Before deploying, verify the budget
and check existing stack, database and workgroup names for conflicts. Do not
modify unrelated resources.

From the repo root (setup/replay-data branch), use the existing venv; obtain
the private raw files and extract the Parquet archive into the ignored
`data/processed/lake-md-350/` directory, preserving subdirectories.

```bash
python -m pip install -r requirements-aws.txt pyarrow==20.0.0
python -m src.aws_lake plan --lake data/processed/lake-md-350
# Configure a named AWS CLI profile using your non-root login first.
aws sts get-caller-identity --profile vgc --region us-east-2
# Validate template and create a change set without executing it.
aws cloudformation validate-template --template-body file://infra/aws-lake.json --profile vgc --region us-east-2
aws cloudformation create-change-set --template-body file://infra/aws-lake.json --stack-name vgc-lake --change-set-name vgc-lake-initial --change-set-type CREATE --profile vgc --region us-east-2
```

Inspect the change set in CloudFormation in Ohio. It should only create the
four resources in the template. Confirm cost gate and execute the intended
change set in the console; wait for CREATE_COMPLETE. Do not proceed if a
resource collision or permission error occurs. Do not create IAM access keys
as a workaround. The template does not create IAM principals or broad grants.

```bash
python -m src.aws_lake publish --lake data/processed/lake-md-350 --profile vgc --region us-east-2 --apply
python -m src.aws_lake verify --lake data/processed/lake-md-350 --profile vgc --region us-east-2 --apply
```

The publisher discovers the stack outputs via CloudFormation and checks caller
is non-root, S3 public access block and ownership, bucket policy status, and
Athena workgroup settings before writes or queries. It never creates resources
by itself or automatically retries failed queries. Keep a copy of the plan
output (snapshot table names) locally. A query can be run in the Athena console
in the vgc-lake workgroup, using vgc_lake database and the table names from plan:

```sql
SELECT species, preview_appearances, preview_usage_rate, preview_win_rate
FROM vgc_lake.<snapshot_descriptive_species_usage_table>
WHERE regulation = 'M-D'
ORDER BY preview_appearances DESC
LIMIT 10;
```

Replace the placeholder with the exact table from the plan.

## Permissions and cleanup

Use a narrowly scoped deployment role for CloudFormation provisioning, then
a separate restricted publisher/query role where feasible. Grant only needed
actions, scoped to account/region and stack/bucket/database/workgroup: CloudFormation
DescribeStacks; S3 GetBucketPublicAccessBlock, GetBucketPolicyStatus, GetObject,
PutObject, ListBucket and GetBucketLocation (only this lake bucket, snapshot and
result prefixes); Glue CreateTable, GetTable, BatchCreatePartition, GetPartition,
GetPartitions, GetDatabase, GetTables for vgc_lake and its catalog; Athena
GetWorkGroup, StartQueryExecution, GetQueryExecution, GetQueryResults,
StopQueryExecution for vgc-lake. The console may require additional read-only
list permissions; if Lake Formation manages the catalog, configure explicit
database/table access under its policy. Do not use broad AdministratorAccess
or open raw prefix access to read-only analytics users unless needed.
Review official service authorization docs for the exact IAM resource types.

After use, stop running verification; no persistent compute is provisioned.
Retain raw and processed private objects unless deliberately cleaning them up.
To remove the project, first retain required backups, review all snapshot tables
and drop only the project tables/database/workgroup via the stack lifecycle;
delete the retained bucket only with separate explicit confirmation after
verifying its contents. Existing unrelated AWS resources must not be changed.

## Verification

The plan on the current 350-replay checkpoint passed local exact parity with
Python. 33 objects, 2,881,467 bytes; 10 catalog tables, 686 feature and 686 label
rows plus 4,226 descriptive and 2,415 train-only report rows. SDK contract
tests use fake credentials and stubbed responses. Separately, the live verification
completed successfully from the developer’s Mac; AWS recorded 10 partition-count
queries and eight report queries, all SUCCEEDED, with 64,726 bytes scanned.
This is actual scanned data, not billed usage; Athena minimum billing applies.
No full nested feature/label-value cloud comparison or model validation is claimed.
