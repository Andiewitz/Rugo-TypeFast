# 3 · Four copies of the API made the tail slower

At 1,000 simulated learners, one API and four APIs both completed about
144 HTTP requests per second. With four copies, the slowest one percent of
requests started at 226 ms. With one copy, the threshold was 74 ms.

That was the first clue that the number of processes was the wrong variable
to optimize in isolation.

## How the lab counted learners

The [test harness](../../tests/scale/main.go) created synthetic accounts
with real sessions and public, opted-in profiles. Each received a distinct
test IP. A loopback proxy alternated individual requests across processes
without session affinity. Both databases had to contain disposable-lab
markers before the harness would reset the fixtures.

Each [k6 client](../../tests/k6/gameplay.k6.js) repeated the same first level.
It requested a lesson, waited 22–30 seconds to simulate typing, sent a new
completion ID, read progress and the daily league, then paused four seconds.
Every third iteration included a profile read and every tenth a session
refresh, both beginning on the first iteration.

One cycle therefore averaged about 4.43 requests and 30 seconds of waiting.
At 1,250 learners, that implies roughly 42 saves and 185 HTTP requests per
second **before response time**. This is a closed workload. When a response
takes longer, that learner starts the next cycle later. Throughput can level
off while the experience deteriorates.

All components shared one virtual machine with a four-CPU quota and 32 GiB
of memory. PostgreSQL 18 ran on tmpfs, CockroachDB 26.4.2 ran in memory on
one node and Redis 8 had eviction disabled. There was no WAN, TLS, browser
rendering or managed storage. The traffic generator competed for the same CPU.

The [search](../../tests/scale/capacity.py) warmed up for 30 seconds, measured
three-minute stages, narrowed the first pass-to-miss interval by bisection
and tried 15-minute confirmations in descending order until one passed.
Every passing window needed all four conditions.

| Measure | Requirement | What it catches |
| --- | --- | --- |
| HTTP p95 | Below 500 ms | Slow responses affecting a substantial group |
| HTTP p99 | Below 1,000 ms | Delays hidden by the median or average |
| Non-200 responses including timeouts | Below 1% | Rejections and failed requests |
| Gameplay checks | Above 99% | A 200 with a wrong count, award, rank presence or identity |

The HTTP timeout was five seconds. The rank check required a positive
rank for these eligible accounts. Storage tests covered exact tie ordering.
Only requests completing within the window counted in k6. Server counters
also include warmup and requests canceled as the generator stops.

## The first campaign

[PR #64](https://github.com/Andiewitz/Rugo-TypeFast/pull/64) kept the total
at 12 connections **per database**. Adding processes divided that allowance.

| APIs | Connections per API per store | Highest 3 min pass | Next tested miss | Joined pages at 1,000 learners | Learning pool wait at 1,000 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 12 | 1,750 | 1,875 | 1,133 | 0.12 s |
| 2 | 6 | 1,125 | 1,187 | 337 | 0.20 s |
| 4 | 3 | 1,000 | 1,062 | 56 | 74.15 s |

Each process could combine only its own overlapping reads. More processes
meant fewer opportunities to share work and smaller local pools. A spare
connection on API A could not serve a queue on API B. Summed peak API
memory rose from about 30 to 101 MiB. The wait column adds time across
callers and can exceed the elapsed test time.

One API missed its longer confirmation at 1,750 learners with 6.62% errors,
then at 1,500 with a 1.60 s p99. Two APIs passed at **1,125 learners for
15 minutes**. Across 148,993 requests, p95 was 63.9 ms and p99 was 141.1 ms.
That was the first passing confirmation. The search left other combinations
untested. All 41 windows together recorded 1,208,612 completed requests.

The pass hid three details that drove the next PR.

- **The hot read was rank.** The two APIs loaded the lesson twice, with
  34,760 cache hits and one joined load. They read 98,005 score pages for
  33,794 league requests. The index worked. Each additional page still
  needed a live eligibility check in PostgreSQL.
- **Success included degraded protection.** Of 219,473 limit decisions,
  1,326 used local fallback. None denied a request. A green HTTP test alone
  would have missed the Redis problem.
- **Client and server counts differed.** Four server-side 500s matched
  proxy cancellations in the last second. k6 stopped without a grace period
  and reported no failed completed responses in that window.

At 2,000 learners on one API, mean league time reached 1.85 seconds while
a lesson fetch averaged 4.35 ms. The CPU quota throttled the group in
roughly 54% of sampled scheduling periods. Splitting the course reader
could not remove the database work that dominated this test.

[First campaign data](evidence/first-campaign.csv) · [All windows and limitations](../tests-docs/horizontal-scaling-results.md)

## Reducing work per request

[PR #65](https://github.com/Andiewitz/Rugo-TypeFast/pull/65) targeted four
costs identified in the [throughput audit](../plans/2026-12-29-scaling-throughput.md).

1. **Rank.** Busy first-page requests can wait up to 32 ms to share a
   query. Continuations wait 1 ms. Before the top 20 fills, the service
   reads 128 scores and fetches display fields for visible players. After
   that it can read 768 scores at a time and ask only for eligible IDs.
   The added wait trades a few milliseconds for fewer overlapping queries.
2. **Progress.** Four separate connection checkouts became one
   [pipelined read-only transaction](../../services/user/internal/storage/cockroach/snapshot.go).
   Level records, imported totals, activity days and today’s score share
   one snapshot. A concurrent save cannot appear in just half the response.
3. **Completion.** The [serializable transaction](../../services/user/internal/storage/cockroach/completion.go)
   first batches level validation, prior-clear lookup and the attempt claim.
   If accepted, a second batch updates the level, daily totals and activity.
   An invalid level rolls back the claim. Replays skip the increments.
   A response leaves the service only after commit.
4. **Redis recovery.** While degraded, one request per process probes Redis
   after 100 ms. Further failures double the interval up to one second.
   Other requests keep local limits. A canceled probe cannot permanently
   prevent another check.

### Matched comparison at 1,500 learners

Two processes, six connections per database each, 180 measured seconds.
This baseline reran the merged PR #64 code. It differs from the earlier
search window at the same learner count.

| Measure | Before | After |
| --- | ---: | ---: |
| Completed HTTP requests | 38,452 | 38,866 |
| p95 / p99 | 303.63 / 723.44 ms | 70.56 / 138.93 ms |
| Mean save | 65.58 ms | 24.57 ms |
| Mean progress read | 75.58 ms | 10.15 ms |
| Mean league read | 134.17 ms | 50.16 ms |
| Score page reads | 30,373 | 10,293 |
| Joined reads | 1,859 | 6,150 |
| Cumulative learning pool wait | 1,252.21 s | 13.00 s |
| Local fallback decisions | 374 | 16 |

Both windows passed with zero measured errors. The **76.8% lower p95** and
**66.1% fewer page reads** describe this pair. The baseline overlapped some
other host work. Larger pages can return more rows per query. The comparison
cannot assign a percentage gain to each change or predict production speed.

### Three experiments we left out

A single SQL statement with modifying common table expressions passed
correctness tests, but averaged 35.81 ms per save against 24.15 ms for
two batches in a separate trial. The simpler transaction stayed.

A leaderboard-only run overlapped compilation and integration tests. Its
latency miss could not isolate the code change.

Serializing league scans on each replica cut page reads from 65,202 to
33,137 at 2,000 learners over 15 minutes. Yet p95 reached five seconds and
errors reached 7.72%. The VM reported 27.6% CPU steal, time the hypervisor
withheld from the guest. There was no basis to ship a change that looked
good only in a database counter.

### What held up over time

| APIs | Highest 3 min pass | Next 3 min miss | Passing 15 min run | p95 / p99 at that pass |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 2,125 | 2,250 | 1,500 | 140 / 476 ms |
| 2 | 2,125 | 2,250 | 1,250 | 91 / 241 ms |
| 4 | 1,218 | 1,312 | No confirmation | — |

The 25 optimized windows recorded 2,587,358 requests. One and two processes
both missed at 2,125 over 15 minutes. Two APIs also missed at 1,375 with
a 1,469 ms p99, despite a 190 ms p95. Their successful 1,250 run handled
165,202 requests with 409 fallback decisions including warmup. One API
completed 197,833 at 1,500. Both passed all gameplay checks.

The highest confirmed two-process load rose from 1,125 to 1,250. Those
are two observed passes, with single trials and uneven host scheduling.
Some higher loads ran faster than lower ones. We kept the low-cost monolith
and pursued replicas for availability, with a separate test for that claim.

[Optimized data](evidence/throughput.csv) · [Matched baseline and experiments](../tests-docs/scaling-throughput-results.md) · [Lab procedure](../tests-docs/horizontal-scaling.md)

---

[Scaling Rugo](README.md) · [← Interchangeable APIs](02-interchangeable-apis.md) · [Deployment and recovery →](04-deployment-and-recovery.md)
