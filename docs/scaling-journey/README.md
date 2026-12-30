# Scaling Rugo

Rugo is a typing app. After a signed-in learner finishes a lesson, Rugo
saves their progress and fetches their standing in the daily competition.
Showing that one number became one of the most expensive operations in
the application.

[What happens after a lesson](what-happens-after-a-lesson.md) follows one clear through a lost response, a ranking decision and the database connection budget.

In a local test, the median wait for the standings was **5.6 seconds in
first place** and **1.8 seconds in 100,001st place**. Both measurements
used the same scores and the same single active learner.

![The median board request took 1.76 seconds with public competitors and 5.60 seconds with private competitors](ranking.svg)

The difference was privacy. Rugo stores scores in CockroachDB and checks
consent in PostgreSQL. When all the higher scores were private, the API
kept looking for 20 people it could display. It checked 782 pages to
return one name. [How we measured it](05-where-it-breaks.md)

In the [follow-up experiment](07-protecting-saves.md), a complete lookup
of public opt-ins brought the private case down to **51 ms**. The public
case still took **1.82 seconds**. The same project exposed a second cost
when we tried to protect lesson saves. Our first queue refused more than
2,500 standings requests. We kept measuring until we understood why.

The [next experiment](08-capacity-under-fixed-demand.md) reduced that
public scan from 132 pages to 34. It also revealed a measurement problem.
At 45 scheduled lessons per second all 1,800 saves were present and the
overall request p95 was 384 ms. Personal standing alone took 573 ms at
p95. Measuring each route changed the release decision.

## What changed

Across the first three scaling pull requests, we kept one Go application as the
default deployment and made its processes interchangeable.
The work covered shared rate limits, idempotent saves, database access,
optional independent course delivery and recovery after a pod failure.

| Engineering question | Result |
| --- | --- |
| Can a learner safely retry a save on another API? | A cross-replica replay counted one clear and one XP award. The next read also respected a withdrawn profile. |
| Could we reduce latency without raising the SQL budget? | At 1,500 simulated learners on two APIs, p95 fell from 304 to 71 ms in a matched three-minute comparison. |
| Would another replica increase capacity? | The best 15-minute passes on a fixed host were 1,500 learners with one API and 1,250 with two. Four smaller pools increased contention. |
| Could traffic survive a crash? | A two-worker Kubernetes drill returned 119 of 120 expected responses. One course request was interrupted. |
| Can a whole class save at once? | On one shared address the first burst accepted 10 of 30 attempts. The revised policy accepted all 30 with Redis available. |
| What still fails? | High pressure can remove both replicas from service. Exact personal ranks still require deep reads on large public boards. |

**Scope.** The earlier application changes reached Railway. PR #68 merged into main. Chapters 7 and 8 report local tests. Terraform, Helm,
NGINX and an optional database index rewrite were prepared for an Oracle
deployment. The load measurements come from a shared lab machine and the
pod drills ran on disposable Kubernetes clusters. Production capacity and
Oracle failover remain unverified.

## The engineering record

| Chapter | Decision and evidence |
| --- | --- |
| [1 · From lesson to league](01-lesson-to-league.md) | Why a lost response, two racing clears and a privacy change require different guarantees |
| [2 · Interchangeable APIs](02-interchangeable-apis.md) | Which state stayed local and which needed Redis, database coordination or a client retry |
| [3 · Throughput on a fixed budget](03-throughput.md) | How the first bottleneck appeared, what changed in SQL, and three experiments we discarded |
| [4 · Deployment and recovery](04-deployment-and-recovery.md) | When to split the monolith, how the gateway handles failure and what the sharding rehearsal established |
| [5 · Where it breaks](05-where-it-breaks.md) | Paired readiness failures, a classroom behind one address and the cost of ranking private scores |
| [6 · Next decisions](06-next-decisions.md) | Proposed changes, failure budgets and the measurements needed before claiming higher capacity |
| [7 · Protecting lesson saves](07-protecting-saves.md) | Two failed queue designs, how the database read boundary changed the result, and the limits of the fix |
| [8 · Capacity under fixed demand](08-capacity-under-fixed-demand.md) | A missed arrival, a missing write and a slow response require different evidence. How CPU and SQL constrain the same workload |
| [Measurement record](evidence/README.md) | Gameplay windows, paired probes, rank timings, classroom bursts and connection budget checks |

## Revision history

| Merge | Change |
| --- | --- |
| [#63](https://github.com/Andiewitz/Rugo-TypeFast/pull/63) · `512f672` | Isolated progress synchronization, profile statistics and course loading |
| [#64](https://github.com/Andiewitz/Rugo-TypeFast/pull/64) · `3e26a18` | Added shared limits, worker coordination, metrics and the first load lab |
| [#65](https://github.com/Andiewitz/Rugo-TypeFast/pull/65) · `af20308` | Reduced database round trips and measured the tradeoffs |
| [#66](https://github.com/Andiewitz/Rugo-TypeFast/pull/66) · `e0d7a3d` | Added the optional Oracle deployment path and automated pod recovery tests |
| [#67](https://github.com/Andiewitz/Rugo-TypeFast/pull/67) · `14454a0` | Published the case history and the first 71 gameplay windows |
| [#68](https://github.com/Andiewitz/Rugo-TypeFast/pull/68) · `3c229ac` | Bounded score-page pressure, separated personal standing, and reduced the cost of ranking private boards |

This account covers work through 30 December 2026. Later targets appear
only as proposals. The [operating documentation](../systems/horizontal-scaling.md)
describes how to configure the application.
