---
title: Winter break implementation plan
status: in-progress
target: 2027-01-18
updated: 2026-12-25
---

# Winter break implementation plan

Target: a working, documented VGC preparation MVP by **January 18, 2027**. Prioritize the data engineering system over optional UI/model polish. This is a delivery target, not a guarantee; source availability, cloud setup and model quality are gates. Keep code and data decisions reproducible.

| Dates (Pacific) | Focus | Acceptance criteria |
| --- | --- | --- |
| Dec 22–28 | M-D sampling and S3 foundation | Expand toward 1,000 BO3 replays in bounded batches across dates; audit group coverage, retain the BO1 slice, and verify idempotent ingestion. Set budget alerts before provisioning. Use private raw/cleaned S3 prefixes and minimal access. |
| Dec 29–Jan 4 | Transformations and analytical storage | Implement PySpark transformations on structured replay records, compare results against Python baseline, write partitioned Parquet, and query documented tables via Glue Data Catalog and Athena. |
| Jan 5–10 | Automation and modeling | Orchestrate reproducible, retry-safe local Airflow tasks; build preview-only features, series-aware evaluation and simple baselines before introducing complex models. |
| Jan 11–15 | Recommendation MVP | Regulation-aware six-member candidate teams, lead and reserve ranking for practice, working API/UI, explicit missing-information handling and evaluation against baselines. |
| Jan 16–18 | Verification and presentation | Validate end-to-end pipeline, document architecture and setup, run tests, review cloud cost/cleanup, and deliver a usable local or low-cost hosted demo. |

**December 24 checkpoint:** Local Spark transformations and Parquet round-trip validation implemented ahead of the original Spark week. M-D collection expanded to 350 raw (318 accepted BO3). The full checkpoint passed normal Psycopg reconciliation on temporary PostgreSQL. On December 25, the first S3/Glue/Athena snapshot was deployed and live checks passed. Local Airflow implementation and a full local DAG test succeeded ahead of the original automation week; The first historical selection benchmark and four additional collection batches also completed on December 25; the private dataset reached 415 accepted BO3 games. Continue expanding and reserve a later independent evaluation window.

## Priority if schedule becomes tight

1. Reproducible ingestion, cloud data lake, transformations, SQL analytics, data-quality checks and automation.
2. Transparent recommendation baselines with credible evaluation.
3. Functional interface.
4. Advanced machine learning, extra visualizations, and persistent cloud hosting only if justified and affordable.

Do not add a technology solely to list it on a resume. Spark is unnecessary for a tiny sample; benchmark it against the existing Python pipeline, explain when distributed computation would become advantageous, and use local Spark first. Use local Airflow rather than a paid managed scheduler during development. Do not run always-on resources by default.

## AWS cost gate (before provisioning)

Developer-approved project guardrail: **USD 10 per month before promotional credits**; actual-spend email notifications at USD 5, 8 and 10. Developer confirmed budget creation on December 22; the initial private lake was deployed on December 25 following explicit cost review. Recheck current costs and credit applicability before deploying.

Use [AWS Cost Management → Budgets](https://console.aws.amazon.com/cost-management/), create a recurring monthly fixed cost budget for the account, and exclude credits from the tracked cost if available in the interface (API equivalent: `CostTypes.IncludeCredit=false`). Choose actual thresholds, not forecast-only thresholds, and use a private verified email address; never commit addresses, account IDs or credentials. See [AWS budget creation](https://docs.aws.amazon.com/cost-management/latest/userguide/create-cost-budget.html), [cost types](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_budgets_CostTypes.html) and [budget pricing](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/).

Notification-only budgets are free; alerts are not a hard cap and costs can arrive with delay. Before using each service, estimate its charges, verify credit applicability and expiry privately, use least-privilege authentication, set bounded job/query sizes, and delete unused resources. Do not provision paid services without discussing the estimate.

Related: [[project-plan]], [[M-D Collection]], [[engineering-decisions]].
