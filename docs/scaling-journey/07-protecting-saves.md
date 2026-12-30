# 7 · Keeping lessons available when standings are expensive

30 December 2026 · [PR #68](https://github.com/Andiewitz/Rugo-TypeFast/pull/68) · [Measurements](evidence/README.md#lesson-save-experiments)

A leaderboard request spent **896 ms waiting for permission to get in
line** for a database connection. Once it had one, it spent **19 ms**
reading scores. Those averages came from our second attempt to protect
lesson saves. The protection had created a new bottleneck.

The first design put a limit on database work. The change that made the
largest difference in these short tests was deciding when two learners
could still share that work.

## A queue in front of a queue

We kept the Kubernetes monolith's allowance of two learning connections
per process. A full board can request many pages, while a save needs one
connection per transaction attempt. If two expensive reads hold both slots,
a learner who just finished a lesson has to wait.

The original pool metric added together time spent waiting across all
callers. We added [measurements by operation](../systems/observability.md#where-learning-requests-wait)
for three distinct periods.

| Period | What ends it |
| --- | --- |
| Admission | The process allows a score page to compete for a connection, or refuses it. |
| Acquisition | The pool supplies a connection, the caller leaves or the wait expires. |
| Hold | The operation releases the connection, including transaction cleanup. |

In the first experiment we let only one league operation at a time compete
for a connection on each process. After 200 ms an overloaded request
returned HTTP 429. This also delayed the cheap lookup of the learner's own
daily totals. There were 2,577 league refusals across the two API counter
snapshots. The request latency headline improved while the experience got
worse.

We took personal totals out of that queue and increased the checkout
budget for score pages to two seconds. We still saw 2,170 refusals. The
metrics showed the same page accumulating multiple independent requests
while an earlier copy waited for SQL. Each copy consumed a place in the
queue. The API had closed its group of readers as soon as the timer fired.

## The moment a score becomes observable

Suppose Ava asks for the first page. While her request waits, Ben saves
a lesson and asks for the same page. If the score query has yet to start,
one strong read can serve both. If it has already started, Ben needs a
new query even when Ava's response is still in flight.

```mermaid
sequenceDiagram
    participant A as Ava
    participant Q as Pending page
    participant DB as Learning database
    participant B as Ben
    A->>Q: Request the first page
    Q->>DB: Wait for a connection
    B->>DB: Save a lesson
    DB-->>B: Commit confirmed
    B->>Q: Join the same pending page
    DB-->>Q: Connection available
    Q->>Q: Close the group
    Q->>DB: Read current scores
    DB-->>Q: Ordered rows
    Q->>Q: Check current profile consent
    Q-->>A: Visible scores
    Q-->>B: Visible scores including the new save
```

The [queue](../../services/user/internal/league/pages.go) keys a pending
read by UTC day, all four cursor fields and projection. A callback closes
the group immediately before the database query. A timeout also removes
the group. If everyone leaves, a queued or running query is canceled.
One learner leaving cannot cancel another's result. A later reader never
reuses a completed page.

Each API limits simultaneous page checkouts to one less than its pool
size, with a minimum of one. Each slot has 16 waiting places. This leaves
room for other operations on a two-connection pool. It cannot guarantee a
free connection for saves, particularly with just one connection.

## When one name costs 782 pages

The [previous audit](05-where-it-breaks.md) put 100,000 scores ahead of
one public learner and then made all those profiles private. A full board
looked for 20 eligible names until it exhausted the score index.

Now, if the first full page has fewer than 20 eligible scores, we ask
PostgreSQL for up to 129 eligible IDs using a partial index. A result of
128 or fewer is the entire public population. CockroachDB can read just
those players' scores for the day in ranking order. We check consent again
before exposing a name or counting the rank. At 129 the set might be
incomplete, so the original cursor scan continues.

| 100,000 higher scores | Earlier median | New median | New page groups | Verified result |
| --- | ---: | ---: | ---: | --- |
| All public | 1.76 s | 1.82 s | 132 | Rank 100,001 and 20 entries |
| All private | 5.60 s | 51 ms | 1 | Rank 1 and one entry |

One group can run multiple queries. The private case used an initial
score page and a second targeted score read, plus identity checks.
The number of groups fell from 782 to one. The public result illustrates
the remaining cost. Even an inactive population of 129 public accounts
can defeat this shortcut. A durable rank index would need to account for
withdrawals, replayed events and scores that have just committed.

The lesson result now [requests only personal standing](../systems/user-service.md#daily-league).
Learners with private profiles, no opt-in or no score skip the page scan.
Others need only membership IDs, without the display fields. The Leagues
page still fetches the full board. A delayed rank leaves the confirmed
lesson visible, with no extra submission.

## A transaction can still fail after a row comes back

The original save sent two groups of SQL statements with separate calls
to begin and commit. We moved those boundaries into the two groups. In
consecutive windows the mean hold time for a released save fell from
59.2 to 49.3 ms. Host conditions varied. This change alone still missed
the gameplay thresholds.

The [late failure test](../../services/user/internal/storage/cockroach/completion_batch_test.go)
forces the daily seconds counter to overflow after the level update.
The API must return no award. The attempt, level and activity day must
all roll back. After the fixture is repaired, the same ID earns its
first clear and a replay across midnight earns nothing.

In a separate [handoff test](../../tests/int/user/replicas_test.go), API A
completed a real save but the client connection closed before it received
a response. The client repeated the ID on API B. The database held one
attempt, one clear, one daily lesson, 20 XP and 26 seconds.

A cold-start failure exposed a different timing issue. A follower reading
five seconds in the past could miss a newly published course. The API now
checks a missing edition or lesson once with a strong read before returning
404. Existing published content retains its normal cache policy.

## Thirty learners behind one address

The original network guard rejected 20 of 30 simultaneous saves before
it saw the verified account. We separated the cost of verifying a token
from the cost of writing a lesson. The [new policy](../systems/horizontal-scaling.md#simultaneous-classroom-saves)
allows a burst of 80 requests before authentication and 40 authorized
saves per address. The existing account limit of ten saves remains.
Standing reads have a separate address burst of 40.

All 30 saves succeeded on one address in the repeat, as did all 30 on
distinct addresses. The shared test took 335 ms. This result assumes
healthy Redis. With a fallback divisor of seven, each process allows
five immediate verified writes per address. A synchronized class can
still see retries during an outage.

## The comparison that matters

Two local Go APIs, two connections per store per API, 30 seconds of
warmup and 90 measured seconds. Every refused league request counts as
an HTTP error. Paired probes checked both APIs every three seconds.

| Run in order | Learners | p95 / p99 in ms | HTTP errors | Both probes 503 | CPU steal |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline after #67 | 1,250 | 2,502 / 3,912 | 0.201% | 0/30 | 41.5% |
| Limit totals and pages | 1,250 | 2,023 / 2,375 | 17.122% | 1/30 | 48.3% |
| Limit pages alone | 1,250 | 3,042 / 3,772 | 15.194% | 1/30 | 47.4% |
| Batch transaction boundaries | 1,250 | 2,561 / 3,539 | 13.431% | 0/30 | 47.6% |
| Group readers until SQL starts | 1,250 | 315 / 618 | 0% | 0/30 | 40.8% |
| Result screen with classroom limits | 1,250 | 459 / 716 | 0% | 0/30 | 41.9% |
| Result screen at lower load | 500 | 82 / 145 | 0% | 0/30 | 24.6% |

The last full-board window completed 16,102 requests. The result-screen
window completed 15,976. Both passed all gameplay checks and both APIs
answered every sampled probe. The result-screen run used fewer page groups
but had higher latency. All simulated accounts were public. The test
missed the benefit of skipping rank scans for private accounts.

The VM shared a four-CPU quota across the databases, APIs and generator.
CPU steal varied substantially, and the last full-board test followed a
long pause. Comparing the two passing runs also changes the address
limits and adds an extra limiter check on writes. Neither comparison
isolates a causal percentage gain. The result-screen p95 was only 41 ms
inside the target. Short windows cannot establish sustained capacity or
survival after a worker loss.

The next decision depends on the [staging experiment](06-next-decisions.md#proposed-staging-experiment).
Measure fixed arrival rates with durable stores, mixed privacy settings,
realistic account histories and a separate load generator. Repeat through
a rollout and a failure. The original thresholds and reconciliation
checks still apply.

---

[Scaling Rugo](README.md) · [← Original proposals](06-next-decisions.md) · [Measurement record →](evidence/README.md)
