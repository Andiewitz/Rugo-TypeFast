# 8 · Capacity under fixed demand

A result screen can be slow even when every lesson saves successfully.
At 45 lesson cycles per second we recorded all 1,800 attempts. The
overall request p95 was **384 ms**. The p95 for personal standing was
**573 ms**. An aggregate check would have approved a screen that missed
our 500 ms target.

[Previous experiment](07-protecting-saves.md) · [How one lesson works](what-happens-after-a-lesson.md) · [Measurements](evidence/README.md)

## Two ways to overload the same app

The [first test](../../tests/k6/gameplay.k6.js) gives each simulated learner an
account. The learner periodically refreshes a session, opens a lesson, spends about
26 seconds typing, saves, reads progress and checks the league. The next
iteration starts after another four seconds. A slow API delays the next
attempt. That resembles a person using the app, but it also reduces the
rate at which the simulator sends new work during a slowdown.

At 1,500 public learners the merged build returned 7.93% HTTP errors.
Both APIs failed readiness together in seven of thirty samples. A save
that acquired a database connection waited 1,294 ms on average. It held
the slot for 44 ms. More than a second of delay had accumulated before
the transaction began.

The [second test](../../tests/k6/fixed.k6.js) schedules new work at a
fixed rate. Each worker has a pre-issued session and skips the typing
delay. Rotating through 30 accounts for each cycle per second gives every
account a new turn about every 30 seconds. We can now count the work the
service and the generator failed to finish.

```mermaid
flowchart TD
    A["Scheduled arrivals including warmup"] --> B{"Worker available?"}
    B -->|No| C["Count a missed arrival"]
    B -->|Yes| D["Lesson, save, progress, standing"]
    D --> E["Profile on every third cycle"]
    D --> F["Check each response and route latency"]
    E --> F
    A --> G["Expected completion ID and account"]
    D --> H["Attempts in CockroachDB"]
    G --> I["Reconcile by ID and account"]
    H --> I
    H --> J["Recompute clears, seconds, activity and first-clear XP"]
    K["Probe both APIs every three seconds"] --> L["Stage verdict"]
    C --> L
    F --> L
    I --> L
    J --> L
```

The two APIs and both databases, Redis, the proxy and k6 ran on one
shared host with four CPUs of quota and 32 GiB of memory. Each API had
two connections to each database. PostgreSQL used tmpfs. CockroachDB
ran as a single node with an in-memory store. These choices make a
production user estimate especially uncertain.

## An absent row can have two explanations

Each fixed-rate cycle carries a unique completion ID. The checker resolves
the expected owner through PostgreSQL, scans the attempts in CockroachDB
and checks the derived rows. Ten clears of the same level should total
260 seconds and 20 XP. A double award, a wrong account and a missing
attempt are separate failure modes.

At 50 cycles/s the merged build had 1,958 stored attempts against 2,000
scheduled cycles. k6 only started 1,958 cycles. Every started cycle had
its matching attempt. Reporting 42 lost writes would have assigned the
failure to the wrong component. The 150 workers were occupied long
enough to miss the next scheduled starts. Save p95 was 973 ms and
standing p95 was 1,837 ms, so adding workers alone could not turn the
recorded requests into a pass.

## Sharing a checkout safely

The [totals queue](../../services/user/internal/storage/cockroach/totals.go)
uses time the requests already spend waiting for a connection. If a
connection is idle the API still issues one point lookup. With a busy
pool, up to 64 requests for the same UTC day can join a pending checkout.

1. Two readers ask for their own totals. One connection becomes free.
2. The worker closes the group and sends the IDs in one strong read.
3. Each reader receives only its own values. If the first reader leaves,
   the second can still finish. The last cancellation stops the work.
4. A new request after another save uses a new snapshot even if the first
   query is still running. The process retains no result for later use.

At 50 cycles/s, personal totals used 1,958 leases and 16.03 seconds of
connection time on the merged build. The grouped run used 929 leases and
8.01 seconds for 1,946 started cycles. Save p95 still rose from 973 to
1,079 ms. Both trials missed scheduled starts. The change reduced demand
on that part of the pool. A higher passing rate remains unproven.

## The price of an exact place

Rugo stores score order in CockroachDB and consent in PostgreSQL. A
learner whose score is far down a public board can force many serial
round trips. The board uses 128-row pages for display details.
A personal standing starts with 768 IDs. Subsequent ID-only pages can
now carry 3,072 scores. If the viewer is absent, the size of the
eligible ID set gives the exact increment to rank. The next cursor uses
the last **raw** score even if the entire page is hidden.

| Higher scores | Merged median | Revised median | Page reads before → after |
| --- | ---: | ---: | ---: |
| 1,000 public | 33 ms | 34 ms | 3 → 2 |
| 10,000 public | 187 ms | 100 ms | 14 → 5 |
| 50,000 public | 778 ms | 443 ms | 66 → 18 |
| 100,000 public | 1,576 ms | 693 ms | 132 → 34 |
| 100,000 private | 39 ms | 32 ms | 1 → 1 |

All [46 sequential requests](evidence/deep-ranks.csv) produced the expected
rank and entry count. The private case uses the complete opt-in lookup
from chapter 7. At 100,000 public scores the median fell 56%, but even the
fastest revised sample took 617 ms. The work still grows with the number
of scores examined. Larger pages also hold a connection for longer per
query. A single deep viewer and a crowd asking for deep ranks impose
different loads.

## Estimating the limit from occupied slots

At 42 cycles/s, the four learning slots allow **95.2 ms per cycle**.
We measured 80.2 ms summed over all operations, including warmup and the
probes. The save used 45.8 ms, the snapshot 15.1 ms and the rest 19.3 ms.
Four divided by 0.0802 gives **49.9 cycles/s** if those costs stay fixed.
Each process owns two slots. Dividing two by the busier process's share
gives a slightly lower **49.8 cycles/s**. A single survivor would have
roughly 25 cycles/s of SQL capacity at the same cost per cycle.

CPU imposes a different limit. The whole lab consumed 90% of its quota.
At proportional cost, 42 divided by 0.90 gives **46.7 cycles/s**. At 40
cycles/s the same calculation projected 50.2. The variation matters.
Both calculations assume unchanged costs and ignore the latency of
waiting for a saturated resource. They provide a range to test. Neither
guarantees acceptable response times.

## What passed

The fixed-rate search uses five route checks and an aggregate check.
Each needs p95 below 500 ms, p99 below one second and fewer than 1%
invalid responses. Every scheduled cycle must start, finish and match
the ledger. Both APIs must pass all sampled readiness checks.

| Cycles/s | Measured window | Overall p95 | Standing p95 | Verdict |
| ---: | ---: | ---: | ---: | --- |
| 40 | 30 s | 239 ms | 345 ms | Pass |
| 45 | 30 s | 384 ms | 573 ms | Standing missed p95 |
| 42 | 30 s | 292 ms | 444 ms | Pass |
| 43 | 30 s | 2,379 ms | 3,274 ms | Missed 340 starts and two readiness checks |
| 42 | 90 s | 269 ms | 425 ms | Missed 147 starts |
| 40 | 90 s | 292 ms | 421 ms | Pass |

With the default worker allocation, the search confirmed **40 cycles/s**. The 90-second measurement
followed a 30-second warmup. All 4,800 scheduled clears matched, including
warmup, and both replicas answered all 30 measured readiness samples.
Save p99 reached 903 ms. The p95 for an entire sequence of requests was
975 ms. Users experience the whole sequence, even if each route meets
its own target.

That rate corresponds to 1,200 rotating accounts and roughly 173 HTTP
requests/s for this particular mix. It describes neither 1,200 simultaneous
HTTP requests nor a guarantee for 1,200 people typing in production.
In the confirmation, measured CPU and learning slots projected 45.8 and
49.2 cycles/s respectively. The gap between those numbers and 40 is
insufficient evidence for admitting more traffic.

The 43/s step was worse than 45/s. It used 94% of the CPU quota. The
average save held a connection for 68 ms, up from 46 ms in the preceding
42/s step. One API failed two probes. A shared host, changing per-query
costs and an increasing score population all complicate this search.
A one-cycle difference cannot explain the entire slowdown.

## Was the generator the bottleneck?

We repeated 42 cycles/s with 384 workers instead of 126. k6 started all
5,040 scheduled cycles. Every completion had the correct owner and
effects. The API returned 68 league responses with HTTP 429 across the
full run and one API returned 503 in a readiness check.

| 42 cycles/s, 90 s measured | 126 workers | 384 workers |
| --- | ---: | ---: |
| Scheduled starts missed | 147 | 0 |
| Save p95 | 252 ms | 1,176 ms |
| Standing p95 | 425 ms | 1,705 ms |
| Entire cycle p95 | 852 ms | 4,280 ms |
| Measured unhealthy probe pairs | 0 of 30 | 1 of 30 |

The first run shed work in the generator. The second delivered the full
load and failed on the server side. Extra workers also consumed resources
on the shared host. These runs separate two failure modes without
isolating the cost of the generator itself.

## Back to 1,500 learners

We repeated the original 90-second gameplay test after the changes.
This one includes session refresh, time spent typing and personal
standing. Both runs missed the gameplay thresholds.

| Measure | Merged | Revised |
| --- | ---: | ---: |
| Measured HTTP responses | 16,842 | 17,887 |
| Request p95 | 3,854 ms | 2,160 ms |
| HTTP errors | 7.93% | 2.68% |
| Valid responses | 87.95% | 96.66% |
| Both APIs returned 503 in the same sample | 7 of 30 | 0 of 30 |
| Mean wait to acquire a save connection | 1,294 ms | 581 ms |
| Mean time holding a save connection | 44 ms | 47 ms |

The [revised probe trace](evidence/paired-1500.csv) still shows five
503 responses from one process. A load balancer that removes that API
would send extra traffic to the survivor. The test proxy continued round
robin routing, so this run did not demonstrate successful rerouting.
These are separate windows on a shared machine, several hours apart.
The size of the difference cannot be attributed solely to the changes.

The [lease counters](evidence/leases-1500.csv) also show 112 canceled
acquisitions for profile statistics. Successful acquisitions averaged
one second of waiting. A profile response can return 200 while its
statistics are unavailable. That is one reason the client checks fields
as well as the HTTP status.

## Next engineering decisions

1. **Separate the generator.** Re-run the bracket with k6 off the API
   host and the databases on durable storage. Track application CPU,
   database CPU, connection holds and unstarted iterations independently.
   Repeat each step in alternating order. Use 15-minute confirmations
   before setting an operating target.
2. **Measure saves on a busy board.** Saving consumed just over half
   of the measured learning connection time at 40/s. Test many equal
   scores and simultaneous deep standings, including opt-outs. If larger
   reads delay saves, reduce the continuation size. Preserve the existing
   attempt ID, transaction and first-clear rules during further SQL work.
3. **Verify degraded capacity.** Remove one of two replicas under fixed
   traffic. Check which requests the gateway can safely retry, how long
   readiness takes to change and whether every accepted clear survives.
   A horizontal autoscaler cannot supply the missing slots immediately.
   Test a Redis interruption separately with the stricter local limits.
4. **Expand the workload.** Public learners repeating one level do not
   exercise password hashing, multi-year progress histories or the real
   mix of private accounts. Measure them before selecting a replica
   count or increasing the SQL budget. Sharding also leaves the cost of
   ranking across accounts and checking current consent.

[Raw aggregate measurements](evidence/README.md#fixed-demand-and-deep-rank-comparisons) · [Run the experiment](../tests-docs/horizontal-scaling.md#fixed-arrivals-and-durable-results) · [Scaling Rugo](README.md)
