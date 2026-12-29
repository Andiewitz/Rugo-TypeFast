# Fixed-budget throughput audit

Run on 2026-12-29 UTC. The baseline is the merge of PR #64 at `3e26a18`.
The optimized binary comes from `1167523`. We used the same
[isolated load lab](horizontal-scaling.md) as the [first campaign](horizontal-scaling-results.md).

## Recommendation

**Keep one API process on a host with this budget until there is a reason
to add availability or move instances to independent machines.** A second
process was faster at some loads, but splitting a fixed connection budget
did not reliably increase sustained capacity here. Each of four
processes had just three CockroachDB connections. Splitting traffic also
reduced opportunities to combine requests.

One API sustained **1,500 simulated learners** for 15 minutes with 197,833
completed HTTP requests, zero measured errors and p95/p99 of 140/476 ms.
Two replicas sustained **1,250 learners** with 165,202 requests,
zero measured errors and p95/p99 of 91/241 ms. That was 11.1% more
learners than the previous successful two-replica confirmation at 1,125.
The next higher 15-minute run at 1,375 missed the p99 target. Redis
fallback handled 409 of 243,299 budget decisions during the passing run,
including warmup.

Both one and two replicas passed a three-minute stage at 2,125 learners,
then missed during 15 minutes at the same load. Four passed a short stage
at 1,218 and missed at 1,312. The search stops after a passing confirmation,
so four replicas have no 15-minute confirmation here.

These are observed passes and misses. The tests do not establish a hard
maximum. The generator, load balancer, APIs and databases compete on one
KVM VM with a four-CPU cgroup quota and 32 GiB RAM. CPU scheduling varied
substantially, some higher loads ran faster than lower ones, and each
point is a single trial. SQL history, host load, warmup and network
topology matter. Run repeated paired trials with independently provisioned
APIs and databases before using these numbers for production sizing.

## What changed

- **Ranking.** Each API now groups overlapping first pages for up to 32 ms
  during busy periods. Continuations wait 1 ms. The group closes before
  any score or eligibility query begins. After the public top 20 fills,
  rank-only pages project up to 768 scores and check live public member
  IDs in PostgreSQL. Only display pages need handles and avatars.
  Visibility and score updates need no cache invalidation.
- **Progress.** One pipelined read-only transaction replaces four separate
  checkouts. A save uses two batches inside a serializable transaction.
  Replays cannot increment totals or award XP. A rejected level rolls back
  its attempted claim. A concurrent-save test checks that snapshots never
  combine different states of the same clear.
- **Protection.** A single Redis probe per process starts after 100 ms,
  with exponential backoff capped at one second. Degraded replicas keep
  enforcing stricter budgets. Client cancellation cannot leave a probe
  permanently claimed. Fallback still occurred under load. The tests
  count affected budget decisions separately from HTTP errors.

## Matched two-replica comparison

The following runs used 1,500 learners with 30 seconds of warmup and 180
measured seconds. Each API had six connections to each database. Both
windows finished with zero measured errors and all checks passing.

| Signal | Baseline | Optimized |
| --- | ---: | ---: |
| Completed requests | 38,452 | 38,866 |
| p95 latency | 303.63 ms | 70.56 ms |
| p99 latency | 723.44 ms | 138.93 ms |
| Mean save handler | 65.58 ms | 24.57 ms |
| Mean progress handler | 75.58 ms | 10.15 ms |
| Mean league handler | 134.17 ms | 50.16 ms |
| League page reads | 30,373 | 10,293 |
| Joined page reads | 1,859 | 6,150 |
| Cumulative learning pool wait | 1,252.21 s | 13.00 s |
| Fallback decisions | 374 | 16 |

The 76.8% p95 reduction and 66.1% reduction in score page queries are
specific to these two windows. The baseline overlapped some local work.
The lower query count also reflects larger pages. A page count does not
measure rows scanned. The synthetic user base was fully opted in and
replayed one level. Real course mixes, anonymous traffic, users behind
one NAT, managed storage and real network latency need separate coverage.

## Experiments excluded from the final build

- A single-statement save using modifying CTEs passed correctness checks.
  At 1,500 learners on two replicas it averaged 35.81 ms per completion.
  The batched alternative averaged 24.15 ms and was easier to maintain.
- A leaderboard-only trial overlapped compilation and integration traffic
  and missed latency targets. It cannot isolate the effect of that change.
- A follow-up prototype serialized leaderboard score scans per replica.
  At 2,000 learners for 15 minutes on two replicas it dropped page reads
  from 65,202 to 33,137, yet missed the targets with 7.72% errors and
  a 5-second p95. The VM reported 27.6% CPU steal during that test.
  The experiment gave no reliable evidence to justify serializing scans.

## Reproduction and interpretation

Run `START_VUS=1500 MAX_VUS=3000 python3 -Bu tests/scale/capacity.py "$LAB"`
after preparing the [lab](horizontal-scaling.md). The test used k6 1.4.2,
Go 1.27.5, PostgreSQL 18 on tmpfs, an in-memory single-node CockroachDB
v26.4.2 and Redis 8 with no eviction. Every comparison keeps the total
budget at 12 connections per SQL database. No production traffic is used.

The search identified the first passing confirmation at 1,500 on one
replica. To further narrow two-replica capacity, we then tried lower loads
with the same 900-second window, stopping at the first pass. For example,
run `SECONDS_RUN=900 WARMUP=30 tests/scale/lab.sh "$LAB/soak-2-1375" 2 1375`
with a fresh output path. Export the raw windows with
`python3 -B tests/scale/report.py "$LAB"`.

HTTP latency and error metrics include completed requests in the measured
window. The server counters and mean handler times include warmup and
requests canceled when k6 stops. Wait time sums across callers and can
exceed elapsed time. Each request may check multiple budgets. A fallback
decision can still allow a successful request. A timeout can affect later
progress assertions, so check failures can exceed HTTP failures.

## Optimized build windows

The 25 measured windows contain 2,587,358 completed HTTP requests.
Pass requires p95 below 500 ms, p99 below 1,000 ms, HTTP errors below 1%
and gameplay checks above 99%. Thresholds use unrounded values.

| Window | APIs | Learners | Requests | Req/s | p95 ms | p99 ms | Error % | Checks OK % | Fallback decisions | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 3 min | 1 | 1,500 | 38,837 | 215.8 | 69.9 | 153.6 | 0.0000 | 100.0000 | 169 | Pass |
| 3 min | 1 | 2,000 | 51,602 | 286.7 | 218.0 | 596.5 | 0.0000 | 100.0000 | 313 | Pass |
| 3 min | 1 | 2,125 | 55,280 | 307.1 | 122.4 | 270.0 | 0.0000 | 100.0000 | 130 | Pass |
| 3 min | 1 | 2,250 | 49,842 | 276.9 | 5,000.9 | 5,011.0 | 8.5711 | 86.0339 | 1,457 | Miss |
| 3 min | 1 | 2,500 | 55,768 | 309.8 | 5,000.1 | 5,003.5 | 5.4099 | 93.1376 | 900 | Miss |
| 3 min | 1 | 3,000 | 75,107 | 417.3 | 1,140.9 | 2,346.7 | 0.0000 | 100.0000 | 907 | Miss |
| 3 min | 2 | 1,500 | 38,866 | 215.9 | 70.6 | 138.9 | 0.0000 | 100.0000 | 16 | Pass |
| 3 min | 2 | 2,000 | 51,808 | 287.8 | 111.5 | 274.1 | 0.0000 | 100.0000 | 119 | Pass |
| 3 min | 2 | 2,125 | 54,877 | 304.9 | 114.2 | 239.0 | 0.0000 | 100.0000 | 50 | Pass |
| 3 min | 2 | 2,250 | 57,312 | 318.4 | 500.8 | 1,378.0 | 0.0000 | 100.0000 | 528 | Miss |
| 3 min | 2 | 2,500 | 62,277 | 346.0 | 1,167.7 | 2,722.5 | 0.0305 | 99.9695 | 400 | Miss |
| 3 min | 2 | 3,000 | 67,424 | 374.6 | 4,976.8 | 5,002.9 | 5.2429 | 94.4708 | 289 | Miss |
| 3 min | 4 | 750 | 19,519 | 108.4 | 56.7 | 123.2 | 0.0000 | 100.0000 | 34 | Pass |
| 3 min | 4 | 1,125 | 28,820 | 160.1 | 283.6 | 874.7 | 0.0000 | 100.0000 | 161 | Pass |
| 3 min | 4 | 1,218 | 31,577 | 175.4 | 68.2 | 147.4 | 0.0000 | 100.0000 | 39 | Pass |
| 3 min | 4 | 1,312 | 32,822 | 182.3 | 700.8 | 1,625.3 | 0.0244 | 99.9756 | 313 | Miss |
| 3 min | 4 | 1,500 | 36,622 | 203.5 | 2,372.5 | 5,000.7 | 1.4117 | 97.5616 | 537 | Miss |
| 15 min | 1 | 1,500 | 197,833 | 219.8 | 140.0 | 476.1 | 0.0000 | 100.0000 | 1,163 | Pass |
| 15 min | 1 | 2,000 | 237,577 | 264.0 | 5,000.5 | 5,022.9 | 6.9089 | 80.0317 | 5,332 | Miss |
| 15 min | 1 | 2,125 | 276,862 | 307.6 | 521.9 | 1,779.7 | 0.1138 | 99.8862 | 1,152 | Miss |
| 15 min | 2 | 1,250 | 165,202 | 183.6 | 90.8 | 241.1 | 0.0000 | 100.0000 | 409 | Pass |
| 15 min | 2 | 1,375 | 180,606 | 200.7 | 190.1 | 1,469.3 | 0.0670 | 99.9330 | 448 | Miss |
| 15 min | 2 | 1,500 | 183,304 | 203.7 | 3,224.4 | 5,002.5 | 2.3807 | 86.6042 | 2,373 | Miss |
| 15 min | 2 | 2,000 | 259,053 | 287.8 | 782.8 | 2,248.3 | 0.3038 | 99.6082 | 1,288 | Miss |
| 15 min | 2 | 2,125 | 278,561 | 309.5 | 321.4 | 1,138.3 | 0.0036 | 99.9964 | 1,037 | Miss |
