---
name: pstack-vgc-audit
description: Maintain an evidence-based decision trail for bounded VGC development and verify the handoff.
disable-model-invocation: true
---

# VGC decision trail

Adapted from Pstack's show-me-your-work skill (MIT; upstream commit dc8edf6e5e0dcff3bfd5ab6e4390916df0ad0c44). Use the included TSV template when a change has several decisions or runs unattended. One row per meaningful decision; timestamp, phase, decision, why, evidence (commit, test, PR or file), result. Keep working logs untracked by default. Do not log or publish private data, secrets or unrelated transcripts.

For each change, demonstrate a reproduction or baseline, make the smallest focused change, run the matching regression, record actual results, and list tests or browser checks that remain unverified. If evidence changes, append a correction instead of silently rewriting history. Review the trail against the current task evidence; do not search unrelated chat sessions. The coordinator independently reviews the diff and test output within the existing allowance. No multi-model panel, paid API, on-demand credits, automatic merge, or additional cloud resource is required by this skill. If an independent review is unavailable, say so.

Use the project guidance in AGENTS.md and preserve the frozen prospective model-evaluation boundary. Distinguish coverage, accuracy, runtime and observed outcomes.
