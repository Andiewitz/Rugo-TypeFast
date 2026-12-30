# 2 · Making API replicas interchangeable

[PR #64](https://github.com/Andiewitz/Rugo-TypeFast/pull/64) · 29 December 2026 · [Initial audit](../plans/2026-12-29-horizontal-scaling.md)

Adding an API process quietly added another rate limiter, another mail
worker, another cleanup job and two more connection pools. A load balancer
could distribute requests immediately. The state behind them needed work.

![Interchangeable APIs, shared storage and private per-process metrics](../systems/horizontal-scaling.svg)

## State that must travel

Sessions already lived in shared storage. Every replica needs the same
signing material, issuer, audience, cookie settings and mail encryption key.
A multi-replica boot rejects temporary keys and automatic migrations.
An operator applies migrations once before the rollout.

A valid signature alone cannot tell an API that an account was suspended
on another machine. Each process keeps a revocation snapshot. Redis
broadcasts changes quickly. PostgreSQL remains authoritative and the
default five-second refresh repairs missed messages. A failed refresh keeps
the prior snapshot. Propagation can therefore take longer than five seconds.

The [handoff test](../../tests/int/user/replicas_test.go) uses separate
HTTP listeners, pools, limiters and registries against the same stores.

| Step | Process | Observation |
| --- | --- | --- |
| Publish a profile and opt in | A, then read on B | Eligible, with no score yet |
| Save the first completion | A, then read on B | Rank 1, one lesson and 20 XP |
| Replay that completion | B, then read on A | Still one lesson and 20 XP |
| Withdraw from the board | B, then read on A | No public entry, personal rank zero |

That test also alternates registration requests across the two listeners.
The sixth receives a shared cooldown even though each process saw only three.

## A shared budget during normal operation

Initially, a new process introduced a fresh allowance. Raw URL paths gave
different profile handles and lesson keys separate buckets. Above 10,000
entries, cleanup walked the map on every request.

The [local limiter](../../services/user/internal/httpapi/ratelimit.go)
now uses registered route patterns and a bounded least-recently-used list.
A request can consume an IP allowance, a verified account allowance and,
where applicable, a login-related allowance. Each serves a different purpose.
An earlier bucket can spend a token before a later check refuses the request.

With shared limits enabled, a [Redis script](../../services/user/internal/httpapi/shared_limiter.go)
uses Redis time to update one expiring bucket atomically. Two simultaneous
requests cannot both claim the last token in that bucket. Separate buckets
remain independent. The client does not repeat an uncertain Redis write.

If Redis becomes unavailable, lessons can continue with stricter local
budgets. Each process divides the rate and burst by the configured peak
process count, with a minimum burst of one. The peak includes rollout
overlap. It can be much larger than the number currently serving.

That compromise has costs. Switching counters can admit an extra burst,
and a restart clears Redis counters. At a low live replica count the local
fallback can also be very restrictive. A dedicated Redis deployment with
eviction disabled helps prevent silent budget resets. Environment-specific
revocation channels alone do not isolate rate-limit keys.

The browser handles a 429 using [operation-specific cooldowns](../../client/app/src/apiRetry.ts).
A delayed league fetch leaves the save path usable. Pending completions
retain the original ID, respect `Retry-After` and use backoff. A transport
timeout can happen after commit, so a retry must keep the original identity.

## State worth keeping local

A generated lesson previously carried a one-day cache header. Reusing it
could give the learner the same rounds again. Reassembling every response
from SQL would spend database capacity on mostly immutable material.

| Data | Policy | Consequence |
| --- | --- | --- |
| Published lesson inputs | Up to 128 entries per process for an hour | The 65 levels of one edition fit. Publish content changes under a new edition. |
| Current edition | One minute and an HTTP ETag | An unchanged edition can return 304. |
| Assembled rounds | `no-store` | Each play can assemble new rounds. |
| Daily rank and public eligibility | Share only pending matching page requests | No completed personalized board persists in the cache. |

The [course cache](../../services/user/internal/course/cache.go) joins concurrent
loads of the same input. For the [league](../../services/user/internal/league/pages.go),
a group closes **before** its first query. A request arriving after a save
cannot join a read already underway. This preserves fresh reads without
pretending that several pages across two stores share one timestamp.
Concurrent score and privacy changes can still move rows between pages.

## Work that should happen once

The old mail worker claimed 20 messages for 30 seconds. One slow delivery
could exhaust the lease for the entire batch. A second worker could pick
up the waiting messages while the first was still sending.

The new [outbox query](../../services/user/internal/storage/postgres/outbox.go)
uses `FOR UPDATE SKIP LOCKED` to claim one row just before sending. It
records a unique claim ID, releases the transaction, and allows 60 seconds
for a send with a 35-second deadline. A late worker cannot acknowledge a
newer worker’s claim. SMTP can still accept mail just before a worker crashes,
so duplicate delivery remains possible.

For retention, a PostgreSQL advisory lock elects one sweeper. The lock and
deletion use the same connection. Deployments need a direct or session-pooled
connection for that guarantee. A transaction pool could change sessions.

## Signals that changed the next decision

Each API now exposes separate pool usage, cumulative wait, limit decisions,
cache activity, league reads, transaction retries and mail health. Shared
outbox counts use the maximum across instances. Summing the gauge would
count the same messages repeatedly.

The [monitoring configuration](../systems/observability.md) includes alerts
for degraded limiting, pool pressure and expired claims. Alert routing needs
an external destination. An installed rule alone cannot page an operator.

The API also began checking **both** configured databases before declaring
itself ready. That prevented sending learners to an instance unable to save.
Later tests exposed the other edge of that decision when both instances
queued behind the same database.

---

[Scaling Rugo](README.md) · [← Lesson to league](01-lesson-to-league.md) · [Throughput →](03-throughput.md)
