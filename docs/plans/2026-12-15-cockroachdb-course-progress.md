# Plan: courses and progress in CockroachDB, server as the truth

- Status: draft
- Owner: engineering
- Created: 2026-12-15
- Target: course content and learning progress move from the browser and
  the PostgreSQL progress tables to CockroachDB. The browser becomes a
  cache. Identity stays on PostgreSQL for now.

## Terms used in this plan

- **Edition**: one published version of the whole course. Today the course
  is version 4 in `courseProgress.ts` (`COURSE_VERSION`). An edition is
  fixed once published. A new course shape is a new edition, not an edit.
- **Level key**: a stable text key for one level, for example `c1l3` (chapter
  1, level 3). The server already accepts only keys like this.
- **Completion**: one finished, passed level attempt that the client reports
  once, with its own `completion_id`.
- **Range**: a shard-like chunk of a table. CockroachDB stores each table as
  ranges across nodes. Row order in the primary key decides which range a
  row lands in.
- **Leaseholder**: the one replica of a range that serves strong reads and
  writes. Other replicas are followers.
- **Follower read**: a read served from a nearby follower replica. It may lag
  the latest committed write by a short time. CockroachDB calls this a stale
  read and runs it with `AS OF SYSTEM TIME`.
- **Source of truth**: the one place that decides what is correct when two
  copies disagree. In this plan that place is CockroachDB, not localStorage.

## Problem

Progress has two homes today, and they disagree about which one is in charge:

1. **The browser is the source of truth.** `client/app/src/progress.ts` reads
   and writes one blob in localStorage under `rugo-progress`. It holds the
   completed count, stars per level, XP, best WPM, lesson and second totals,
   activity dates, and today's totals. `docs/systems/client-app.md` and
   `docs/systems/learning-path.md` both say local storage is the source of
   truth.
2. **The server keeps a copy.** `POST /v1/progress/completions` writes
   `progress_levels` and `progress_daily` in PostgreSQL. On sign-in the
   client fetches the server rows and merges them by taking the larger value
   per field (`progressMerge.ts`). The merge can only raise values, so a
   stale device can never lower a total — but neither side can ever say the
   other side is wrong.
3. **The course lives only in code.** `client/app/src/curriculum.ts` defines
   13 chapters with 5 drills each, plus the pass rules (`minWpm`,
   `maxMistakes`) computed from chapter difficulty. The round texts live in
   `client/app/src/components/lesson/content/` (three files: letters,
   language, Java) and are picked per attempt by `rounds.ts`. The server can
   only check that a level key looks like `c1l3` and sits inside a fixed
   bound (chapter 1–20, level 1–20 in `internal/progress/service.go`). It
   cannot know the real course. Changing a drill today means a client
   release, and the round banks are keyed by chapter title, so a rename
   breaks them loudly but only at runtime.
4. **Signed-out progress is a second-class citizen.** The server has an
   import path (`PUT /v1/progress`) for clears made before sign-in. Per-level
   seconds and daily history cannot survive that path: the browser only
   stores totals, so the server carries a residual in `progress_totals`, and
   `progress_daily` starts at zero for a pre-existing account.
5. **The hottest write cannot move.** `RecordProgress` in
   `services/user/internal/storage/postgres/progress.go` uses
   `pg_advisory_xact_lock` and a `FOR UPDATE` row lock, then a
   `last_completion_id` check, to make one clear plus its daily rollup
   atomic and retries safe. That is PostgreSQL machinery. It does not exist
   in this form in CockroachDB, so a move must replace the deduplication
   design, not just the connection string.

Two facts set the direction:

- CockroachDB speaks the PostgreSQL wire protocol, so the existing Go driver
  (pgx) and most SQL carry over. The current `progress.Store` interface in
  `internal/progress/service.go` (`ProgressLevels`, `ProgressTotals`,
  `RecordProgress`, `ImportProgress`) is already the seam a second store
  plugs into, and the progress tables already have no foreign keys to
  `users`, by design, so they can leave the identity database.
- The owner wants the browser out of the truth role. The server copy becomes
  the only copy that decides. The browser may keep a cache so the app still
  opens fast and a lesson can finish offline, but a cache never wins a
  disagreement.

## Goals

- Store the course (editions, chapters, levels, round texts, pass rules) in
  CockroachDB, seeded from the current `curriculum.ts` and round banks, so
  the server knows the real course and validates keys against it.
- Store progress in CockroachDB with the server as the only source of
  truth: one row per account and level for all-time bests and totals, one
  row per account and day for the daily rollup, one row per completion as
  the deduplication record, and the carried totals the import path needs.
- Make a completion write exactly-once in effect: a retried request with the
  same `completion_id` changes nothing twice, including first-clear XP.
- Keep the browser working offline to a degree: cached course and progress
  snapshot render the path, a finished lesson queues its completion on the
  device and sends it when the network returns.
- Keep every current user-visible rule: 10 rounds per level, WPM goal and
  mistake allowance per level, stars from accuracy (3 at 98%+, 2 at 90%+,
  else 1), 20 XP on first clear only, replays count as lessons, daily
  totals reset by day, streak from activity days.
- Decide, per read, whether it must be strong (latest write guaranteed) or
  may be a follower read (nearby copy, may lag slightly), and say where a
  read replica would ever be needed.
- Migrate existing data once: browser blobs on each device, and the rows
  already in PostgreSQL (`progress_levels`, `progress_totals`,
  `progress_daily`), land in CockroachDB with counts and sums that match.

## Non-goals

- Moving identity (users, sessions, roles, outbox, audit) to CockroachDB.
  That is a later, separate decision. This plan moves only the learning
  domain: course content and progress.
- A course editor UI. Seeding stays a reviewed script plus checked-in SQL
  (see Stage 1). An editor can come later against the same tables.
- A leaderboard. The daily rollup keeps the shape a leaderboard needs, and
  the read-replica section says where its reads would go, but no board is
  built here.
- Multi-region CockroachDB, survival goals, or `REGIONAL BY ROW` placement.
  One region first. Those are placement decisions for when the users are
  not in one region.
- Changing the lesson engine: round assembly rules in `rounds.ts`, scoring,
  and the typing UI stay in the client in v1. Only where the texts come
  from changes.
- Keeping the browser's localStorage blob format. It is read once for
  import, then replaced by a per-account cache (Stage 3).

## Proposal

### Shape of the split

```text
browser ──GET course/lesson──▶ API ──▶ CockroachDB courses (published edition)
   │                           │
   │ cache snapshot +           ├─▶ CockroachDB progress (strong writes)
   │ pending completions        └─▶ PostgreSQL identity (unchanged)
   └──POST completion (queued)──▶ API
```

- Identity stays in PostgreSQL on Railway. The API keeps both connections.
- The progress service gets a second store implementation behind the
  existing `progress.Store` interface. The interface changes where the
  browser-truth model leaks (see below), but handlers keep calling the
  service, not tables.
- The course content is read by the API and served to the client. The
  client stops shipping the course in its bundle as the authority. It may
  keep a cached copy of one edition for offline rendering; the server copy
  wins.

### Tables in CockroachDB

Primary key column order matters in CockroachDB. Writes land in the range
for the key prefix, so a random-looking first column spreads load across
ranges, and a growing value (a date, a sequence, a timestamp) belongs after
the first column, never first. A sequential first column sends every new
write to one range: a hot range. The schemas below follow that rule.

#### Course tables (small, read-mostly, written by seed scripts only)

```sql
CREATE TABLE course_editions (
    edition_id     TEXT PRIMARY KEY,            -- e.g. 'typing-v4'
    course_version INT  NOT NULL,
    title          TEXT NOT NULL,
    status         TEXT NOT NULL CHECK (status IN ('draft','published')),
    published_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE chapters (
    edition_id     TEXT NOT NULL,
    position       INT  NOT NULL,               -- 1..13, course order
    title          TEXT NOT NULL,
    difficulty     INT  NOT NULL CHECK (difficulty BETWEEN 1 AND 9),
    case_sensitive BOOL NOT NULL,
    focus          TEXT NOT NULL,
    tips           JSONB NOT NULL,              -- array of strings, as today
    PRIMARY KEY (edition_id, position),
    UNIQUE (edition_id, title),
    FOREIGN KEY (edition_id) REFERENCES course_editions (edition_id)
);

CREATE TABLE levels (
    edition_id     TEXT NOT NULL,
    chapter_position INT NOT NULL,
    level_position   INT NOT NULL,              -- 1..5 within the chapter
    level_key      TEXT NOT NULL,               -- 'c1l3'
    name           TEXT NOT NULL,
    min_wpm        INT  NOT NULL CHECK (min_wpm BETWEEN 0 AND 400),
    max_mistakes   INT  NOT NULL CHECK (max_mistakes >= 0),
    PRIMARY KEY (edition_id, chapter_position, level_position),
    UNIQUE (edition_id, level_key),
    FOREIGN KEY (edition_id, chapter_position)
        REFERENCES chapters (edition_id, position)
);
```

The level primary key orders rows in course order inside one edition, which
is exactly how the path page reads them: one range scan, no sort. One
edition is only 65 rows, so range hotspots are not a concern here; the
edition is the first column only for locality. `level_key` stays unique per
edition and remains the only level identifier the client sends.

Round texts: today each level draws 10 rounds from an authored bank (at
least 10 distinct texts per level), then pairs short texts and adds
hand-practice strings client-side. Store the authored bank, not finished
rounds:

```sql
CREATE TABLE level_examples (
    edition_id       TEXT NOT NULL,
    chapter_position INT  NOT NULL,
    level_position   INT  NOT NULL,
    example_position INT  NOT NULL,
    text             TEXT NOT NULL,
    PRIMARY KEY (edition_id, chapter_position, level_position, example_position),
    FOREIGN KEY (edition_id, chapter_position, level_position)
        REFERENCES levels (edition_id, chapter_position, level_position),
    INTERLEAVE IN PARENT levels
);
```

`INTERLEAVE IN PARENT` stores each example inside its level's range, so
reading one level's bank is one range walk. The server assembles the 10
rounds at lesson start (same shuffle and pairing rules ported from
`rounds.ts`), and the client still adds hand-practice strings in v1.

#### Progress tables (the hot writes)

```sql
CREATE TABLE level_progress (
    user_id         UUID NOT NULL,
    edition_id      TEXT NOT NULL,
    level_key       TEXT NOT NULL,
    best_stars      SMALLINT NOT NULL DEFAULT 0 CHECK (best_stars BETWEEN 0 AND 3),
    best_wpm        INT NOT NULL DEFAULT 0 CHECK (best_wpm BETWEEN 0 AND 400),
    clears          INT NOT NULL DEFAULT 0 CHECK (clears >= 0),
    seconds         INT NOT NULL DEFAULT 0 CHECK (seconds >= 0),
    first_cleared_at TIMESTAMPTZ,
    updated_at      TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, edition_id, level_key)
);

CREATE TABLE progress_daily (
    user_id  UUID NOT NULL,
    day      DATE NOT NULL,                     -- UTC day of the completion
    lessons  INT NOT NULL DEFAULT 0 CHECK (lessons >= 0),
    seconds  INT NOT NULL DEFAULT 0 CHECK (seconds >= 0),
    xp       INT NOT NULL DEFAULT 0 CHECK (xp >= 0),
    best_wpm INT NOT NULL DEFAULT 0 CHECK (best_wpm BETWEEN 0 AND 400),
    PRIMARY KEY (user_id, day)
);

CREATE TABLE carried_totals (
    user_id        UUID PRIMARY KEY,
    extra_lessons  INT NOT NULL DEFAULT 0 CHECK (extra_lessons >= 0),
    extra_seconds  INT NOT NULL DEFAULT 0 CHECK (extra_seconds >= 0),
    best_wpm       INT NOT NULL DEFAULT 0 CHECK (best_wpm BETWEEN 0 AND 400),
    updated_at     TIMESTAMPTZ NOT NULL
);
```

- `user_id` first in every hot primary key: all of one account's rows sit
  together (good locality for every per-account read), and account UUIDs
  spread writes across ranges (no single hot range). One known wrinkle:
  account IDs minted by this service are UUIDv7, which begins with a
  timestamp, so accounts created in the same period cluster in key space.
  That is acceptable while active writers are many different accounts, not
  one account. Stage 0 measures it; if a hot tail range shows up, the
  fallback is discussed in Risks, not applied blindly.
- `day` is second, never first: a date-first key would send every new day's
  writes to one range.
- `carried_totals` is the `progress_totals` replacement. It exists only for
  the one-time import (Stage 4). After cutover no new path writes it;
  summaries keep adding it so imported histories stay whole.

```sql
CREATE TABLE attempts (
    user_id       UUID NOT NULL,
    completion_id UUID NOT NULL,
    edition_id    TEXT NOT NULL,
    level_key     TEXT NOT NULL,
    stars         SMALLINT NOT NULL CHECK (stars BETWEEN 0 AND 3),
    wpm           INT NOT NULL CHECK (wpm BETWEEN 0 AND 400),
    seconds       INT NOT NULL CHECK (seconds >= 0),
    accepted_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, completion_id)
);
```

`attempts` is the deduplication record and replaces both PostgreSQL devices
in `RecordProgress`: there is no `pg_advisory_xact_lock` in CockroachDB and
no need for `last_completion_id`. The primary key does the work (next
section). Growth is one small row per completion, forever, unless pruned:
retries only arrive minutes after the first send, so rows older than a
retention window (proposal: 90 days, swept like other retention) can be
deleted without weakening deduplication in practice. That window is an
open question below; v1 can keep rows indefinitely at this scale.

```sql
CREATE TABLE activity_days (
    user_id UUID NOT NULL,
    day     DATE NOT NULL,
    PRIMARY KEY (user_id, day)
);
```

`activity_days` carries the streak. Today the browser stores activity dates
and the server daily rollup only counts signed-in completions, so the two
streaks can differ. Under server truth there is one list: imported dates
(Stage 4, dates only — the browser never knew the per-day split) plus every
day a completion lands. The streak endpoint reads this table; the weekly
board reads `progress_daily`. Same order rule: `day` second.

### How one completion is written (no advisory lock)

CockroachDB defaults to serializable isolation: concurrent transactions are
ordered as if they ran one after another, and a transaction that cannot be
ordered fails with a serialization error (SQLSTATE `40001`) that the client
must retry. CockroachDB auto-retries some of these internally, but not all;
the store layer owns a small retry loop (retry the whole transaction, a
few attempts, short jittered backoff). This replaces the advisory lock: the
lock existed to serialize two copies of one retry, and the attempts primary
key plus the retry loop give the same guarantee without holding locks.

One completion = one transaction:

1. Validate the body in the service (ranges as today), then check the level
   exists in the named published edition (one indexed read inside the same
   transaction; no lock needed).
2. `INSERT INTO attempts ... ON CONFLICT (user_id, completion_id) DO NOTHING
   RETURNING completion_id`. If no row came back, this `completion_id` was
   already recorded: commit and report "already counted". Nothing else
   moves. This is the PostgreSQL `last_completion_id` check, made
   structural.
3. Only if the insert landed: upsert `level_progress` (raise best stars and
   best WPM with `GREATEST`; add `clears += 1`, `seconds += seconds`; set
   `first_cleared_at` if null), upsert `progress_daily` for the server UTC
   day (add lessons/seconds, add XP only when step 2 also created the level
   row — first clear — raise best WPM), and insert into `activity_days`.
4. Commit. On `40001`, retry from step 2.

First-clear XP is safe under concurrency from the start: two different
completions of the same level create one level row; the transaction whose
insert created it is the one that adds the XP, and a same-`completion_id`
retry adds nothing at all. All three writes commit or roll back together,
so the level row, the day slice, and the streak day never disagree.

`READ COMMITTED` exists in CockroachDB and skips client retries, but it
permits anomalies serializable forbids. The completion path is exactly the
place where "exactly once" matters, so v1 keeps serializable there and
pays for the retry loop. Read paths that never write can relax (below).

### API changes

| Route | Change |
| --- | --- |
| `GET /v1/courses/current` | New. Returns the published edition: chapters, levels, pass rules. Strong or follower read (below); cacheable by edition id. |
| `GET /v1/courses/{edition_id}/lessons/{level_key}` | New. Returns the 10 assembled round texts, `min_wpm`, `max_mistakes`, `case_sensitive` for one level. |
| `GET /v1/progress` | Same shape (`summary`, `levels`), plus `edition_id` and `activity_days`. Strong read: the signed-in user must see the clear they just made. |
| `POST /v1/progress/completions` | Same body plus `edition_id`. Returns `200` with the level result (`best_stars`, `best_wpm`, `first_clear`, `xp_awarded`) instead of empty `204`, so the client stops deciding XP and first-clear locally. A replayed `completion_id` returns the same result with `first_clear=false`, `xp_awarded=0`. |
| `PUT /v1/progress` | Becomes the one-time import only (Stage 4). After cutover it is removed; a device with no blob left has nothing to import. |
| `GET /v1/profile`, `GET /v1/profiles/{handle}` | Stats keep coming from the same summary math (`progress.Summarize`), now over CockroachDB rows. The store seam gains a Cockroach implementation; profile reads of *other* people may use follower reads (below). |

Level validation changes meaning: a key like `c9l9` is rejected because
the published edition has no such level (a lookup miss), not because a
regex bound says 20. The numeric bounds in `service.go` are replaced by the
course tables.

### The browser after cutover (cache, pending queue, never truth)

- **Signed-in load**: fetch `GET /v1/progress` (strong) and the current
  course edition (cacheable). Render from the server snapshot. Derivation
  rules the client used to own move server-side where noted above; the
  client still derives display state (locked/unlocked from level order,
  unearned levels = levels fetched before the frontier that have no server
  row) from the snapshot.
- **Cache**: the snapshot and the cached edition may sit in localStorage so
  the path renders instantly and a lesson can start offline. The cache key
  includes the account id (`rugo-progress-cache-<user_id>`), is replaced
  wholesale by every successful fetch, and is deleted on sign-out. Cache
  contents are never merged upward; they are only a faster first paint.
  This also retires the shared-device hazard behind open PR #15 (one blob,
  no owner): with per-account keys and server truth, staying signed in as
  account B on account A's device shows B's cache or an empty state, never
  A's clears. PR #15's tagging approach is superseded by this design; its
  branch should be closed or reduced to the cache-key part when Stage 3
  lands (owner decision, flagged in Rollout).
- **Pending completions**: `finish` first appends the completion (with its
  `completion_id` generated at that moment) to a per-account pending list
  in localStorage (`rugo-pending-<user_id>`), then tries to send it. On
  success the entry is removed. On failure it stays and retries on next
  load, on `online`, and on tab focus. Because the id is persisted before
  the first send, a retry after a dropped response is the same completion,
  and the server counts it once. A pending entry for account A is never
  sent with account B's token: the list is per-account and is dropped or
  held untouched across an account switch.
- **Signed-out play**: unchanged from today. `LearnPage.startLesson`
  already refuses to start a lesson signed out and prompts for sign-in.
  Server truth keeps that rule: no account, no saved progress. Guest
  attempts owned by a device id were considered and rejected for v1 (see
  Alternatives); the import path is the one-time bridge for old blobs.
- **Old blob retirement**: `courseProgress.ts` migration and sanitizers
  (`migrateCourseProgress`, `sanitizeStars`, `sanitizeCompleted`) run only
  inside the one-time import reader. After Stage 4 they are deleted, and
  `readProgress` as a truth-reader goes with them.

### Reads: strong, follower, and where read replicas fit

CockroachDB has no separate read-replica product to buy or bolt on. Every
range already has follower replicas; a follower read is a query pointed at
one (`SELECT ... AS OF SYSTEM TIME '-1s'`, a negative interval literal, so
it reads as of one second ago and stays fresh within that window).

Stage 0 syntax finding (CockroachDB v26.4.2, probed): a bound parameter
for the timestamp is rejected, so the timestamp must be a literal in the
query text. A positive `interval '5s'` is rejected as "in the future";
the bounded form is the negative interval string. `WITH MAX STALENESS`
after `AS OF SYSTEM TIME` is a syntax error on this version. See
`tests/cockroachspike/main.go` for the exact rules. "Adding a read replica" in CockroachDB terms therefore means
choosing follower reads for queries that can tolerate a short lag, and
placing the API near enough to a replica. It does not mean a second
database to keep in sync.

| Read | Consistency | Why |
| --- | --- | --- |
| Completion write (transaction above) | Strong (serializable) | Exactly-once counting and first-clear XP. No follower reads inside a read-write transaction. |
| `GET /v1/progress` (own snapshot) | Strong | The user just finished a level; a lagging copy would show the clear missing. One indexed range scan per account, cheap. |
| Own profile stats | Strong | Same reason; rides the same snapshot. |
| Course edition, lesson rounds | Follower, or HTTP cache | A published edition never changes. Staleness is impossible to observe; the edition id in the URL makes it cacheable forever. This is the first place a follower read (or a CDN cache) pays off, at scale. |
| Public profile `/u/{handle}` | Follower, bounded (1–5 s) | A stranger viewing stats can lag a second behind a just-finished lesson. Nobody's own state depends on it. |
| Weekly leaderboard (future) | Follower | Boards are recomputed aggregates; a few seconds old is invisible. Needs its own index (below). |
| Admin lists, reports, full scans | Follower / historical (`AS OF SYSTEM TIME`) | Long reads must not conflict with completion writes; follower reads take no write conflicts. |

When would real replicas ever be needed beyond this? Only if the follower
reads above still overload the leaseholders — for example public profile
traffic spiking during a launch — or if users spread across continents and
strong reads from the far side get slow. The second case is a placement
project (`REGIONAL BY ROW` on the progress tables so each account's rows
live in that account's home region, follower reads served locally), not a
replica-keeping project. Neither is justified at current scale: five
accounts, one region, leaseholder reads are single-digit milliseconds.
The trigger to revisit is measurement (leaseholder CPU/RPS on profile
reads, or p95 of public profile reads), recorded here so the decision
stays deliberate.

Leaderboard index note, for when it is built: the board reads across
accounts by day, which no per-account primary key serves. It needs a
secondary index on `(day, user_id)` storing `xp`, `lessons`, `best_wpm`.
Day-first writes are sequential, so that index should be hash-sharded
(`USING HASH WITH bucket_count = 8` or similar) to spread the day's writes
across ranges. Not built in this plan; the daily table shape already
supports it.

Later note (2026-12-17): the daily league implemented
`progress_daily_day_board_idx` in `0003_leaderboard.sql` as an ordered
covering index on `(day, lessons DESC, best_wpm DESC, xp DESC, user_id)` so
the board reads without a sort. Revisit hash-sharding if day-first write
volume concentrates a range; see
[`2026-12-17-daily-leagues-quests.md`](2026-12-17-daily-leagues-quests.md).

### Stages

Each stage is one `dev/<topic>` branch, 200–600 changed lines, docs in the
same commit, named tests green before merge, no merge without the owner's
approval (per `AGENTS.md`). Order is fixed; later stages depend on earlier
ones being merged, not deployed.

**Stage 0 — Spike: prove the three CockroachDB behaviours** (`dev/cockroach-spike`)
Local single-node CockroachDB in Docker; a throwaway Go program (or test)
using the product's pgx stack proves: (1) the attempts pattern — insert
`ON CONFLICT DO NOTHING`, count once, replay counts zero — under 20
concurrent duplicate sends; (2) the serializable retry loop — forced
contention returns `40001` to the client at least once and the loop
succeeds without double-counting; (3) a bounded-staleness follower read
returns the previous committed value inside its window and the new value
after. Also record: connection URL shape, whether `unnest` array import
works as Postgres did (fallback in Stage 2), and any version-specific
limits. No product code lands from the spike except possibly test harness
scaffolding. *Acceptance:* the three behaviours demonstrated by a runnable
test/script whose output is pasted in the PR; findings written into this
plan's Risks/Open questions where they bite.

*Stage 0 outcome (2026-12-15, CockroachDB v26.4.2 single-node in Docker,
program `tests/cockroachspike`):*

- Dedupe under 20 concurrent identical sends: PASS — one attempt row,
  `clears=1`, `lessons=1`, `xp=20`, 19 "already counted" results, no 40001
  retries needed.
- First-clear XP once across 10 racing distinct completions: PASS —
  `clears=10`, `xp=20`, exactly one first-clear result; the client retry
  loop absorbed 10 serialization errors (40001).
- Forced read/write conflict: a stale serializable transaction got
  `40001` on write. The client must own a retry loop, as planned.
- Past reads: PASS with a timestamp literal and with a negative interval
  (`AS OF SYSTEM TIME '-1s'`). A bound parameter is rejected (XXUUU);
  a positive interval is rejected as in the future (22023). See the
  syntax note under Proposal → Reads.
- `unnest` array import: PASS — duplicate dates in the input array
  collapse to one row via `ON CONFLICT DO NOTHING`; Stage 2 can keep the
  PostgreSQL import shape.
- Connection URL that worked: `postgres://root@127.0.0.1:26257/defaultdb?sslmode=disable`.
  The server reported `CockroachDB CCL v26.4.2`. Docker notes:
  `--listen-addr=0.0.0.0` is rejected (hostname must be 127.0.0.1 or
  localhost), and a bare `start-single-node --insecure` works once the
  container has a few seconds to init.
- Not proven (needs a 3+ node cluster): actual follower lag and bounded
  staleness retry behaviour. Stage 5's drill covers this on the real
  topology.

**Stage 1 — Course tables and seed** (`dev/cockroach-courses`)
Migrations for `course_editions`, `chapters`, `levels`, `level_examples`
(goose files under a new migrations dir for the learning database, or a
second embedded set; decide in the PR and document). A seed generator
script reads `curriculum.ts` plus the three content-bank files and emits
reviewable SQL (checked in), so the diff shows every text that becomes
data. Seed loads edition `typing-v4` as `published`. *Acceptance:*
round-trip test — seed a throwaway CockroachDB, read back 13 chapters, 65
levels, `min_wpm`/`max_mistakes` equal to today's computed values for every
level, and at least 10 examples per level; `go test ./...` in the service
still passes (nothing wired yet).

*Stage 1 outcome (2026-12-15, CockroachDB v26.4.2 single-node in Docker):*

- Generator `scripts/generate-course-seed.mjs` reads `curriculum.ts` plus
  the three content-bank files and is the only writer of
  `seed_typing_v4.sql`. It is byte-reproducible (no timestamp): three runs
  gave the same md5. It fails loud on a chapter with no bank, a drill
  count other than 5, fewer than 10 examples, or duplicate example texts.
- Migration `services/user/internal/storage/cockroach/migrations/0001_course.sql`
  creates `course_editions`, `chapters`, `levels`, `level_examples`.
  `INTERLEAVE IN PARENT levels` was removed: v26.4.2 rejected it with
  `ERROR: at or near "in": syntax error (SQLSTATE 42601)`. The level
  primary key order still groups a level's examples for one range walk.
  The migration directory is a new CockroachDB set under `storage/cockroach`,
  separate from the PostgreSQL migrations; nothing runs it yet.
- Round-trip test `TestCourseSeedRoundTrip` (`tests/cockroachspike`):
  loads the seed twice into a throwaway database (idempotent), then
  checks 13 chapters, 65 levels, `typing-v4` published at course
  version 4, no duplicate level keys, `min_wpm`/`max_mistakes` equal to
  the `curriculum.ts` rules for every level, at least 10 distinct
  examples per level, and no orphan examples. PASS. Skipped unless
  `COCKROACH_URL` is set.

**Stage 2 — Progress store on CockroachDB** (`dev/cockroach-progress-store`)
New store implementation of `progress.Store` against CockroachDB:
`RecordProgress` as the transaction above (attempts dedupe, retry loop,
level + daily + activity-day upserts, first_clear/XP result),
`ProgressLevels`/`ProgressTotals` reads, `ProgressDailySince` for profile
stats, and the corrected `ImportProgress` (raises bests, writes
`carried_totals` residual, inserts `activity_days`, never touches clears).
The store is selectable by config (`LEARNING_DATABASE_URL`); unset means
the Postgres store, byte-for-byte today's behaviour. Integration tests port
`tests/int/user/progress_test.go` and `profile_test.go` expectations to the
new store behind the same interface, plus: duplicate `completion_id`
counted once under concurrency, wrong-edition and unknown-level keys
rejected, first-clear XP exactly once across two racing completions.
*Acceptance:* those tests pass against a CockroachDB test instance; the
existing Postgres suite passes unchanged with the env unset.

*Stage 2 outcome (2026-12-15, CockroachDB v26.4.2 single-node in Docker):*

- Migration `0002_progress.sql` creates `level_progress`, `progress_daily`,
  `carried_totals`, `attempts`, and `activity_days`. The store in
  `storage/cockroach` implements `progress.Store`: serializable
  transactions with a 12-attempt jittered retry loop on `40001`, attempts
  primary-key deduplication, first-clear XP awarded only when the level
  row is created, and published-edition validation inside the write
  transaction. `progress.ProfileReader` split lets profile stats read
  the learning store while profiles stay on PostgreSQL.
- Selectors: `LEARNING_DATABASE_URL` (empty keeps the PostgreSQL store
  and today's behaviour), `LEARNING_EDITION_ID` (default `typing-v4`),
  and `LEARNING_AUTO_MIGRATE` (needs the URL). The PostgreSQL store
  adapts to the widened interface and rejects non-`typing-v4` editions.
  HTTP is unchanged this stage: completions still return `204`.
- Integration tests (`storage/cockroach`, skipped unless `COCKROACH_URL`
  is set, 5 tests PASS): 20 concurrent sends of one `completion_id`
  count once (`attempts=1`, one first-clear XP); 10 racing distinct
  completions raise `clears` to 10 with XP awarded once; unknown levels
  and draft or unknown editions are validation errors; import preserves
  PostgreSQL semantics (new rows `clears=1`, existing rows only raise
  stars/WPM, residual in `carried_totals`, activity dates stored for the
  streak with no fabricated daily rollup, re-import is a no-op); daily
  rollup and `ActivityDays` verified.
- Two defects found by the tests and fixed in this stage: goose cannot
  parse `seed_typing_v4.sql` inside the migrations directory, so the
  seed moved to `storage/cockroach/seeds/` (spike test and generator
  paths updated; generator re-run twice gives the same md5 as the
  committed seed, and `TestCourseSeedRoundTrip` passes again after the
  move); and CockroachDB rejects a bound timestamp in
  `AT TIME ZONE` (22007), so day values are formatted as UTC date
  strings in Go and cast in SQL.
- Service gate: `gofmt` clean, `go vet ./...` exit 0, and
  `go test ./...` in `services/user` exit 0 with the env unset.
- Not done here, by design: the `200` completion response, course and
  lesson endpoints, and the client cache/pending queue (Stage 3); the
  one-time import and production cutover (Stage 4, still blocked on the
  hosting and backup decisions in Open questions).

**Stage 3 — Server-first client** (`dev/server-first-progress`)
API: `GET /v1/courses/current`, lesson endpoint, the `200` completion
response, `activity_days` in the snapshot. Service-side round assembly
(port of `rounds.ts` selection/pairing) behind the lesson endpoint.
Client: snapshot-driven state (server decides completed/stars/XP/totals/
dates), per-account cache replacing `rugo-progress`, per-account pending
queue with persisted `completion_id`s and retry triggers, `finish` no
longer writes truth locally. `npm run test:lesson` updated for the new
state derivation; new tests for pending-queue retry (fail-then-succeed
sends once) and cache isolation between two accounts on one device.
*Acceptance:* typecheck, lint, `test:lesson`, and the Go suites pass; a
manual two-account browser check shows each account its own progress and
never the other's; offline finish queues and syncs on reconnect.

*Stage 3 outcome (2026-12-15):*

- Backend: `GET /v1/courses/current` and `GET /v1/courses/{edition_id}/lessons/{level_key}` serve the published edition from CockroachDB; when `LEARNING_DATABASE_URL` is empty the course reader is nil and both return `404 course_unavailable`, so today's bundled course still works. `POST /v1/progress/completions` returns `200 {level, first_clear, xp_awarded}` (a replay returns the stored level with `first_clear=false`, `xp_awarded=0`). `GET /v1/progress` adds `edition_id`, `activity_days`, and a `today` day slice. Service-side round assembly ports `rounds.ts` (dedup, shuffle, take 10, pair short texts, 50% extra combine), minus hand-practice, which stays client-side.
- Client: snapshot-driven state in new `progressServer.ts` (`progressFromSnapshot` derives completed/stars/XP/totals/dates/today from the server snapshot). Per-account cache `rugo-progress-cache-<user_id>` replaces `rugo-progress` writes; the old blob is left untouched for the Stage 4 one-time import, and `readProgress`/`mergeServerProgress`/`progressToImport` exports stay for that import and their tests. `finish` queues the completion first with its persisted `completion_id`, applies an optimistic view, then flushes and refetches; flush retries on sign-in load, finish, `online`, and tab visibility, and a queued entry for one account is never sent with another account's token. Lesson rounds come from the lesson endpoint during `LessonLoading`, with the bundled `createRounds` as fallback (including on retry).
- Tests: `npm run test:lesson` passes with 9 new tests in `tests/progress-server.test.mjs` (snapshot derivation, two-account cache isolation, pending queue fail-then-retry sends once, order kept on failure, concurrent flush shares one run); `npm run typecheck` and `npm run lint` exit 0 (7 pre-existing-style warnings, 0 errors); `go -C services/user test ./...` exit 0; CockroachDB `TestCourseReads` passes on v26.4.2.
- Not done here: the browser two-account manual check and the offline finish check need a running stack with both databases (not run in this environment); the Stage 4 device import replaces the kept exports, and sign-in no longer backfills from the browser.

**Stage 4 — One-time import and cutover** (`dev/progress-import`)
Two importers, both idempotent (safe to re-run):
(a) Device import: on sign-in, if an old `rugo-progress` blob exists for
any account, run it through the existing sanitizers/migration, map level
indexes to keys via the old course order, and `PUT` once; server writes
level bests, `carried_totals` residual, and `activity_days` from `dates`.
Daily rollup is *not* fabricated from dates (the split does not exist);
`progress_daily` starts at cutover, as today.
(b) Server import: a one-off command copies PostgreSQL `progress_levels`,
`progress_totals`, `progress_daily` into CockroachDB for existing accounts,
then a verify step compares per-account counts and sums (cleared levels,
stars, clears+extras, seconds+extras, best WPM) and fails loud on mismatch.
After cutover, `LEARNING_DATABASE_URL` is set in production, the Postgres
progress tables become read-only history, and the `PUT /v1/progress`
endpoint and the Postgres store are removed in a follow-up commit on this
branch. *Acceptance:* on a seeded copy of production-like data, import +
verify pass with identical summary numbers per account; device import
replayed twice changes nothing; the duplicate-`PUT` guard from Stage 2
still holds.

*Stage 4 outcome (2026-12-15):*

- Server importer: `cmd/progress-import` copies `progress_levels`, `progress_totals`, and `progress_daily` from PostgreSQL into the CockroachDB tables (`level_progress` exact values, `carried_totals`, `progress_daily`, plus `activity_days` from the copied real completion days). A copy sets values, never adds, so a second run lands the same rows. After each account the tool reads the copy back and compares cleared levels, stars, lessons (clears plus carried extras), seconds (level seconds plus carried extras), best WPM, and the daily row count; a mismatch fails the run with a non-zero exit. Flags: `-user <uuid>` for one account, `-dry-run` to read without writing. It refuses to run when source and target URLs are the same, and it never writes to the PostgreSQL tables.
- Device import: on sign-in load, the client uploads an old `rugo-progress` blob once (levels through the existing sanitizers and migration, totals, and activity dates for the streak list). The blob is cleared only after the server accepts the batch, so a failed send retries on the next load and a landed batch changes nothing twice. The `PUT /v1/progress` handler now parses `totals.activity_days`; the daily rollup is still never fabricated from dates.
- Cutover in code: the PostgreSQL progress request methods (`ProgressLevels`, `RecordProgress`, `ImportProgress`, `ActivityDays` on the Postgres store) are removed. The Postgres store keeps only the importer's read seam (`StoredAccount`, `ProgressAccountIDs`). The API wires progress, profile stats, and course reads only to the CockroachDB store. Production startup refuses an empty `LEARNING_DATABASE_URL`; a development boot without it serves identity routes and answers 503 on progress routes. The PostgreSQL tables are **not** dropped: they stay as read-only history for rollback.
- Cutover runbook (operator steps, not done in this branch): (1) pick CockroachDB hosting and backups (still open below); (2) migrate and seed the learning database; (3) run `go run ./cmd/progress-import` with `SOURCE_DATABASE_URL` (PostgreSQL) and `TARGET_DATABASE_URL` (CockroachDB) pointed at production; the run must end with every account copied and verified; (4) set `LEARNING_DATABASE_URL` in production and deploy; (5) keep the PostgreSQL tables untouched. Rollback: unset `LEARNING_DATABASE_URL` would now refuse to start in production, so rollback means reverting this branch's commits and shipping the pre-Stage-4 client, then re-running the importer in reverse for completions made on CockroachDB during the window — the importer is written to be re-runnable for exactly this, as the Rollout section states.
- Tests: `TestAccountCopyRoundTrip` passes on CockroachDB v26.4.2 (exact copy twice, summaries equal, unknown level fails the whole copy). The importer ran end-to-end against seeded local databases: two accounts copied and verified, then the same run again with identical summaries. `TestProgressImport`, `TestProgressDailyRollup`, and `TestProgressRecording` pass against local PostgreSQL plus CockroachDB through the HTTP API. `npm run test:lesson` 70 pass (2 new legacy-import tests); `npm run typecheck` exit 0; `go -C services/user test ./...` exit 0.
- Not done here, by the plan: the live production cutover still waits for the hosting and backup-scheduling decisions in Open questions below. Nothing was pushed, deployed, or pointed at production data in this stage.

**Stage 5 — Read-path split** (`dev/follower-reads`)
Switch the reads marked follower above: course/lesson endpoints get
bounded-staleness follower reads (plus HTTP caching by edition), public
profile stats get bounded follower reads. Own snapshot and the completion
path stay strong. Add metrics distinguishing strong vs follower reads if
the observability seam allows cheaply; otherwise Stage 0's spike numbers
stand as the before/after record. *Acceptance:* drill — write a completion,
read public profile immediately (may lag within the bound), read own
snapshot (never lags); documented bounds match observed behaviour; no
regression in the profile/progress suites.

*Stage 5 outcome (2026-12-15):*

- Course reads: `CurrentEdition` and `Lesson` now run as bounded follower reads (as of five seconds ago, one read-only transaction per read). A published edition never changes, so the bound cannot be observed for course content. If CockroachDB rejects the as-of timestamp, the read runs once more strong. Course responses now carry `Cache-Control: public, max-age=86400` and an `ETag` of `"course-<edition_id>"`; `writeJSON` keeps a preset Cache-Control instead of forcing `no-store` on every response.
- Public profile stats: a new `ForPublic` twin on each progress read. Public profile reads use the twins; own profile and own snapshot reads keep the strong methods and always see the signed-in account's latest write. The completion write path is unchanged and stays strong.
- Metric: `rugo_user_learning_reads_total` counts reads by `kind` (`strong` or `follower`); both series start at zero. The store records through `SetReadRecorder`, wired in `cmd/api` to the Prometheus counter.
- Drill: `TestFollowerReadDrill` on CockroachDB v26.4.2 single-node passes — after a completion, the strong read shows the row at once; the public read may lag inside the five-second bound (observed empty), and shows the row after the bound. This proves the bound logic; true follower lag needs a multi-node cluster (Stage 0 note). `TestCourseReads` passes. `TestProfiles`, `TestProgressImport`, `TestProgressDailyRollup`, and `TestProgressRecording` pass against local PostgreSQL + CockroachDB. One stale expectation was corrected: the int profile test still expected the pre-Stage-3 `204` completion response; it now expects `200`.
- Not done here: no multi-node lag measurement (no cluster in this environment); course/lesson follower reads were exercised on one node, where they read the leaseholder as of five seconds ago.

**Stage 6 — Docs and cleanup** (`dev/cockroach-docs-cleanup`)
Rewrite the storage sections of `docs/systems/client-app.md`,
`docs/systems/learning-path.md`, and `docs/systems/user-service.md`
(progress tables, "browser is authoritative" claims, split-database
section becomes "already split"); update `docs/tests-docs/user-service.md`
harness notes (a CockroachDB test instance joins the Postgres one); delete
dead client code (`readProgress` truth path, merge-on-sign-in in
`LearnPage`, unused sanitizers once import is gone) and close or reduce
PR #15 per the Stage 3 note. Backups: note in the CI/CD guide that
`pg_dump` does not cover CockroachDB and point at CockroachDB backup
commands as the follow-up (the nightly backup job currently dumps
PostgreSQL; learning data needs its own backup before Stage 4 is called
fully safe — see Risks). *Acceptance:* docs grep-clean for "local storage
is the source of truth"; suites green.

*Stage 6 outcome (2026-12-15):*

- Docs rewritten: `docs/systems/client-app.md`, `docs/systems/learning-path.md`, and `docs/systems/user-service.md` now say the server (CockroachDB) is the source of truth, the browser keeps only a per-account cache and pending queue, the one-time import reads the old blob once, and the split section reads "already split". The old backfill and merge prose is gone. `docs/tests-docs/user-service.md` documents the CockroachDB test instance beside PostgreSQL. The CI/CD guide now states that `pg_dump` does not cover CockroachDB and points at a `BACKUP INTO` follow-up; that job does not exist yet, so the split is not production-safe until it does. No doc in the systems set still calls local storage the source of truth.
- Dead client code removed: `mergeServerProgress` (the merge-on-sign-in fold) and the `readProgress` truth reader are deleted, with their tests. `progressMerge.ts` keeps `levelKey`, `levelIndex`, and `progressToImport` for the import and for snapshot derivation; `progress.ts` keeps the types, the streak helper, and the legacy blob key helpers. The one-time import parses the old blob through a private reader inside `progressServer.ts` (`readLegacyProgress`), so migrations and sanitizers run only inside that import. `courseProgress.ts` stays whole: `sanitizeCompleted`, `sanitizeUnearnedLevels`, and `isFirstClear` still serve the cache reader and the optimistic apply, and `migrateCourseProgress` still serves the import.
- PR #15: not closed and not reduced here. It is the owner's call (Stage 3 superseded its mechanism; the per-account cache in Stage 3 already prevents one account showing another's clears). This stage only records that; closing it needs the owner's word.
- Checks seen: `npm run test:lesson` 66 pass 0 fail (4 merge tests removed with the function); `npm run typecheck` exit 0; `npm run lint` exit 0; `go -C services/user vet ./...` exit 0; `go -C services/user test ./...` exit 0. Integration tests were not rerun: this stage changed no Go code.
- Open items carried forward, unchanged: CockroachDB hosting and backup scheduling (live cutover still blocked; learning data has no backup until `BACKUP INTO` exists), the Stage 7 alert destination secret, the live `TRUSTED_PROXIES` value, and the `attempts` retention window.

## Alternatives considered

- **Stay on PostgreSQL, keep the current design.** Rejected by the owner:
  the point of this plan is to learn and use CockroachDB for the learning
  domain. The current design is already split-ready (no foreign keys, a
  store interface), which is what makes this plan a stage list instead of
  a rewrite.
- **Move everything to CockroachDB, identity included.** Rejected for now:
  auth, sessions, outbox (`FOR UPDATE SKIP LOCKED` claiming), and audit
  have their own PostgreSQL-specific machinery, and none of it needs to
  move to fix progress. Identity can follow later behind the same seams
  if the spike earns it.
- **Keep the browser as truth, improve sync.** Rejected by the owner and
  by the failure list above: two truths need merge rules forever, and
  every new device field (per-level seconds, real daily history) has to be
  retro-fitted through the approximate import.
- **Anonymous device-owned progress, claimed on sign-in.** Rejected for
  v1: it reintroduces an identity merge (device account → real account)
  inside the exact path this plan simplifies. The app already requires
  sign-in to start a lesson, so the cost is zero today.
- **Key-value or document store (the fun alternatives).** A document per
  account would recreate the browser blob server-side and lose atomic
  completion counting; a key-value store would hand-roll transactions
  CockroachDB gives for free. The relational, serializable model fits
  "one transaction, three upserts, exactly once" directly.
- **`READ COMMITTED` everywhere to skip client retries.** Rejected for the
  write path: the retry loop is small, and exactly-once XP is worth more
  than avoiding it. Read-only transactions may still relax.

## Risks

| Risk | Handling |
| --- | --- |
| Serializable retries under same-account concurrent completions (two tabs/devices) | The retry loop is part of Stage 2 with a concurrency test; transactions touch few rows (one attempt, one level, one day), which keeps conflicts rare and retries cheap. |
| UUIDv7 `user_id` prefix clusters new accounts into one range tail | Stage 0 measures write distribution with realistic account ages. If a tail hotspot appears, options in order: accept (active writers are old accounts too), then revisit key design with data. No pre-emptive hash key: per-account locality is the point of the primary key. |
| `attempts` grows without bound | Retention sweep deletes rows older than the agreed window (proposal 90 days); a retry arriving after the window would count twice, so the window must exceed any realistic retry horizon (pending queue entries are same-session). Flagged as an open question. |
| Backups: nightly `pg_dump` job does not dump CockroachDB | Learning data gets no backup until a CockroachDB backup (`BACKUP INTO` an external store, verified with `SHOW BACKUP`) is scheduled. Stage 6 documents it; scheduling it is a required follow-up before this is called production-safe, tracked in Open questions. |
| CockroachDB hosting cost/limits unknown | Stage 0 includes a hosting decision record (Cloud serverless vs self-hosted in Docker/Railway-adjacent). The plan assumes nothing about price; if no free tier fits, the schema stages still land behind the config switch and cutover waits for the decision. |
| Latency: API on Railway, CockroachDB elsewhere | Region must match the API's region at cutover (Stage 4 checklist). A completion makes 3–4 round trips; cross-continent round trips would dominate lesson-finish latency. |
| Seed drift: checked-in SQL diverges from `curriculum.ts` edits | The generator is the only writer of seed SQL; CI (Stage 1 follow-up) regenerates and diffs. Until then, Stage 6 docs state the rule: edit the banks, regenerate, commit both. |
| Day-boundary mismatch: browser streak used local days, server rollup uses UTC | Cutover converges on server UTC days for `progress_daily` and `activity_days`. Imported historical dates keep their browser-local meaning (dates only, no times exist), so one boundary day may shift for an imported account. Acceptable, stated here rather than hidden. |
| PR #15 (account-tagged local progress) lands mid-flight and conflicts | Stage 3 supersedes its mechanism. Coordinate: either PR #15 merges first and Stage 3 deletes its logic, or it closes with a pointer to this plan. Owner's call; flagged in Rollout. |

## Validation

Per stage: its acceptance list above, plus the standing gates from
`docs/contributor-guides/ci-cd.md` (`go vet`, `go test ./...` in the
service module, race detector in CI, `npm run typecheck`, `npm run lint`,
`npm run test:lesson`, `npm run test:int:user` against PostgreSQL 18 for
stages touching identity, and the Docker image build).

New named checks this plan adds:

- `TestCompletionDedupedUnderConcurrency` (Stage 2): 20 concurrent sends of
  one `completion_id` → one attempt row, `clears=1`, XP awarded once.
- `TestFirstClearXPOnceAcrossRacingCompletions` (Stage 2): two different
  ids for one level concurrently → `clears=2`, XP once.
- `TestUnknownLevelRejected` (Stage 2): keys outside the published edition
  are `400`, including well-formed but absent keys.
- Course round-trip test (Stage 1): seeded edition equals the TypeScript
  course definition level for level.
- Pending-queue test (Stage 3): completion written offline, sent on
  reconnect exactly once; two accounts' queues never cross.
- Import verify (Stage 4): per-account summary numbers identical before
  and after, printed by the verify step and pasted in the PR.
- Follower-read drill (Stage 5): own snapshot never stale; public profile
  stale only inside the documented bound.

Failure drills after Stage 5: kill the CockroachDB node mid-lesson
(completion fails, pending queue keeps the clear, retry succeeds);
replay last night's pending queue after a browser restart (no double
count); restore the CockroachDB backup into a throwaway cluster and diff
summaries (once backups are scheduled — see Risks).

## Rollout and rollback

Order fixed: 0 → 1 → 2 → 3 → 4 → 5 → 6. Each stage merges independently;
nothing deploys on merge. Rollback per stage is `git revert` on its branch
before merge. After Stage 4 cutover:

- Rollback of the client is safe at any time: an old client build cannot
  resurrect local truth once the server copy exists, but it also cannot
  write progress correctly (its merge assumes browser truth). Rollback
  therefore means: unset `LEARNING_DATABASE_URL` (API falls back to the
  PostgreSQL store, whose tables still hold pre-cutover data) **and** ship
  the pre-Stage-3 client. Completions made on CockroachDB between cutover
  and rollback are preserved by re-running the Stage 4 server importer in
  reverse for that window — the importer is written to be re-runnable for
  exactly this. State this in the Stage 4 runbook entry, not from memory.
- The PostgreSQL progress tables are never dropped in this plan. Dropping
  them is a separate, later decision after CockroachDB backups run.

Branch/topic names follow `AGENTS.md` (`dev/cockroach-spike`,
`dev/cockroach-courses`, `dev/cockroach-progress-store`,
`dev/server-first-progress`, `dev/progress-import`,
`dev/follower-reads`, `dev/cockroach-docs-cleanup`). PR #15 handling is
decided with the owner before Stage 3 starts.

## Open questions

- **Hosting**: CockroachDB Cloud (serverless or dedicated) vs self-hosted
  single/multi-node. Constraints: free or near-free at current scale,
  same region as the Railway API, backup to external storage available.
  Stage 0 records the decision; cutover (Stage 4) waits for it.
  *Stage 0 note:* local development uses a single node in Docker (version
  pinned by the spike: v26.4.2). The production hosting decision is still
  open and still blocks Stage 4 cutover; nothing in the spike changes it.
  *Decision (2026-12-15): CockroachDB Cloud free (serverless).* Self-host
  on Railway is blocked: the project is on a trial plan where every
  volume caps at 500 MB (`subscriptionPlanLimit.volumes.maxSizeMB = 500`),
  and CockroachDB refuses to start below a 640 MiB store
  (`MinimumStoreSize = 10 * 64 << 20`). Replacing PostgreSQL with
  CockroachDB would not help: a new volume also caps at 500 MB, and
  identity still needs PostgreSQL. The crashed Railway CockroachDB
  service and its volume were deleted; the entries were removed from
  `.railway/railway.ts` in the same commit, and `railway config plan`
  confirmed no change to the other services. Cutover now needs the owner
  to create a Cloud cluster (signup needs human OAuth + 2FA), pick the
  region closest to Railway `iad`, create a SQL user, and set the
  connection string as `LEARNING_DATABASE_URL` on the `Rugo-TypeFast`
  service and as the GitHub secret of the same name. Order matters:
  apply `cmd/learning-setup up` (migrate + seed + verify 13/65/650),
  run `cmd/progress-import` from production PostgreSQL, then set the
  Railway variable, then merge the stack. Merging Stage 4+ to `main`
  before the variable exists deploys code that refuses to boot in
  production.
- **Attempts retention window**: 90 days proposed. Confirm the pending
  queue can never legitimately retry older than the window (a device
  offline for months with a queued completion would double-count its
  `clears`/`seconds` after expiry — stars/WPM stay max-only, so the damage
  is bounded to counters, but confirm the trade is acceptable).
- **Backup scheduling**: who runs CockroachDB backups, into which bucket,
  and does the nightly restore drill grow a second database? Must be
  answered before Stage 4 is declared production-safe.
  *Answer (2026-12-15):* `scripts/backup-learning.sh` dumps the learning
  tables with `pg_dump` (schema + data, `.sql.gz`, SHA-256 check file,
  rclone upload to the existing `rugo-backups` bucket, 14-day prune).
  `cockroach dump` was removed in v26.4, so `pg_dump` in CockroachDB
  compatibility mode is the portable path for Cloud and local clusters.
  The nightly job is `backup-learning.yml`: it skips green with a
  warning until the `LEARNING_DATABASE_URL` secret exists, then fails
  red on any dump error. It is not production-safe until the first green
  run after that secret is set. See `docs/contributor-guides/ci-cd.md`.
  `cmd/learning-setup` (`up`/`status`) applies the learning migrations,
  loads the checked-in typing-v4 seed, and verifies the counts; both
  steps are idempotent.
- **Account timezone**: `progress_daily.day` is UTC. A future "your day"
  board needs each account's timezone. Storing it on the account row is an
  identity-side change; out of scope here, noted so the UTC choice is a
  decision, not an accident.
- **Round assembly server-side**: Stage 3 ports `rounds.ts` selection and
  pairing to Go. The hand-practice mixing stays client-side in v1; decide
  during Stage 3 whether the lesson endpoint should return finished round
  texts instead (simpler client, server owns more rules).
- **Identity follow-up**: if the spike goes well, does the identity domain
  move next (sessions, outbox claiming, audit), and in what order? A
  separate plan will answer; this one deliberately does not.
