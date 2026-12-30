# Finding the next scaling limit

- Status — measured locally, proposed for review
- Created — 2026-12-30
- Baseline — PR #68, application at `8d5c5a5`, merged as `3c229ac`
- Test host — four-CPU quota, 32 GiB memory, single-node in-memory CockroachDB, PostgreSQL on tmpfs, Redis and k6 on the same host

## Problem

At 1,500 public learners in the existing two-monolith lab, the result
screen missed every gameplay threshold. Over 90 measured seconds the
generator completed 16,842 HTTP requests, with p95 3,854 ms, p99 5,000 ms,
7.93% HTTP errors and 87.95% successful checks. Both processes returned
503 in seven of thirty paired probes.

| Learning operation | Mean acquisition on success | Mean hold on release |
| --- | ---: | ---: |
| Save | 1,294 ms | 43.7 ms |
| Snapshot | 1,314 ms | 15.9 ms |
| Personal totals | 1,252 ms | 8.8 ms |
| Shared page | 58.8 ms | 18.1 ms |
| Probe | 323 ms | 4.9 ms |

API counters include warmup. The page row excludes separate admission
wait. The governor refused 1,147 league requests over the API lifetimes.
Fewer completed reads during overload can make that workload look cheap.

## Proposal

1. Replace the self-throttling feedback loop with an additional fixed-rate
   generator. Retain the historical test. Rotate real synthetic accounts,
   count unstarted cycles, report each route and reconcile durable attempts,
   clears, daily counts, time and XP.
2. Reduce personal totals pressure when many independent users wait for a
   connection. Only group requests that precede the SQL snapshot and keep
   the requested account and UTC day isolated. Preserve the fast single
   lookup on an idle system. Test cancellation and late saves.
3. Measure deep ranks independently of gameplay. Reduce repeated membership
   work while retaining the complete four-column score order and fresh
   PostgreSQL eligibility checks. Reject a faster answer that counts
   hidden accounts or shows stale names.

## Capacity model

Four learning connections at 50 cycles/s have a total allowance of 80 ms
per cycle. The first three successful operations alone used 68.4 ms.
Charging 959 released pages across 4,042 released saves adds 4.3 ms.
At those observed costs four connections could supply at most about
55 cycles/s before profile reads, retries, probes, imbalance and other
traffic. One survivor would have half the budget. These are optimistic
bounds conditional on a particular workload, including failed requests.
Costs change with load. The actual passing rate needs a separate test.

Expanding the pool, adding shards and moving to a different provider all
change the experiment. Keep the same two learning and two identity
connections per process for the main comparison. Never direct synthetic
traffic at Railway or customer accounts.

## Other limits to retest separately

- A readiness ping can wait behind the same saturation as a save. A
  dedicated connection would consume scarce budget and could report a
  healthy dependency while every gameplay request stalled.
- Native password hashing, large progress histories, slow Redis and a real
  TLS ingress consume resources missing from this lab. A 384 MiB pod has
  less than six default 64 MiB password operations of headroom after Go
  and everything else. Measure those paths before raising authentication limits.
- A 100,000-row ranking query and 100,000 simultaneously active learners
  measure different costs. A production estimate needs durable multi-node
  stores, a separate generator, sustained runs and failure drills.

## Validation and rollback

The [results](../scaling-journey/08-capacity-under-fixed-demand.md)
include matched attempt checks, a fixed-rate search, connection demand
and repeated deep ranks. See the [test procedure](../tests-docs/horizontal-scaling.md#fixed-arrivals-and-durable-results).
The group reduced personal read leases. It did not establish a higher
safe arrival rate. Wider continuations reduced page count while retaining
exact rank in the sampled cases.

No schema, API contract, infrastructure or replica settings change.
Before rollout, repeat the highest passing load with a separate generator
and a durable cluster. Measure save latency and busy responses while
several users ask for deep ranks. Halt rollout on missing IDs, excess
awards, newly visible opted-out accounts or deteriorating save latency.
Restore the prior API binary to restore point reads and 768-ID pages.
The performance tools have no deployed runtime dependency.
