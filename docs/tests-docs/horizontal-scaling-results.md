# Horizontal scaling results

**Two API processes sustained 1,125 concurrent simulated learners for 15 minutes.**
The measured window contained 148,993 requests at 165.5 requests per second.
HTTP p95 was 63.9 ms and p99 was 141.1 ms. All measured requests and gameplay
checks passed. This was the highest load confirmed by this search.
The interval between 1,125 and 1,500 was not tested for 15 minutes.

**Keep the current production replica count.** This run demonstrates
correctness under load on a single host. It cannot establish a capacity
limit for Railway or predict gains from adding machines.

## Comparison

| APIs | Pool per API per database | Highest three-minute pass | Next tested miss | p95 at 1,000 | p99 at 1,000 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 12 | 1,750 | 1,875 | 43.0 ms | 74.5 ms |
| 2 | 6 | 1,125 | 1,187 | 43.2 ms | 73.7 ms |
| 4 | 3 | 1,000 | 1,062 | 80.8 ms | 226.2 ms |

The three-minute peaks overstate sustainable capacity. A single replica
at 1,750 learners missed the longer test with 6.62% HTTP errors. At 1,500
learners it missed on tail latency with a 1.60-second p99. The runner then
confirmed the next highest passing candidate. It stops at the first
successful confirmation. It did not compare all replicas at the same
15-minute load.

## What the counters show

- In the successful confirmation, the limiter handled **1,326 of 219,473
  decisions locally** (0.60%) including warmup. No limit denied a request.
  Each checked bucket counts once, so one HTTP request can contribute
  multiple decisions. This stage passed the gameplay thresholds with
  periods of degraded protection. Investigate Redis round trips and CPU
  scheduling on separate hosts before relying on the shared budget.
- The two processes loaded the single lesson twice, with 34,760 cache hits
  and one joined load. They read 98,005 league pages for 33,794 board
  requests and shared 2,675 overlapping page loads. The high cache hit
  rate reflects replaying the same level.
- At 1,000 learners, one, two and four replicas shared 1,133, 337 and 56
  league page loads respectively. A process can only group requests that
  reach it before its query begins. The smaller learning pools accumulated
  0.12, 0.20 and 74.15 seconds of wait respectively. At four replicas the
  APIs used about 101 MiB in summed peak RSS versus 30 MiB for one.
- CockroachDB `EXPLAIN` used `progress_daily_day_board_idx` for both the
  first page and the mixed-direction cursor, scanning a bounded day span
  with a limit of 128. Finding a personal rank can still require many
  pages. Each page also checks live profile visibility in PostgreSQL.
  At 2,000 learners on one API the mean board handler took 1.85 seconds
  and the mean lesson request took 4.35 ms. The generator reported many
  board timeouts. The four-CPU cgroup was throttled in roughly 54% of its
  sampled scheduling periods. These signals point to shared CPU and
  learning-pool pressure. They do not isolate one root cause.
- k6 stops without a grace period to keep measurements inside the window.
  At the end of the passing confirmation the API logged four canceled
  requests as 500s. All four match proxy cancellations in the final second.
  The client measured zero failed responses in its completed-request window.
  Server counters include warmup and shutdown activity.

## Decisions for a staging trial

1. Separate k6 from the application. Use a realistic managed SQL topology,
   private Redis, comparable per-instance resources and an explicit aggregate
   connection budget. Validate the fallback alert reaches an operator.
2. Replay the same load at each replica count, vary the order, and include
   learners behind a common NAT and a mix of private and public profiles.
   Compare latency at matched throughput with fallback inactive.
3. Measure ranked page depth and pool waits before expanding the pools.
   If rank lookup dominates, test a smaller identity projection or a
   dedicated rank query against the same privacy and read-after-save checks.
   Keep completed personalized responses out of the cache.

## Method and limitations

Run date 2026-12-29 UTC. See the [reproduction steps](horizontal-scaling.md)
and [architecture diagram](../systems/horizontal-scaling.md). The 41 windows
below cover 1,208,612 completed requests. Each used 30 seconds of warmup.
Passing required p95 below 500 ms, p99 below 1 s, errors below 1% and
successful checks above 99%. These were single trials in sequence, with the
same four-CPU, 32 GiB host serving the generator, proxy, APIs, PostgreSQL 18
on tmpfs, CockroachDB v26.4.2 in memory, and Redis 8. Background work and
database history can affect the numbers. The first 1,750-learner confirmation
also overlapped a brief local report rendering. Timeouts continued for
several minutes afterward.

For context, a separate one-API baseline on `512f672` with 25 learners
served 657 requests with p95 23.6 ms, p99 42.4 ms and no errors. The branch
served 651 at p95 20.8 ms and p99 36.0 ms. The baseline used its original
pool defaults. A single small run cannot establish a speedup. The first
three one-API branch stages predate the expanded metrics. Subsequent
stages used the same instrumented application code as `589b444`. The
250-learner one-API run finished and recorded its summary and metrics
during a runner update that interrupted the wrapper's exit check.

## All measured windows

A run lasts three minutes and a soak lasts fifteen. Requests per second
count only the measured window. Results use unrounded values.

| Phase | APIs | Learners | Requests | Req/s | p95 ms | p99 ms | Errors | Checks passed | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| run | 1 | 1 | 26 | 0.1 | 26.6 | 26.9 | 0.0000% | 100.0000% | Pass |
| run | 1 | 10 | 263 | 1.5 | 31.9 | 64.8 | 0.0000% | 100.0000% | Pass |
| run | 1 | 25 | 651 | 3.6 | 20.8 | 36.0 | 0.0000% | 100.0000% | Pass |
| run | 1 | 50 | 1,287 | 7.2 | 86.1 | 238.9 | 0.0000% | 100.0000% | Pass |
| run | 1 | 100 | 2,604 | 14.5 | 32.6 | 77.3 | 0.0000% | 100.0000% | Pass |
| run | 1 | 250 | 6,462 | 35.9 | 27.8 | 57.6 | 0.0000% | 100.0000% | Pass |
| run | 1 | 500 | 12,990 | 72.2 | 26.8 | 49.5 | 0.0000% | 100.0000% | Pass |
| run | 1 | 1,000 | 26,015 | 144.5 | 43.0 | 74.5 | 0.0000% | 100.0000% | Pass |
| run | 1 | 1,500 | 38,909 | 216.2 | 68.8 | 148.7 | 0.0000% | 100.0000% | Pass |
| run | 1 | 1,750 | 45,345 | 251.9 | 227.2 | 871.9 | 0.0000% | 100.0000% | Pass |
| run | 1 | 1,875 | 46,656 | 259.2 | 1,672.7 | 4,089.5 | 0.7480% | 99.2520% | Miss |
| run | 1 | 2,000 | 46,257 | 257.0 | 4,255.6 | 5,001.6 | 3.8135% | 96.1865% | Miss |
| run | 2 | 1 | 26 | 0.1 | 43.4 | 53.8 | 0.0000% | 100.0000% | Pass |
| run | 2 | 10 | 255 | 1.4 | 27.6 | 40.9 | 0.0000% | 100.0000% | Pass |
| run | 2 | 25 | 650 | 3.6 | 25.4 | 52.7 | 0.0000% | 100.0000% | Pass |
| run | 2 | 50 | 1,303 | 7.2 | 23.6 | 44.3 | 0.0000% | 100.0000% | Pass |
| run | 2 | 100 | 2,614 | 14.5 | 24.3 | 49.4 | 0.0000% | 100.0000% | Pass |
| run | 2 | 250 | 6,540 | 36.3 | 25.9 | 41.6 | 0.0000% | 100.0000% | Pass |
| run | 2 | 500 | 12,984 | 72.1 | 25.6 | 43.1 | 0.0000% | 100.0000% | Pass |
| run | 2 | 1,000 | 25,870 | 143.7 | 43.2 | 73.7 | 0.0000% | 100.0000% | Pass |
| run | 2 | 1,125 | 29,056 | 161.4 | 135.2 | 283.7 | 0.0000% | 100.0000% | Pass |
| run | 2 | 1,187 | 30,407 | 168.9 | 338.1 | 1,239.2 | 0.0033% | 99.9967% | Miss |
| run | 2 | 1,250 | 31,704 | 176.1 | 471.2 | 1,468.2 | 0.0000% | 100.0000% | Miss |
| run | 2 | 1,500 | 37,017 | 205.7 | 2,347.7 | 4,317.8 | 0.6186% | 99.3814% | Miss |
| run | 2 | 2,000 | 42,129 | 234.1 | 5,001.6 | 5,010.0 | 13.2854% | 84.9178% | Miss |
| run | 4 | 1 | 26 | 0.1 | 56.1 | 61.5 | 0.0000% | 100.0000% | Pass |
| run | 4 | 10 | 266 | 1.5 | 72.2 | 374.0 | 0.0000% | 100.0000% | Pass |
| run | 4 | 25 | 647 | 3.6 | 45.9 | 89.0 | 0.0000% | 100.0000% | Pass |
| run | 4 | 50 | 1,306 | 7.3 | 75.4 | 138.4 | 0.0000% | 100.0000% | Pass |
| run | 4 | 100 | 2,590 | 14.4 | 29.4 | 57.6 | 0.0000% | 100.0000% | Pass |
| run | 4 | 250 | 6,475 | 36.0 | 30.4 | 51.2 | 0.0000% | 100.0000% | Pass |
| run | 4 | 500 | 13,000 | 72.2 | 30.3 | 51.9 | 0.0000% | 100.0000% | Pass |
| run | 4 | 1,000 | 25,907 | 143.9 | 80.8 | 226.2 | 0.0000% | 100.0000% | Pass |
| run | 4 | 1,062 | 25,609 | 142.3 | 4,921.8 | 5,006.3 | 4.8655% | 95.1306% | Miss |
| run | 4 | 1,125 | 27,679 | 153.8 | 2,923.8 | 5,000.5 | 1.2717% | 98.7283% | Miss |
| run | 4 | 1,250 | 29,849 | 165.8 | 3,178.9 | 5,000.6 | 1.3836% | 98.6164% | Miss |
| run | 4 | 1,500 | 35,215 | 195.6 | 4,914.0 | 5,003.7 | 4.9638% | 94.2666% | Miss |
| run | 4 | 2,000 | 43,523 | 241.8 | 5,000.4 | 5,003.0 | 6.7160% | 93.2472% | Miss |
| soak | 1 | 1,500 | 196,402 | 218.2 | 401.3 | 1,601.5 | 0.0509% | 99.9491% | Miss |
| soak | 1 | 1,750 | 203,105 | 225.7 | 5,000.4 | 5,004.0 | 6.6163% | 93.2089% | Miss |
| soak | 2 | 1,125 | 148,993 | 165.5 | 63.9 | 141.1 | 0.0000% | 100.0000% | Pass |
