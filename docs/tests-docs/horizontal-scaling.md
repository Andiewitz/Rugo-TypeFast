# Horizontal scaling lab

The lab uses local disposable stores. The production replica count and
provider configuration stay unchanged. Read the [audit](../plans/2026-12-29-horizontal-scaling.md)
before comparing deployments.

[First campaign](horizontal-scaling-results.md) · [Optimized build and rollout recommendation](scaling-throughput-results.md)

The Go job in CI runs the shell syntax check, Go ledger unit tests and
Python search and reporting tests. Load campaigns remain opt-in on
disposable hosts.

## Run

From the repository root on Linux, use Go as pinned in `go.work`, Python 3,
Docker Compose, curl, OpenSSL, flock, ps and k6 (tested with 1.4.2).
Use a dedicated local Docker engine. Reserve loopback ports 15532, 26557,
16389, 15800–15804 and 15901–15904. Use a fresh output directory outside
the repository per build and machine. The lab uses trust authentication
and synthetic sessions and belongs on a private development host.

```bash
export LAB="$(mktemp -d)"
tests/scale/prepare.sh "$LAB"
export API_BIN="$LAB/api" PROXY_BIN="$LAB/proxy"

# Single stage with two APIs and 25 learners
tests/scale/lab.sh "$LAB/sanity" 2 25

# Full search and confirmation, often several hours
python3 -Bu tests/scale/capacity.py "$LAB"

# After testing, remove only the dedicated stores
docker compose -f tests/scale/compose.yaml down -v
```

Preparation creates markers inside the Compose containers, applies PostgreSQL
migrations and loads the published course into CockroachDB. Before every
stage the proxy verifies both database addresses and markers, then truncates
fixture users and learner progress. The scripts generate ephemeral shared
keys and discard refresh credentials on exit. Treat all lab files as
private. Remove leftover fixtures after a forced termination.

Rerun the same Python command to resume completed stages. Set `MAX_VUS`
to bound demand on smaller machines. For a repeat experiment set `START_VUS`
to begin at a known load. A failure on the first stage still searches lower.
Use a fresh output directory for every candidate binary. Export the recorded
results and database pressure with `python3 -B tests/scale/report.py "$LAB"`
after the campaign finishes. A ceiling reached without a failure is
a lower bound on capacity. Use `python3 -B -m unittest discover -s tests/scale`
to test the search without traffic. Never direct these scripts at a deployed
service. Redis failures, revocations and shared throttling have their own
[replica checks](user-service.md#replica-checks).

## What the run measures

- The proxy routes each HTTP request round robin to 1, 2 or 4 Go processes.
  Each learner has a distinct simulated IP, public profile and valid session.
  The proxy replaces incoming forwarding headers. API listeners are loopback
  only. The aggregate budget is 12 connections to each SQL store across all APIs.
- k6 spreads starts across a 30-second warmup. Each learner fetches a
  randomized first lesson, types for 22–30 seconds, posts a unique completion,
  reads progress and daily rank, then pauses four seconds. Profile reads run
  every third cycle and token refresh every tenth, starting on cycle one.
  The same level is replayed. First-clear XP should accrue once.
  The default reads the full board for historical comparisons. Run with
  `LEAGUE_VIEW=standing` to model the result screen, which also checks that
  the entries array is empty. Compare runs with the same `leagueView` value.
- The measured interval is 180 seconds per stage. Each request finishing in
  the window contributes to latency, status and correctness. Checks include
  saved lesson counts, XP, rank, profile identity and refresh. The test checks
  for a positive rank. Concurrent ranks can change across page reads.
  SQL storage tests cover order and tie breaking separately.
- Pass when HTTP p95 is below 500 ms, p99 below 1 s, errors below 1% and
  successful gameplay checks above 99%. Each HTTP request has a five-second
  timeout. A k6 threshold miss returns 99. The runner treats a generator
  exception, empty result or incomplete command as a failed experiment.
- Test 1, 10, 25, 50, 100, 250, 500, 1,000, 2,000 and 5,000 learners up to
  a default ceiling of 10,000. Stop at the first miss per configuration.
  Bisect until the interval is at most 10% of the last pass or one learner.
  Try passing configurations in descending learner count until one sustains
  900 measured seconds. Report the interval and the confirmation separately.
- Each output folder contains `result.json`, `resources.log`, process logs
  and one metrics file per API. The k6 summary excludes warmup. Prometheus
  counters and process samples include warmup. A pool wait is cumulative
  across callers, so it can exceed wall time. Use request counts and status
  labels alongside latency to detect a saturated generator or a fast rejection.

## Limits of the experiment

The generator, databases, proxy and APIs compete for one host. The test
measures a closed workload with thinking time, no WAN, no TLS, no browser
rendering and a warm course. In-memory single-node databases do not model
managed storage, cross-region writes or failover. Shared classroom networks,
anonymous traffic, sign-up bursts and outgoing email are separate workloads.
Rerun on isolated staging hardware before buying capacity.

## Two-monolith availability check

After preparation and before cleanup, use two fresh folders to compare
the full board with the lesson result. The paired runner targets only
the two local API listeners. It reuses the same store markers, fixture
setup, synthetic sessions and lock as the regular lab.

```bash
python3 -B tests/scale/paired.py "$LAB/board" --learners 1250
python3 -B tests/scale/paired.py "$LAB/standing" --learners 1250 --view standing
```

Each API uses two connections per database. A fallback divisor of seven
accounts for deployment overlap. There are still only two API processes.
After 30 seconds of warmup, k6 measures 90 seconds. The runner samples
both readiness endpoints together every three seconds and saves
`pairs.csv`. A status of zero means no HTTP response. A 503 means the
handler answered unavailable. Exit 99 means a missed gameplay threshold
or a pair with neither API available. Inspect individual misses as well.

The separate Go integration test `TestReplicaHandoff` discards the response
after API A completes a lesson. It retries the same ID on B and verifies
attempt count, clears, XP, lesson count and seconds in CockroachDB. It
requires the integration databases and Redis described in the test harness.

## Fixed arrivals and durable results

With the same prepared binaries, schedule 30 cycles per second across 900
accounts. Use a fresh directory. Keep the entire stage within one UTC day.

```bash
LAB_LAYOUT=monolith WARMUP=10 SECONDS_RUN=30 CYCLES_PER_SECOND=30 \
  tests/scale/lab.sh "$LAB/fixed-30" 2 900
```

Each cycle uses a pre-issued session to fetch a lesson, save a clear, fetch
progress and read personal standing. Every third cycle adds the profile.
Accounts rotate every 30 seconds. The virtual users issue requests without
typing delays. The older gameplay test still covers refresh and think time.

Each route and the aggregate must stay below 500 ms p95, 1 s p99 and 1%
invalid responses. Any missed arrival fails the stage. The generator caps
concurrency at 384 workers. If workers run out, examine dropped iterations
and CPU before blaming the API. The lab checks every scheduled completion
ID including warmup against its expected account, then compares the stored
attempts with clears, time, daily awards and activity. Missing includes
unsent arrivals. The summary in `ledger.json` contains only counts.
Exit 99 means a threshold or reconciliation failed. Other failures invalidate
the experiment. Never publish the session file or raw logs.

### Search the fixed-rate boundary

```bash
python3 -B tests/scale/ceiling.py "$LAB/search" --rates 20 30 40 50 60 --resolution 2 --confirm 180
```

A short step has 10 s warmup and 30 s measured by default. The search
stops at the first failure, halves the interval to within two cycles/s
and tries passing candidates in descending order with a longer window
and 30 s warmup. Both replicas must answer every readiness sample with
200. Each step gets new processes and fixtures. See `stages.csv` for the
observed range. Repeat with a fresh directory to measure variability.
If all requested steps passed, the fastest one is a lower bound. A run
with no confirmed candidate exits 99. Interrupted or invalid stages abort
the campaign. The search assumes an approximate boundary and cannot
establish a theoretical maximum on a shared host.

### Estimate resource limits

Run `python3 -B tests/scale/budget.py "$LAB/search"` after a fixed-rate
campaign. It requires the six instrumented operations on each process.
It sums measured learning connection time including retries, probes and
cancellations, excludes time spent waiting for a connection and divides
by finished cycles including warmup. For passing windows the two estimates
in cycles/s assume constant per-cycle costs and the same traffic mix.

- `pooled_bound` divides the four available slots by seconds held per cycle.
- `busier_bound` divides two slots by the larger process contribution per
  cycle. Routing, locks, unmeasured work and latency limits can lower it.
- With a finite Linux cgroup v2 quota, `cpu_pct` measures total use of that
  allocation across the approximate k6 window. It includes other processes
  in that cgroup. `throttled_period_pct` is the share of accounting periods
  where throttling occurred. Neither measures time lost to CPU contention
  outside the guest. Missing CPU values indicate unavailable counters.
- `cpu_projection` divides the passing arrival rate by the fraction of CPU
  consumed. This assumes proportional CPU demand, includes the generator
  when it shares the quota, and ignores any increase in work under load.
  It indicates where to retest with a dedicated generator.

### Check whether the generator ran out of workers

By default k6 allocates three workers per cycle/s, with a minimum of 32
and maximum of 384. To repeat an overloaded step with more headroom,
hold the rate, accounts, API binary and stores constant. Run the two
commands sequentially and keep the runner files unchanged during a stage.

```bash
for workers in 126 384; do
  LAB_LAYOUT=monolith WARMUP=30 SECONDS_RUN=90 CYCLES_PER_SECOND=42 \
    FIXED_WORKERS="$workers" tests/scale/lab.sh "$LAB/workers-$workers" 2 1260
done
```

These single stages check responses and the ledger. To include paired
readiness measurements, set `FIXED_WORKERS` on a fresh search instead.
Extra workers also consume CPU and memory. Compare missed starts, p95,
p99 and database holds together before changing the server budget.
