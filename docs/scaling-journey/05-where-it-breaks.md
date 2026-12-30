# 5 · Three things the passing tests missed

30 December 2026 · [Merged revision e0d7a3d](https://github.com/Andiewitz/Rugo-TypeFast/commit/e0d7a3d253f76df45ee067a0fd3438d0e5b57dcb) · [Measurements and methods](evidence/README.md)

The failure drill took one pod away while the other was healthy. The load
lab assigned every learner a separate network address. Everyone opted into
the league. Each choice simplified a test. Each also removed a failure
mode a real group of learners could encounter.

## Both processes stayed up and failed readiness together

The successful two-process test in PR #65 had allowed six connections to
each database per API. The Kubernetes monolith uses two. To see what that
difference meant, we rebuilt the merged code and ran two Go processes with
each setting, reversing the order on the second pair.

Both APIs received the same gameplay traffic through a local proxy. Every
three seconds, two independent probes called their private `/readyz` endpoints
concurrently. Each run had 30 seconds of warmup and 90 measured seconds.
The last run lowered the load to 500 learners.

| Run in order | Learners | Pool per store per API | Req/s | p95 / p99 in ms | HTTP errors | Both probes 503 | CPU steal |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chart1 | 1,250 | 2 | 144.91 | 5,002 / 5,007 | 13.694% | 14/30 | 46.9% |
| wide1 | 1,250 | 6 | 168.97 | 1,988 / 3,230 | 0.079% | 0/30 | 46.9% |
| wide2 | 1,250 | 6 | 169.60 | 1,730 / 2,888 | 0% | 0/30 | 43.9% |
| chart2 | 1,250 | 2 | 155.43 | 5,001 / 5,005 | 8.221% | 7/30 | 45.0% |
| control | 500 | 2 | 71.53 | 141 / 264 | 0% | 0/30 | 33.4% |

![Paired readiness samples showing 14 and 7 double failures in the smaller pools and none in the larger pools](readiness.svg)

With smaller pools at 1,250 learners, both APIs returned 503 together
in **21 of 60 paired samples**. The longest streak was nine consecutive
pairs. The [actual readiness handler](../../services/user/internal/httpapi/server.go)
checks both databases within a shared two-second deadline. In the chart,
two consecutive failures can remove a pod from the ready set.

The proxy deliberately continued sending traffic to both processes.
There was no Kubernetes control loop, service discovery, NGINX or actual
endpoint removal in this test. The streak shows a risk of losing every
ready backend. It cannot establish how long an outage would last.

### What was waiting?

| Run | Learning pool wait | Identity pool wait | Mean save | Mean league | Mean lesson |
| --- | ---: | ---: | ---: | ---: | ---: |
| chart1 | 22,438 s | 4.0 s | 2,044 ms | 3,713 ms | 6.7 ms |
| wide1 | 5,255 s | 6.9 s | 497 ms | 1,075 ms | 7.8 ms |
| wide2 | 4,551 s | 0.4 s | 409 ms | 889 ms | 6.8 ms |
| chart2 | 16,463 s | 2.4 s | 1,274 ms | 2,659 ms | 5.6 ms |
| control | 30 s | 0.4 s | 59 ms | 73 ms | 5.2 ms |

The learning pool serves writes, score pages, progress snapshots and
readiness. Work queued there while the warm lesson endpoint stayed fast.
The first run accumulated over 22,000 seconds of wait across callers.
That is consistent with severe contention. The counters do not identify
which operation held a connection at any particular instant.

Wider pools avoided double failures here. **All four 1,250-learner runs
missed the latency targets.** The 500-learner control passed all checks
across 6,438 requests. The VM lost 44–47% of reported CPU time to the
hypervisor in the heavier trials. One wide run also overlapped Helm checks.
The control had lower CPU steal. The earlier 15-minute pass used another
run of the host and different fallback settings. These data cannot prove
a regression, a safe production size or that buying connections alone works.

[Window counters](evidence/pool-comparison.csv) · [Every paired probe](evidence/readiness.csv)

## Thirty learners shared one address

A classroom can look like a single client to an IP limiter. We issued two
bursts of 30 first-time saves through the same pair of APIs. Both groups
had distinct signed-in accounts with valid, unique completion IDs.

| Network | Accepted | HTTP 429 | Other failures | Burst elapsed |
| --- | ---: | ---: | ---: | ---: |
| One shared address | 10 | 20 | 0 | 463 ms |
| Thirty separate addresses | 30 | 0 | 0 | 324 ms |

The [completion route](../../services/user/internal/httpapi/server.go)
allows ten saves immediately and refills one slot every two seconds per
address. The shared IP check runs before the per-account check. At one
save per learner every 30 seconds, the long-run allowance is 15 saves
in that interval. Even a smaller group can exceed the immediate burst.

Adding another API leaves a shared Redis limit unchanged. The client queues
429 retries. We measured only the first attempt, so the experiment gives
no final delivery time and no evidence of lost progress.

[Classroom observations](evidence/classroom.csv)

## The first-place learner waited the longest

We separated daily participation from concurrent use. One signed-in learner
had completed one lesson. We inserted higher scores with two lessons each
and matching profiles. The learner requested the board alone. Every request
verified the returned rank and number of public entries.

| Higher scores | Higher profiles | Viewer rank | Entries | Score pages | Median | Observed range |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1,000 | Public, opted in | 1,001 | 20 | 3 | 44 ms | 25–71 ms |
| 10,000 | Public, opted in | 10,001 | 20 | 14 | 132 ms | 121–154 ms |
| 50,000 | Public, opted in | 50,001 | 20 | 66 | 894 ms | 663–1,217 ms |
| 100,000 | Public, opted in | 100,001 | 20 | 132 | 1,762 ms | 1,495–2,223 ms |
| 100,000 | Private | 1 | 1 | 782 | 5,598 ms | 5,583–6,900 ms |

The last two rows used the same ordered scores. Only the higher profiles’
eligibility changed. With everyone public, the first 128 scores fill the
top 20. Each subsequent rank-only page carries up to 768 scores. Finding
the viewer takes `1 + ceil((100001 − 128) / 768) = 132` pages.

With all higher profiles private, the visible list never fills. Every page
still requests the display projection, so the scan takes
`ceil(100001 / 128) = 782` pages. A nonempty page normally requires one
score query and one eligibility query. The number of names returned gives
almost no indication of the work done.

New profiles default to private. The all-private case is an extreme test.
Actual participation will vary. All three private samples exceeded the
four-second read timeout configured for the highly available gateway.
The requests bypassed that gateway and finished successfully. Whether
a retry would duplicate costly work needs an end-to-end test.

An index makes each page efficient. The number of pages can still grow
linearly with the day’s scorers. If independent lookups and scores both
double, rows processed can approach four times the original volume.
Sharing overlapping calls on a single API helps only when their page
keys and timing match.

[All 23 samples](evidence/ranking.csv) · [Page grouping](../../services/user/internal/league/pages.go) · [Eligibility queries](../../services/user/internal/storage/postgres/profiles.go)

---

[Scaling Rugo](README.md) · [← Deployment and recovery](04-deployment-and-recovery.md) · [Next decisions →](06-next-decisions.md)
