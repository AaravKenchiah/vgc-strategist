# Prospective collection runbook

The independent matchup evaluation is already frozen. Do not alter the seal, train on the prospective logs, inspect individual battles/winners, tune models using this sample, or run the normal training/pipeline commands on these files.

This separate local collector, `src/prospective_collect.py`, records public M-D replay checkpoints without parsing outcomes, computing metrics or contacting AWS. It reuses the project's existing public search client, validates the read-only seal and writes under the ignored directory `data/processed/prospective-md-v1/`. No collection is performed before December 27 UTC, and no future live requests were made during development.

## Fixed schedule

- **Evaluation dates:** December 27, 2026 through January 10, 2027 UTC, inclusive.
- **Adjacent context:** December 26, 2026 and January 11, 2027 UTC. Both formats are collected identically. The assessment excludes those dates, using discovered BO3 siblings only for boundary checks.
- **Sampling:** Each closed UTC day, for each of BO1 and BO3, select up to 20 eligible public search results in newest-first search order, at most two pages. Start pagination at the following UTC midnight. Reject records outside the requested day's interval. Sort equal-second entries within a page by ID; the timestamp cursor can miss other tied records across page boundaries.
- **Bounds:** 17 collection days × 2 formats × 20 = at most 680 replay detail requests, and at most 68 search pages, excluding retries; delay at least one second between requests. The actual number of new unseen accepted games is unknown. This is a fixed-time newest-first convenience sample, not uniform random sampling and not representative of all players.
- **No replacing missing records:** The search plan is checkpointed and closed before detail retrieval. A private/deleted/inconsistent/missing detail is counted unavailable; it is not replaced. Network errors stop the current run for a later resume, rather than retrying throttling or selecting more games.

One run collects the oldest unfinished closed day, both formats. Starting December 27 UTC it may collect December 26 context; December 27 itself first becomes eligible December 28 UTC. Catch up missed days in chronological order with repeated runs, rather than selecting based on perceived game quality. The last context day first closes January 12 UTC. Search listings can change before collection (public replay removal, indexing delays); completing daily runs promptly reduces that risk. Adjacent-window context is bounded, not a complete series crawl or proof of group independence.

## Local execution

From the project checkout, with the existing private prospective seal in place:

```sh
python -m src.prospective_collect collect
```

To check readiness at any time without issuing network requests or creating a collection directory:

```sh
python -m src.prospective_collect status
```

The status command verifies the existing private seal and completed checkpoints and reports only completion counts, upcoming UTC dates and source readiness; it does not train, evaluate or inspect winners. A due checkpoint may be incomplete or not yet started.

Repeat collection for the next eligible day. The command exits without a network request or collection directory before the window opens. Only counts per format, date and page count are printed. A completed day/domain directory contains the raw records JSON, companion manifest, and private plan receipt. In-progress state stores search cursor, immutable selected IDs, completed detail statuses and verified raw/manifest records in one atomic, checksummed private file. It resumes without re-fetching successfully saved or unavailable details. A completed pair and receipt become visible together by directory rename. Re-running verifies rather than overwrites the pair; a local lock prevents concurrent collection. Checksums protect against accidental corruption but are not external authentication against malicious edits or privileged clock changes.

## After all collection days are complete

Run `python -m src.prospective_collect sources` once the adjacent day has closed (January 12 UTC or later). This validates every pair, receipt, UTC boundary and seal binding and lists the exact 34 completed raw checkpoint paths. Review collection counts only, not outcomes or model results. If a full collection is missing, this command refuses to list sources for evaluation.

Use the guarded evaluation entry point rather than invoking the underlying
frozen evaluator directly:

```sh
python -m src.prospective_collect evaluate
```

It verifies the private seal, revalidates all 34 source receipts after obtaining
the collector lock, and invokes the unchanged, single-use frozen evaluator
with exactly those paths. It refuses before the adjacent context closes or if
any receipt is incomplete or tampered with. There is no user-supplied
`--source` option on this wrapper. The direct frozen evaluation CLI remains
available internally for historical reproducibility, so this is an operational
guard, not a security boundary; do not call it directly during this protocol.

The established audit's separate eligibility checks still apply; no performance metrics are available yet. A completed source with zero saved games remains a valid empty collection checkpoint, not evidence of sufficient evaluation coverage. If data or group count is insufficient, report that honestly; do not extend or resample the frozen window. The prospective window is separate from a later historical exploration project toward 1,000 battles: any dataset expansion used for training must not include these prospective logs before final evaluation, and further experimentation on them would invalidate their status as untouched evidence.

## Tests

```sh
python -m unittest discover -s tests -p test_prospective_collect.py -v
```

Offline fake-client tests cover the opening-date guard, fixed page/candidate bounds, unavailable detail handling, resume, date boundaries, tamper rejection, and all-source readiness. No live collection or final evaluation was run.
