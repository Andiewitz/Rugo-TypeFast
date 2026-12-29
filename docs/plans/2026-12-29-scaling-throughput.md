# Throughput audit and test plan

- Owner — engineering
- Baseline — main after PR #64, `3e26a18`
- Environment — one four-CPU quota, 32 GiB host

[Measured results, tradeoffs and recommendation](../tests-docs/scaling-throughput-results.md)

## Findings

The [first campaign](../tests-docs/horizontal-scaling-results.md) recorded
98,005 ordered score reads for 33,794 daily board calls at 1,125 learners.
Each 128-row page requires another round trip to PostgreSQL, materializes
timestamps and full profile details, and copies them through two filters.
Most of those profiles can never appear in the top 20. A one-millisecond
grouping window saves little when requests scatter across API instances.

One progress snapshot checks out a connection four times. A successful
completion currently traverses BEGIN, published-level validation, attempt
claim, first-clear check, level write, daily write, streak write and COMMIT
in sequence. The learning pool is shared by these paths. Adding workers
under a fixed SQL budget splits each pool further. Redis timeouts have
also triggered degraded limits under CPU pressure.

## Changes to evaluate

1. Read only visible IDs for deep ranks, use larger bounded continuation
   pages and group simultaneous board requests before their reads start.
2. Fetch progress at one strong snapshot. Eliminate redundant completion
   round trips while retaining serializable writes, replay and import rules.
3. Profile and rerun the same workload at matched learner counts. Measure
   queueing, CPU, Redis fallback and correctness alongside request latency.
   Investigate any new limit before choosing a sustained test candidate.

Keep the input workload, 12 connections per store, freshness, opt-in rules
and error thresholds fixed. Reject changes that trade privacy, XP correctness
or degraded protection for a higher benchmark number. Test only the
isolated local lab. No production infrastructure changes.
