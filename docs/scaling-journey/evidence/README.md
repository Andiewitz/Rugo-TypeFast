# Measurement record

The first two campaigns and the post-merge audit cover 71 gameplay windows.
Separate experiments vary one learner’s rank, the number of client addresses
or Helm configuration. All load came from synthetic accounts in disposable
stores. These files contain aggregate measurements and probe timings.
They exclude sessions, tokens, account identifiers and request bodies.

## Benchmark history

| Source | Coverage | Reference |
| --- | --- | --- |
| [first-campaign.csv](first-campaign.csv) | 41 windows, 1,208,612 completed HTTP requests | [PR #64 results](../../tests-docs/horizontal-scaling-results.md) |
| [throughput.csv](throughput.csv) | 25 windows, 2,587,358 completed HTTP requests | [PR #65 results](../../tests-docs/scaling-throughput-results.md) |
| [pool-comparison.csv](pool-comparison.csv) | Four 1,250-learner windows and one 500-learner control | [Post-merge audit](../05-where-it-breaks.md) |
| [readiness.csv](readiness.csv) | 150 paired observations across those five windows | [Readiness handler](../../../services/user/internal/httpapi/server.go) |
| [ranking.csv](ranking.csv) | 23 individual board requests | [League implementation](../../../services/user/internal/league/service.go) |
| [classroom.csv](classroom.csv) | Two synchronized bursts of 30 first attempts | [Completion and account policies](../../../services/user/internal/httpapi/ratelimit.go) |
| [helm-budgets.csv](helm-budgets.csv) | Eight valid renders and eight expected rejections | [Budget calculation](../../../deploy/rugo/templates/services.yaml) |

The data retains the column names of each campaign. Empty fields indicate
missing instrumentation. A zero is an observed value. Time suffixes use
milliseconds or seconds. Percentage fields use 0–100. The first two exports
are ordered by phase, replica count and learner count, independent of run order.

### First and optimized campaigns

The [lab runbook](../../tests-docs/horizontal-scaling.md) describes the
dedicated Docker engine, disposable store markers, synthetic fixtures and
cleanup. The [capacity runner](../../../tests/scale/capacity.py) evaluates
unrounded k6 metrics. Its companion [exporter](../../../tests/scale/report.py)
combines client samples with per-process counters. The archived exports
include additional derived fields from the original analyses.

- `run` covers 180 measured seconds and `soak` covers 900. Both follow
  30 seconds of warmup. `rps` divides measured responses by window length.
  Gameplay checks validate response contents as well as status.
- The first campaign used a baseline at `512f672`. Early stages predate
  the full counters. Later stages used the instrumented code from `589b444`.
  PR #65 compared a fresh run at `3e26a18` with the optimized build at
  `1167523`. That extra baseline is in the matched comparison in the
  results document, outside the 25 optimized windows.
- `board_ms`, `save_ms`, `progress_ms` and `course_ms` are mean handler
  durations. Server counters include warmup and shutdown work. A joined
  page counts a caller sharing an existing batch. A page read counts
  a started batch, independent of rows returned.
- Wait sums concurrent callers. `fallback` counts limiter decisions, which
  can exceed requests. `api_peak_mib` sums the sampled peak resident memory
  of each API. Those peaks need not have occurred at the same instant.
- `cpu_cores` and `cr_cores` estimate average CPU usage of the group and
  CockroachDB. `throttled_pct` measures scheduling periods subject to the
  CPU quota. This differs from guest CPU steal in the later audit.

### Audit at e0d7a3d

The audit used additional one-off probes around the same gameplay script.
The stock lab command alone will not recreate these extra measurements.

| Setting | Audit procedure |
| --- | --- |
| Processes | Build from the merged revision. Run two monoliths behind the Go proxy. No pod limits, TLS, HPA or gateway retries. |
| Pools | Use the same cap on both databases on each process. Test 2, 6, 6 and 2 in order, then 2 for the control. Set `REPLICA_COUNT=7` throughout for the peak fallback divisor. |
| Probe sampling | Start both requests concurrently every three seconds with a three-second client deadline. Keep samples with elapsed time at least 30 and below 120 seconds relative to generator launch. The probe clock can differ slightly from k6 setup. |
| Classification | Join on `stage`. Count a double failure only when both codes equal 503 in the same row. A zero code would mean transport failure. Count consecutive pairs within each stage separately. |
| Host | Estimate `steal_pct` from the change in Linux guest CPU steal ticks divided by the total change across the first eight CPU counters between included endpoints. Per-API millicores approximate process lifetime CPU over 120 seconds. |

For ranking, the viewer cleared one level. Populate the other profiles in
PostgreSQL and put the same account IDs in the current UTC day’s learning
scores with two lessons each. Increase that set from 1,000 to 10,000,
50,000 and 100,000. Refresh PostgreSQL statistics at each size. Issue five
sequential requests per size at least 250 ms apart. Then make all higher
profiles private, disable their opt-in, refresh statistics and issue three
more requests. The page count is the change in the summed read counter
across the two APIs. The probe used a 30-second timeout and verified rank
and entry count. Medians use the middle sample after sorting each group.

For the classroom, launch 30 concurrent saves on separate authenticated
accounts, using one client address at the proxy. Repeat on a fresh group
with 30 addresses. Each save used level `c1l1`, two stars, 26 seconds,
35 WPM and a fresh completion ID. Measure the elapsed time of the whole
burst. No browser retries are included.

For Helm, use equal maximum replica settings across roles. In split mode,
add the course pool only to learning. The `api_pods` column is the ceiling.
Each case rendered at its computed minimum and failed after reducing only
the learning allowance by one. These checks exercised local rendering.
They issued no SQL and provisioned no machines.

## Lesson save experiments

[Chapter 7](../07-protecting-saves.md) follows the post-merge audit on
the same single-node lab configuration. The host had a four-CPU quota and
32 GiB memory limit. All seven windows used two APIs, each with two
connections per store, and a fallback divisor of seven. The first six
used 1,250 public learners. The last used 500. This series adds 210 probe
pairs. Each window had 30 seconds of warmup and 90 measured seconds.

| Stage | Build | Change under test |
| --- | --- | --- |
| base | `14454a0` | Rebuilt after PR #67 |
| guard | `cdeb5d4` | Guard totals and pages, 200 ms checkout budget |
| control | `03d9094` | Guard score pages only, two-second checkout budget |
| piped | `20249aa` | Send transaction boundaries in the two save batches |
| joined | `9fd8d98` | Keep identical pages joinable while waiting for a connection |
| standing | `9c2fb53` | Personal standing request, revised classroom guards |
| final500 | `9c2fb53` | Repeat the standing workload at lower concurrency |

- [Requests](requests.csv) combines measured k6 results and API counters.
  `board_429` counts league responses across the API lifetime, including
  warmup. `normal_denied` is a rate limiter decision count. A busy SQL
  checkout can return 429 even when no rate limiter denied a request.
- [Leases](leases.csv) sums the count and elapsed seconds for each
  operation, phase and result across processes. Mean milliseconds equal
  1,000 times seconds divided by count, before rounding. The baseline
  predates instrumentation. Canceled work at generator shutdown can
  appear here even in a window with zero measured HTTP failures.
- [Probe pairs](pairs.csv) uses the audit timing and classification above.
  The [paired runner](../../../tests/scale/paired.py) automates the
  loopback check for subsequent runs. The original wrapper also sampled
  Linux CPU counters. Use the [runbook](../../tests-docs/horizontal-scaling.md#two-monolith-availability-check)
  to compare both league views with the current code.
- [Ranking repeat](ranking-repeat.csv) follows the same procedure as the
  first 23 ranking samples, using `cdeb5d4`. Page groups can include both
  a cursor query and a targeted query for a complete set of public IDs.
- [Classroom repeat](classroom-repeat.csv) uses 30 distinct sessions per
  burst. Compare `cdeb5d4` with `9c2fb53`. Each row measures first sends,
  excluding the later reads and any retry time.

There was a long pause between `piped` and `joined`. Test compilation and
the replica handoff check overlapped setup for `standing`, on separate
fixture databases sharing this host. Treat this series as diagnostic.
The paired runner counts any simultaneous non-200 responses as a missed
pair, including transport failures. The archived `both_503` column counts
only simultaneous HTTP 503s.

---

[Scaling Rugo](../README.md) · [← Protecting lesson saves](../07-protecting-saves.md)

## Fixed demand and deep rank comparisons

[Chapter 8](../08-capacity-under-fixed-demand.md) uses the same
two-process allowance as chapter 7. The merged application is `3c229ac`.
The grouped build is `5d926d4`. The wider page experiment adds `d3d92d8`.
The combined fixed-rate build adds strong profile measurements
as in `8fea870`. The final gameplay repeat includes the cancellation
bound from `cb299a6`.

- [Fixed arrivals](fixed-rate.csv) lists steps in execution order. The
  merged and grouped trials used individually selected rates. The combined
  build used the [search](../../../tests/scale/ceiling.py). Each stage
  starts with empty scores. Times are milliseconds. Error and validity
  columns are fractions. HTTP measurements exclude warmup. The ledger and
  lease counts include warmup. `result` lists failed gates. A dropped
  arrival can fail both the arrival and the scheduled-ID checks.
- The nominal count is rate times total seconds. Compare `offered` minus
  `started` to `missing`. k6 can report an additional dropped tick at
  the closing boundary. The grouped 50/s sample had 54 unstarted scheduled
  cycles and 55 reported drops. The generator discards any extra iteration
  before sending another clear. Any reported drop fails the stage. The generator selects measured
  cycles by iteration number. Drops during warmup can delay the first
  measured cycle. A failed run with drops therefore has a nominal window,
  and its timing percentiles cover the work that actually started.
- [Resource budgets](resource-budgets.csv) use the combined build only.
  The [exporter](../../../tests/scale/budget.py) summarizes both APIs'
  measured connection holds, including canceled work. Costs use finished
  cycles as the denominator. A failed window has no extrapolated rates.
  CPU includes the host's other work within the shared quota.
- [Deep ranks](deep-ranks.csv) follows the chapter 5 ranking procedure.
  The public tests use five samples at each depth per build and the
  private test uses three. Each group of measurements runs in order.
  The two runs reseed the fixtures. There is no concurrent gameplay.
- [Gameplay](gameplay-1500.csv) and [probe pairs](paired-1500.csv) use
  1,500 virtual learners, 30 s warmup and 90 s measured. The gameplay
  generator sleeps while typing and refreshes sessions. It does not
  schedule a fixed number of completions. Percentages here use 0–100.

One additional 40/s confirmation is excluded. A change to the shell
runner during that experiment prevented the end-of-run metrics export.
An independent reconciliation before the next stage matched all 4,800
scheduled completions. The complete repeat appears in the dataset.

The final fixed-rate control `workers384-42` repeats the 42/s confirmation
with 384 workers after the search. The fixed-rate and gameplay columns
`league_429` and `league_500` sum HTTP responses from both API processes
over their full lifetimes, including warmup. They can include requests
canceled as a gameplay window ends. The codes alone do not distinguish
account limits from an overloaded page queue.

[Gameplay lease timings](leases-1500.csv) include all recorded phases
from process startup to the end of each window. Strong profile timing
was introduced on the revised build. Mean wait uses successful acquisitions
and mean hold uses releases, each with its own denominator. The measured
HTTP percentages exclude the 30 seconds of warmup.
