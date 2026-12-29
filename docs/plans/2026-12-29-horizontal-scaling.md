# Plan for horizontal scaling

- Owner — engineering
- Created — 2026-12-29
- Baseline — `512f672` after PR #63
- Target — interchangeable API processes sharing PostgreSQL, CockroachDB and Redis

## Audit

The limiter lives in each API process. Raw paths split budgets by learner
handle and lesson key. The map scans all entries on every request beyond
10,000 buckets. Authentication already shares session storage and has an
optional Redis revocation channel with PostgreSQL polling for recovery.

The lesson endpoint assembles fresh rounds but sends a one-day cache header.
The league walks ordered score pages to resolve an exact rank. Caching that
personalized response can retain withdrawn profiles or stale scores.

Every process starts mail and retention workers. A batch of 20 email claims
expires in 30 seconds even though one slow SMTP operation can consume the
entire lease. Database connection caps multiply by replica count. Readiness
checks only identity storage and metrics group learner requests under other.

## Delivery

1. Establish the isolated baseline, then add bounded local and atomic shared limits.
2. Cache immutable course inputs and batch overlapping league queries.
3. Coordinate jobs, budget connections and check database readiness.
4. Honor cooldowns in the browser and measure pressure per replica.
5. Prove cross-replica behavior and run comparative capacity tests.

## Experiment

The lab binds only loopback ports. Use dedicated, disposable databases.
It resets fixture data between runs. Each synthetic account gets a real
session, a profile and a different test client address. A reverse proxy
alternates requests without affinity. Learners fetch one level, type for
22–30 seconds, submit a unique completion and read progress and rank.
Every third cycle includes a profile and every tenth includes session
refresh. Deliberate throttling belongs in separate correctness tests.

Measure p95 below 500 ms, p99 below 1 s, fewer than 1% HTTP errors and
over 99% successful gameplay checks. Keep production replica count and
identity providers unchanged.
