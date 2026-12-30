# 6 · What would justify the next increase?

**Proposed engineering work after PR #66.** The measurements below inform
the order of work. The changes and release criteria on this page are proposals.
The 5,000 and 10,000 learner milestones have not been demonstrated.
[Chapter 7](07-protecting-saves.md) records the subsequent experiments
on admission, cancellation, fresh standings and classroom limits.

## First protect the write that matters

A learner can continue with a confirmed save while their rank is pending.
They should never have to repeat a lesson because standings are expensive.

1. Measure connection acquisition wait, connection hold time, in-flight
   requests, queue depth and cancellations separately for saves, snapshots,
   rank pages and probes. The current pool counter combines them.
2. Bound concurrent league work and the time spent waiting for it. Test
   reserving part of the existing connection allowance for completions.
   Separate pools can strand idle capacity, so compare against a limiter
   on expensive reads while keeping the total number of connections fixed.
3. End abandoned reads promptly. A [shared page](../../services/user/internal/league/pages.go)
   currently gets an independent three-second context so one caller cannot
   cancel another’s query. Track whether any callers still need the result
   before attempting to cancel it.
4. Keep the confirmed save visible when standing is delayed. Deliberately
   lose the response after commit, retry on a second API and reconcile
   attempt IDs, clears, XP and daily totals with the durable records.

Readiness must still detect real dependency failures. Test a cheap,
bounded dependency check alongside explicit saturation metrics. A special
probe connection could also mask a fully blocked request path. Count that
connection in the budget and measure actual save latency during the test.

## Make personal standing independent of the display list

The lesson result needs a current standing and movement. It does not
need every avatar on the public board. A smaller response alone would
still leave the score scan.

Prototype an ordered count of eligible scores ahead of a learner, using
the same lesson, speed, XP and account-ID ordering. Explore a separate
read model that maintains counts by score and eligibility. Keep profile
details out of that count. Benchmark update cost, contention on popular
scores, rebuild time and memory as well as read latency.

The hard part is maintaining the answer across two databases. A score
can change as a profile becomes private. A delayed event can arrive
after a newer one. The design must tolerate duplicates and reordering,
identify a committed save that the read model has not yet applied and
check current visibility before publishing names.

Compare results against the existing scan on controlled snapshots. Include
ties, withdrawals, late events, overlapping writes, day rollover and a
complete rebuild. When freshness cannot be verified, use a bounded
authoritative read or show a pending standing. Never present a previous
rank as the result of a new save.

## Separate classroom fairness from overload protection

Keep the per-account limit. Evaluate a more generous shared-address guard
for authenticated saves after identity verification, with a separate
coarse limit before authentication. Preserve login and anonymous-route
protections. Check that proxy headers represent real clients on the chosen
network before changing the policy.

Run synchronized classes, distributed traffic, offline queue flushes and
Redis outages. Compare time to a confirmed save, legitimate 429s, duplicate
awards and admission under overload. Include the fallback divisor during
rollouts. A policy that works with healthy Redis can behave differently
when each replica has a much smaller local budget.

## Size the system for a failure

A balanced pair doubles the load on its survivor when one pod disappears.
Losing one of three increases the remaining share by 50%. These ratios
assume even distribution and no retry traffic.

At 1,250 learners and an ideal 30-second cycle, the offered rate is about
41.7 cycles per second. Four learning connections provide four connection
seconds per second. Dividing by the offered rate leaves **96 ms of combined
connection hold time per cycle** at full utilization. One surviving monolith
with two connections has 48 ms. One surviving split core with one has 24 ms.

These are necessary bounds under those assumptions. Each cycle includes
all its database checkouts, with shared work amortized across callers.
Real systems need spare capacity for uneven arrival times, probes, other
requests and failures. HTTP duration and pool wait cannot substitute for
measured connection hold time.

Other limits need separate tests.

| Constraint | Evidence needed before expanding |
| --- | --- |
| CPU-based scaling | Scrape every private API listener. Test concurrency as a second scaling signal only with measured SQL headroom. Alert on simultaneous readiness loss, pool wait, degraded limits and sustained time at maximum pods. |
| Worker capacity | Test adding nodes, scheduling across failure domains and recovering from a lost worker. Include subnet IPs, system pods and cost limits. The current worker pool is fixed. |
| Gateway | Two NGINX workers allow 2,048 connections each. An active proxy request commonly uses two slots, giving an optimistic 2,048 simultaneous requests before idle connections, TLS, CPU and file limits. Measure keep-alive and reconnect bursts. |
| Native authentication | [Default Argon2 work](../../services/user/internal/identity/password.go) uses 64 MiB per operation against a 384 MiB pod limit. Bound concurrent work with memory reserved for the rest of Go. Refresh traffic did not exercise this path. |
| Data growth | Include learners with many cleared levels and years of activity. The [snapshot](../../services/user/internal/storage/cockroach/snapshot.go) reads the account’s activity dates. Verify the replay horizon before considering any attempt retention policy. |
| Service separation and sharding | Prove that course delivery or a particular database range is saturated. Neither moving a warm reader nor hashing attempts removes the daily ranking scan. |

## Proposed staging experiment

Use a separate load generator, the actual TLS gateway, private Redis,
durable PostgreSQL and a multi-node CockroachDB deployment. Match resource
limits and compare one change at a time. Vary course levels, public opt-ins,
old accounts, sign-ins and anonymous traffic. Keep provider migration separate.

Start with **20, 30, 40 and 50 new lesson cycles per second** on a fixed
schedule. Count dropped arrivals as well as completed responses. Repeat
each candidate three times for 30 minutes, changing the order. Report
per-route p95 and p99, errors, gameplay checks, degraded protection and
the delay between finishing a lesson and seeing its confirmed result.

Use the original latency and correctness thresholds on critical routes.
Require zero missing or duplicated awards after reconciliation. Repeat at
peak through a rollout, pod loss, full worker loss, slow SQL and Redis
degradation. Record time to recovery and require a serving API throughout.
Set explicit targets for acceptable recovery time before sign-off.

Only then extend the search. At the original cadence, 5,000 and 10,000
active learners would offer about 167 and 333 saves per second respectively.
Those are workload definitions. A capacity claim needs repeated passing
measurements at the chosen latency, correctness, availability and cost.

---

[Scaling Rugo](README.md) · [← Where it breaks](05-where-it-breaks.md) · [Protecting lesson saves →](07-protecting-saves.md)
