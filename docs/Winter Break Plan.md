---
title: Winter break implementation plan
status: in-progress
target: 2027-01-18
updated: 2026-12-25
---

# Winter break implementation plan

Target: a working, documented post-battle VGC replay review MVP by **January 18, 2027**. Prioritize the data engineering system over optional UI/model polish. This is a delivery target, not a guarantee; source availability, cloud setup and model quality are gates. Keep code and data decisions reproducible.

| Dates (Pacific) | Focus | Acceptance criteria |
| --- | --- | --- |
| Dec 25–28 | Replay review foundation | Reconstruct public turn states, validate against saved logs, identify observational review points, and benchmark a leakage-safe public-board model. |
| Dec 29–Jan 4 | Turn-level engineering and UI | Separate pre-turn features from outcome labels, build versioned Parquet and local Airflow integration, and build a local replay upload and review interface. |
| Jan 5–10 | Expanded data and evaluation | Collect bounded BO3 batches toward 1,000, evaluate calibration and sampling bias, and hold back a later independent test window. |
| Jan 11–15 | Analyzer MVP | Interactive turn timeline, evidence-backed review opportunities, probability chart, clear limitations; prototype mechanics and legal alternative comparison only if verified. |
| Jan 16–18 | Verification and presentation | End-to-end tests, documentation, cost/cleanup review, and a usable local demo. |

**December 24 checkpoint:** Local Spark transformations and Parquet round-trip validation implemented ahead of the original Spark week. M-D collection expanded to 350 raw (318 accepted BO3). The full checkpoint passed normal Psycopg reconciliation on temporary PostgreSQL. On December 25, the first S3/Glue/Athena snapshot was deployed and live checks passed. Local Airflow implementation and a full local DAG test succeeded ahead of the original automation week; The first historical selection benchmark and four additional collection batches also completed on December 25; the private dataset reached 415 accepted BO3 games. Continue expanding and reserve a later independent evaluation window.

## Priority if schedule becomes tight

1. Reproducible ingestion, cloud data lake, transformations, SQL analytics, data-quality checks and automation.
2. Transparent post-battle evidence and win-probability baselines with credible evaluation.
3. Functional interface.
4. Validated alternative-move simulation, advanced ML, and persistent cloud hosting only if justified and affordable.

Do not add a technology solely to list it on a resume. Spark is unnecessary for a tiny sample; benchmark it against the existing Python pipeline, explain when distributed computation would become advantageous, and use local Spark first. Use local Airflow rather than a paid managed scheduler during development. Do not run always-on resources by default.

## AWS cost gate (before provisioning)

Developer-approved project guardrail: **USD 10 per month before promotional credits**; actual-spend email notifications at USD 5, 8 and 10. Developer confirmed budget creation on December 22; the initial private lake was deployed on December 25 following explicit cost review. Recheck current costs and credit applicability before deploying.

Use [AWS Cost Management → Budgets](https://console.aws.amazon.com/cost-management/), create a recurring monthly fixed cost budget for the account, and exclude credits from the tracked cost if available in the interface (API equivalent: `CostTypes.IncludeCredit=false`). Choose actual thresholds, not forecast-only thresholds, and use a private verified email address; never commit addresses, account IDs or credentials. See [AWS budget creation](https://docs.aws.amazon.com/cost-management/latest/userguide/create-cost-budget.html), [cost types](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_budgets_CostTypes.html) and [budget pricing](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/).

Notification-only budgets are free; alerts are not a hard cap and costs can arrive with delay. Before using each service, estimate its charges, verify credit applicability and expiry privately, use least-privilege authentication, set bounded job/query sizes, and delete unused resources. Do not provision paid services without discussing the estimate.

Related: [[project-plan]], [[M-D Collection]], [[engineering-decisions]].
