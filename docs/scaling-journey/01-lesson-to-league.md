# 1 · What happens when a learner finishes a lesson?

A learner clears their first level. The server records it, but the response
never reaches the browser. A retry lands on another copy of the API. Then
the learner opens the league table. They should see one lesson, 20 XP and
a current rank if they chose to participate.

That sequence set the requirements for scaling Rugo. Routing requests to
different machines is useful only if they agree on what just happened.

## The data split came first

Rugo teaches typing in ten-round lessons. The browser can run a lesson
locally. A signed-in learner also expects their history to follow them
between devices. Earlier versions kept progress on the device and in
PostgreSQL. Moving the learning records to CockroachDB gave the application
two sources of authority with a shared account ID.

| Question | Owner | Why the boundary matters |
| --- | --- | --- |
| Who is signed in, and is this account still allowed? | PostgreSQL and the identity service | A token can still be within its lifetime after suspension. |
| Can this name appear in the league? | Profile in PostgreSQL | A score alone never grants permission to publish a name. |
| Which course did they play, and did the attempt count? | Learning records in CockroachDB | The attempt, level, daily totals and activity must agree after a retry. |
| What rank should the learner see? | League in the Go API | It combines scores with current visibility across both databases. |
| What if the browser lost the response? | The account’s pending queue | It can resend the same completion ID after reconnecting. |

The [original migration record](../plans/2026-12-15-cockroachdb-course-progress.md)
captures a useful distinction between two kinds of concurrency. In a
[single-node experiment](https://github.com/Andiewitz/Rugo-TypeFast/pull/37),
20 simultaneous copies of **one** attempt produced one clear and 20 XP.
Ten **distinct** attempts racing on the same new level produced ten clears
and still only 20 XP. The second case required ten transaction retries.

A unique key on `(user_id, completion_id)` handles the first case. The
second also requires a consistent decision about who cleared the level
first. CockroachDB can reject a conflicting serializable transaction with
SQLSTATE `40001`. The service retries the transaction, including the
first-clear decision. Repeating only its final update would preserve a
decision made against an obsolete view of the data.

The rollout separated [course data](https://github.com/Andiewitz/Rugo-TypeFast/pull/38),
[progress storage](https://github.com/Andiewitz/Rugo-TypeFast/pull/39),
[client synchronization](https://github.com/Andiewitz/Rugo-TypeFast/pull/40)
and [import](https://github.com/Andiewitz/Rugo-TypeFast/pull/41).
The server importer copies exact values so a rerun cannot add history twice.
Device imports merge best records and dates. The request path now uses
CockroachDB for learning. [Follower reads](https://github.com/Andiewitz/Rugo-TypeFast/pull/42)
allow selected public data to lag briefly. A learner reading their own
progress after saving needs a strong read.

## How a correctness fix made rank expensive

[PR #50](https://github.com/Andiewitz/Rugo-TypeFast/pull/50) added a daily
competition. Each UTC day has its own scores. More lessons win, then higher
best words per minute, then XP. Ascending account ID breaks remaining ties.
A new UTC date starts a new board without a reset job.

The API returns up to 20 public entries **and** the signed-in learner’s
own standing. A private learner can see their totals without appearing in
the ranking. A public profile still needs a separate opt-in.

The early implementation considered only the first 500 scores. Imagine 520
people ahead of the viewer whose profiles are ineligible. The viewer might
actually rank first. [PR #60](https://github.com/Andiewitz/Rugo-TypeFast/pull/60)
removed the cutoff and added a regression case with those 520 scores.

The [score query](../../services/user/internal/storage/cockroach/progress.go)
continues from the last score and ID, preserving the mixed sort directions.
The [league service](../../services/user/internal/league/service.go) filters
each page against PostgreSQL, counts eligible people, and keeps going until
it can answer both questions or runs out of rows. That fixes the omission.
It also means a response with 20 names can require reading every score.

Showing movement on the [lesson result](../../client/app/src/pages/LearnPage.tsx)
made the cost relevant to everyone who completes a signed-in lesson, even
if they never visit the league page.

## Service boundaries before extra processes

[PR #63](https://github.com/Andiewitz/Rugo-TypeFast/pull/63) kept one Go
deployment and narrowed the work each component owned.

- **Profile reads.** Profile asks Progress for one aggregate course record
  covering weekly and lifetime stats. If learning stats fail, the UI can
  still show identity and privacy controls. A read-only retry avoids replaying
  a profile edit. Showing zero would have told the learner their history was gone.
- **Progress imports.** A gap in device history cannot earn credit for a skipped
  level. The fastest attempt and highest star count can come from different
  plays. Both survive the merge.
- **Time boundaries.** League queries use the requested UTC day even across
  midnight. Local streaks can follow a different calendar.
- **Client ownership.** Account synchronization coordinates overlapping sends
  and shares the authentication outcome. Course loading validates the edition,
  key, position, rules and prompts together. An incompatible response falls
  back as a whole. Leaving a lesson cancels the request.

![How the browser, Go service and two databases handle a lesson](../systems/service-boundaries.svg)

The [storage tests](../../services/user/internal/storage/cockroach) joined
the HTTP tests in CI. They cover behavior that a UI test with fixture data
cannot verify, including ordering on ties and the effects of racing saves.

The next change could now be tested against a concrete contract. Save on
one process, replay on another, then withdraw from the board and check the
first process again.

---

[Scaling Rugo](README.md) · [Interchangeable APIs →](02-interchangeable-apis.md)
