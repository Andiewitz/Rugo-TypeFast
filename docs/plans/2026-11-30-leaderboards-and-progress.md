# Leaderboards, profiles, and progress sync

- Status: in progress
- Owner: Andrei Grace
- Created: 2026-11-30
- Target: hourly leaderboards and viewable profiles, built on server-owned progress data without breaking sync correctness or the one-database write budget

## Problem

Progress sync works for a single account but the local device copy has no owner. The active blob (`rugo-progress`) is adopted by whichever account signs in, so signing into a second account on a shared device imports the first account's clears, totals, and best WPM into the second account. Staging a social layer on top of that would publish the contamination. The fix is in progress on `dev/account-progress` (Stage 0).

Two more gaps block the leaderboard and profile work:

- **No server-side daily activity.** Streaks, today's totals, and the activity dates array stay in the browser. The server can answer all-time XP, levels, lessons, seconds, and best WPM, but not "this week".
- **Progress is client-authoritative.** Completions are accepted as posted, so a public board makes fabricated `wpm`/`seconds` attractive. Boards need plausibility limits, eligibility, and a curriculum version before they are readable.
- **No public identity.** `users` holds email and display name. Boards and profile pages need a separate, opt-out-able public record with its own handle.

## Goals

- One device copy per account, with anonymous progress adopted exactly once.
- Hourly all-time boards first; weekly/monthly boards once daily rollups exist.
- Viewable profiles with a handle, public stats, and privacy controls.
- Integrity rules that make a public board defensible.
- Cheap reads (bounded top-N snapshots, cacheable) and bounded writes (no per-completion board updates).

## Non-goals

- Realtime or second-by-second boards.
- Friends, cohorts, or league groupings.
- Avatar uploads (an external URL is enough for now).
- Per-level backfill fidelity for clears made before sign-in.
- Splitting progress or leaderboard tables into a second database today; keep them FK-free so the split stays possible.

## Proposal

### Stage 0 — account isolation (`dev/account-progress`, implemented, pending review)

- `Fix local progress carrying over between accounts`
  - `progressAccounts.ts`: owner marker (`rugo-progress-owner`), per-account stash (`rugo-progress:account:<user id>`), pure `planAccountSwitch` + storage-applying `applyAccountSwitch`.
  - `progress.ts`: `PROGRESS_STORAGE_KEY`, `readProgressAt(key)` so a stash can be read with the same migration and sanitising as the active blob.
  - `LearnPage`: sign-in switches the device to the signed-in account before fetching, and only that account's copy is imported; a different account's blob is stashed, not uploaded.
  - Tests: anonymous adoption, same-owner re-sign-in, different-owner isolation, stash/restore, pre-owner-marker migration.
- Validation: unit tests cover the switch; a two-account browser run still needs two real accounts (or Stage 5's development identity provider).

### Stage 1 — daily progress rollup (`dev/progress-rollup`, implemented, pending review)

- `Add daily progress rollup`
  - Migration `0007_progress_daily.sql`:

    ```sql
    CREATE TABLE progress_daily (
      user_id   uuid    NOT NULL,
      day       date    NOT NULL,
      lessons   integer NOT NULL DEFAULT 0 CHECK (lessons >= 0),
      seconds   integer NOT NULL DEFAULT 0 CHECK (seconds >= 0),
      xp        integer NOT NULL DEFAULT 0 CHECK (xp >= 0),
      best_wpm  integer NOT NULL DEFAULT 0 CHECK (best_wpm BETWEEN 0 AND 400),
      PRIMARY KEY (user_id, day)
    );
    ```
  - The completion transaction locks the level row and upserts the day's `progress_daily` row alongside `progress_levels`. A replayed `completion_id` changes neither table. XP is added only on a first clear (the level row did not exist), so weekly XP cannot inflate from replays.
  - The day is the server's UTC date, not a client-reported one. A completion just after local midnight can land on the previous UTC day; the client's streak and daily totals remain local and can differ.
  - Imports deliberately do not write daily rows: carried totals and backfilled levels have no date, and guessing one would corrupt weekly boards. Weekly activity starts at launch; all-time boards are unaffected.
  - Tests: two completions accumulating in one row, a replay adding nothing, daily best WPM ignoring a replay's higher value, a previous UTC day untouched, and an import writing no daily rows.
- Payoff: unlocks weekly XP/lessons boards, profile week stats, and a future server-side streak.

### Stage 2 — profiles (`dev/profiles`)

- `Add profiles table and endpoints`
  - Migration `0008_profiles.sql`:

    ```sql
    CREATE TABLE profiles (
      user_id             uuid PRIMARY KEY,
      handle              text NOT NULL UNIQUE CHECK (handle ~ '^[a-z0-9_]{3,20}$'),
      display_name        text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 40),
      avatar_url          text,
      visibility          text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
      show_on_leaderboard boolean NOT NULL DEFAULT true,
      created_at          timestamptz NOT NULL DEFAULT now(),
      updated_at          timestamptz NOT NULL DEFAULT now()
    );
    ```
  - Lazy row creation on first profile read/write (or sign-in); handle collision returns a clear 409.
  - `GET /v1/profiles/{handle}` is public and rate-limited; `PATCH /v1/profile` is authenticated and same-origin. The public payload never includes email, session data, or raw seconds.
  - Stats come from the existing summary plus `progress_daily` for the current week; best WPM stays all-time.
  - Tests: handle validation, duplicate handle, private profile 404 for others, own profile always visible, no email leakage, 401/403.
- `Add public profile page` — client route/page, profile tab in place of the placeholder, leaderboard rows linking to handles, private state rendering, build.

### Stage 3 — leaderboards (`dev/leaderboards`)

- `Add leaderboard snapshot tables and job`
  - Migration `0009_leaderboard.sql`:

    ```sql
    CREATE TABLE leaderboard_entries (
      board        text        NOT NULL,
      period_start timestamptz NOT NULL,
      user_id      uuid        NOT NULL,
      rank         integer     NOT NULL CHECK (rank > 0),
      xp           integer     NOT NULL,
      lessons      integer     NOT NULL,
      best_wpm     integer     NOT NULL,
      computed_at  timestamptz NOT NULL,
      PRIMARY KEY (board, period_start, user_id)
    );
    CREATE INDEX leaderboard_entries_rank_idx ON leaderboard_entries (board, period_start, rank);

    CREATE TABLE leaderboard_runs (
      board        text        NOT NULL,
      period_start timestamptz NOT NULL,
      status       text        NOT NULL CHECK (status IN ('running', 'done', 'failed')),
      started_at   timestamptz NOT NULL,
      finished_at  timestamptz,
      entries      integer,
      PRIMARY KEY (board, period_start)
    );
    ```
  - Boards: `all_time_xp`, `all_time_best_wpm`, then `weekly_xp`/`weekly_lessons` from Stage 1. Period is the hour (all-time) or ISO week (weekly).
  - Job: an internal `POST /v1/internal/leaderboards/run` protected by a deployment secret, triggered hourly by a Railway cron service. `pg_try_advisory_lock` per board prevents overlapping replicas; a run row is claimed, entries are upserted, and the run is marked done. A missed hour computes the latest completed hour on the next run; no backfill loop beyond that.
  - Ranking is deterministic: XP desc, best WPM desc, user id asc. Only profiles with `show_on_leaderboard` and enough eligibility are included.
  - Tests: fixed-clock run, re-run of the same hour is idempotent, lock contention, excluded profiles, missed-hour catch-up, empty board.
- `Add leaderboard eligibility and plausibility`
  - Reject completions whose seconds are impossible for the level length or whose WPM is inconsistent with it; clamp the stored value and flag the account.
  - Eligibility threshold (for example 10 cleared levels) and a `course_version` recorded with progress so boards never mix curricula.
  - Tests for each rejection, clamping, and exclusion from snapshots.
- `Add leaderboard read API and page`
  - `GET /v1/leaderboards/{board}` returns top 50 with handle, display name, avatar, rank, XP, lessons, best WPM, and `computed_at`; `GET /v1/leaderboards/{board}/me` returns the caller's rank (`private, no-store`).
  - Public responses cacheable (`s-maxage=3600`), since the snapshot only changes hourly.
  - Client: real Leagues page, board and period switcher, own-rank card, profile links, "updated N minutes ago" copy, empty state.

### Stage 4 — sign-in and sync follow-ups (separate branches)

These are valuable but not prerequisites for boards; schedule after Stage 3 or interleave:

- `Renew sessions with Cognito refresh tokens` (`dev/session-refresh`) — the client only keeps a one-hour id token and has no refresh path, so users are silently signed out and sync stops.
- `Queue completions while offline` (`dev/offline-queue`) — completions are fire-and-forget; `completion_id` already makes retries safe, so a small local queue flushed on reconnect closes the last sync gap.
- `Add a development identity provider` (`dev/dev-auth`) — a local-only fake issuer makes two-account browser tests possible without production accounts; must be impossible to enable in production.
- `Prompt signed-out players to save progress` (`dev/save-progress-nudge`) — conversion nudge after the first few clears.

## Commit sequence

| Order | Branch | Commit | Scope | Estimate |
| --- | --- | --- | --- | --- |
| 0 | `dev/account-progress` | `Fix local progress carrying over between accounts` | owner marker, stash, switch logic, tests, docs | ~230 lines |
| 1 | `dev/progress-rollup` | `Add daily progress rollup` | migration 0007, completion upsert, store/service/tests, docs | ~250 |
| 2 | `dev/profiles` | `Add profiles table and endpoints` | migration 0008, store/service/HTTP, handle rules, tests, docs | ~400 |
| 3 | `dev/profiles` | `Add public profile page` | client page, leaderboard/profile links, tests/build | ~300 |
| 4 | `dev/leaderboards` | `Add leaderboard snapshot tables and job` | migration 0009, aggregation, advisory lock, run rows, tests | ~400 |
| 5 | `dev/leaderboards` | `Add leaderboard eligibility and plausibility` | completion limits, course version, exclusion tests | ~250 |
| 6 | `dev/leaderboards` | `Add leaderboard read API and page` | read endpoints, caching, client Leagues page, docs | ~350 |
| 7 | `dev/session-refresh` | `Renew sessions with Cognito refresh tokens` | refresh token storage, exchange, 401 retry, tests | ~300 |
| 8 | `dev/offline-queue` | `Queue completions while offline` | local outbox, flush on reconnect/sign-in, tests | ~200 |

Each branch is buildable on its own; Stage 3 branches on Stage 2, and weekly boards branch on Stage 1. Keep each commit inside the 200–400 line review budget; split Stage 2 and Stage 3 when a commit grows past it.

## Alternatives considered

- **Live leaderboard queries** against `progress_levels` on every view. Rejected: read cost grows with users and pages, and mounted pages would poll a moving target. Hourly snapshots bound both.
- **Incremental board updates on every completion.** Rejected: adds writes to the hottest path (the stated budget concern), and still needs periodic re-ranking for tie stability and eligibility changes.
- **Materialized views refreshed hourly.** Rejected: refresh blocks, gives no per-hour history, and hides job failures compared with explicit run rows.
- **Redis sorted sets.** Fast, but adds a service, credentials, and persistence rules for a feature that fits in one Postgres table at current scale.
- **Per-account browser profiles instead of one blob + owner.** Rejected: signing out would hide the current account's course progress, and anonymous play before the first sign-in has no account to attach to. The owner marker keeps existing behaviour for the common single-account case.
- **Attributing import totals to today in `progress_daily`.** Rejected: backfilled levels were earned earlier; attributing them would inflate weekly boards and streaks.

## Risks

- **Cheating**: client-reported seconds/WPM remain forgeable. Mitigation: plausibility limits, clamping, eligibility, outlier flags, and a fast path to remove accounts from boards; accept that a determined attacker can still fabricate plausible runs without replay verification.
- **Privacy**: public profiles and boards expose play data. Mitigation: opt-out, visibility flag, no email or raw seconds, and a report/rename path for public names (moderation is a follow-up, not a launch blocker).
- **Weekly cold start**: existing accounts have no daily rows. Mitigation: label weekly boards as starting from launch, and keep all-time boards as the primary view.
- **Hourly staleness**: a just-finished level does not move the board until the next run. Mitigation: show `computed_at`; own rank uses the same snapshot so the page stays consistent.
- **Write/read volume**: only one new upsert per completion and one hourly batch scan. Prune hourly entries after 7 days and keep one daily snapshot per board for history.
- **Curriculum changes**: level keys survive renames, but XP semantics can shift. Mitigation: `course_version` on progress, boards exclude other versions or are reset at a version bump.
- **Handle squatting and impersonation**: unique handles and reserved prefixes (`admin`, `rugo`, `support`); renaming allowed, email never shown.

## Validation

- Unit tests per commit (`go test ./...`, `npm run test:lesson`).
- Integration tests for migrations, completion upserts, profile privacy, and job idempotency (`npm run test:int:user`).
- Local job run against the dev database, including a deliberately repeated run for the same hour.
- Two-account browser check on a shared device (Stage 0): account A progress must not appear or upload after signing into B, and must return when signing back into A.
- Read load check with k6 before exposing boards publicly.
- Deployed verification: migration version, job run row, public board response, private profile 404, signed-out 401, cache headers.

## Rollout and rollback

- Migrations are additive: new tables and indexes only, no changes to `progress_levels` keys.
- The leaderboard job and read endpoints ship behind an environment flag; the client page stays hidden until the flag is on.
- Rollback: turn the flag off (stops both job and reads). Tables can stay idle; dropping them is a separate cleanup once the feature is abandoned.
- Profile pages can ship before boards; no dependency on the job.

## Open questions

- Which boards at launch: all-time XP and best WPM only, or add weekly XP immediately with the cold-start caveat?
- Eligibility threshold and whether carried backfill totals should count toward all-time ranks (they currently do via `progress_totals`).
- Handle rules: auto-generate from display name or require the user to choose one on first visit?
- Avatar: external URL only, or wait for an object bucket?
- Retention: 7 days of hourly history, or hourly for 48 hours plus daily snapshots?
- Moderation: rename-only, or a report path at launch?
