# Plan: daily leagues, daily quests, and the daily engagement loop

- Status: done
- Owner: engineering
- Created: 2026-12-17
- Target: finish the Duolingo-style daily loop with a real daily leaderboard that resets at UTC midnight, a real daily quests page, and consistent product copy

## Problem

The product already has the core typing loop, a 65-level path, XP, streaks,
daily goals, public profiles, and a stored leaderboard opt-in flag, but the
two pages that would make it feel like a daily habit are still placeholders:

- **Leagues** is `InfoPage` with the text "Online leaderboards are not
  connected yet." `profiles.show_on_leaderboard` is stored but unused. The
  results screen and the progress panel still say leaderboards are coming
  soon, so the product promises a feature that does not exist.
- **Quests** is also `InfoPage` with a sentence about today's totals. The
  daily goals only exist as three small bars in the side panel, with no full
  page, no completion state, and no next action.
- **The progress panel league card** is a dead end: "See how leagues will
  work."
- **Practice** is a list of unlocked lessons. Smarter practice is already
  covered by the open adaptive-practice PR and is not duplicated here.

The server has `progress_daily` keyed by UTC day, so a daily board is a
natural read of data that already exists. The product choices that are not in
the code yet are the ranking rule, the reset timezone, the privacy rule, and
how to join progress rows (CockroachDB) with profile identity (PostgreSQL)
without breaking the database split.

## Goals

- Serve a daily leaderboard for the current UTC day, ordered by lessons
  completed today, with speed and XP as tie-breakers.
- Reset at midnight UTC with no cron job: every request asks for the current
  UTC day, and the response carries the next reset time.
- List only profiles that are public and have "Show me on leaderboards"
  checked; never expose email or raw practice seconds.
- Show the signed-in learner their own rank and today's score, including
  useful states for opt-out, private profile, no lessons yet, loading, empty
  board, unauthorized, and server unavailable.
- Replace the Leagues placeholder with a real page, the Quests placeholder
  with a real daily quest page, and fix stale "coming soon" copy.
- Add no new dependency and no server-side scheduled job.

## Non-goals

- Weekly or monthly leagues, promotion/relegation tiers, or friend leagues.
- Rewards or bonus XP for quests (quests reflect existing daily goals; no
  currency or reward ledger is added).
- Moving profiles to the learning database or adding a cross-database join.
- Changing how XP is earned (first clear only).
- Changing the adaptive practice work in PR #48.

## Requirements (locked)

| Id | Given | When | Then |
| --- | --- | --- | --- |
| R1 | Public opted-in accounts have `progress_daily` rows for the current UTC day | `GET /v1/leagues/daily` is called | Up to 20 entries are returned with rank 1..N, handle, display name, avatar URL, lessons, XP, and best WPM, ordered by lessons desc, best WPM desc, XP desc, then user id asc |
| R2 | A previous UTC day has rows and the current UTC day has rows | The board is requested after UTC midnight | Only the current UTC day rows are ranked; `day` is the current UTC date and `resets_at` is the next UTC midnight |
| R3 | The signed-in account is public and opted in | It has lessons today (even outside the top 20) | `me` has `opted_in=true`, its rank, lessons, XP, best WPM, handle, display name, and avatar; entries hold only the top 20 |
| R4 | The signed-in account is private or `show_on_leaderboard=false`, or another account is | The board is requested | That account never appears in `entries`; the signed-in account gets `me.opted_in=false` and `me.rank=0` with its own today's totals |
| R5 | The request is signed out, or the learning store is unavailable | `GET /v1/leagues/daily` is called | Signed out returns 401; unavailable storage returns 503; a valid board with no activity returns `entries: []` and a `me` object |
| R6 | The Leagues page is opened signed in with a ready board | The learner views it | It shows the top three podium, the remaining rows, the learner's card, and a live "Resets in ..." countdown; when the countdown reaches zero the page fetches again; loading, error with retry, signed-out, unauthorized, empty, and opt-out states are distinct and accessible |
| R7 | The Quests page is opened | The learner views it | Four daily quests derived from today's lessons, speed, and typing time show current progress, completion state, and a done count; a primary action starts the next lesson; a secondary action opens the daily league; signed-out learners see a sign-in note |
| R8 | The learner views the progress panel, results screen, or Profile settings | The leaderboard exists | The panel shows today's lesson count and links to Leagues; the results card no longer says "coming soon"; Profile explains that appearing on the board needs a public profile and the checked box |

## Decision and tradeoffs

Chosen: rank the current UTC day by lessons completed today; join the top 500
daily rows from CockroachDB with public opted-in profiles from PostgreSQL in
a new `internal/league` service; replace the two placeholder pages with
focused page components.

| Option | Cost | Why not chosen |
| --- | --- | --- |
| Rank by daily XP | No new fields | XP is 20 per first clear only, so advanced learners would have zero XP on replay days and the board would die out |
| Rank by practice seconds | No new fields | Rewards slow typing and idling; lessons plus best WPM is easier to understand |
| Rank by lessons, tie-break best WPM | Uses existing `progress_daily` | Replays count, every learner can compete daily, and speed is the natural tie-break. Chosen |
| Reset at the learner's local midnight | Needs a timezone per account and new storage | Existing `progress_daily` and snapshot "today" use UTC days; UTC is unambiguous. The UI labels the reset as midnight UTC and uses the server `resets_at` value |
| Scheduled reset job | New background worker | Unnecessary: the query is scoped to one UTC date, so the board changes at midnight with no job |
| Denormalize profiles into CockroachDB for a join | Dual-write sync and privacy drift risk | Keeps profiles in PostgreSQL and reads the top 500 candidate rows, then filters public opted-in profiles by user id. Scan bound documented below |
| Show any profile with `show_on_leaderboard=true` | One flag | A private profile's handle would become public through the board; require public visibility and the opt-in flag |
| Public unauthenticated leaderboard | More reach | Exposes the board to anyone; existing lesson/practice access already requires sign-in. Signed-in with the existing `progress.read` permission avoids a new permission migration and old-token lockout |
| New backend quests table and rewards | New tables, endpoints, reward ledger | Quest progress is already in today's totals; deriving four quests client-side is honest and adds no reward promises |

Implicit tradeoff surfaced: viewing Leagues calls the profile ensure path, so
an account that never opened Profile gets its placeholder profile on first
view. Existing profile defaults (public, leaderboard opt-in) are unchanged;
changing them would change existing profile behavior and tests. The Profile
page now states the rule clearly.

## Architecture map

```text
LeaguesPage (client/app/src/pages)
  -> fetchDailyLeague (leagueApi.ts)  GET /v1/leagues/daily
      -> httpapi.handleDailyLeague    bearer + progress.read permission
          -> league.Service.Daily(ctx, userID)
              -> profile.Service.Own / LeaderboardProfiles (PostgreSQL profiles)
              -> progress.Service.DailyLeaderboard / DailyTotalsForUser
                  -> cockroach.Store (progress_daily, UTC day, index)
```

- `progress.DailyBoardEntry` is the single-day score row; `progress.Store`
  gains `DailyLeaderboard(ctx, day, limit)` and the Cockroach store serves it
  with a strong read and deterministic ordering.
- `profile.Store` gains `LeaderboardProfiles(ctx, userIDs)` returning only
  rows where `visibility='public'` and `show_on_leaderboard=true`.
- `league.Service` owns the clock (`now` injectable for tests), UTC day
  boundaries, ranking, top-20 slice, own entry, and privacy filtering.
- `leagueApi.ts` parses one response shape; `league.ts` holds pure countdown
  helpers; `QuestsPage` uses pure `quests.ts` derived from existing daily
  totals.

Failure modes:

| Failure | Handling |
| --- | --- |
| Signed out or expired token | 401/403 -> signed-out or unauthorized state with sign-in action |
| Learning store missing | `progress.Service` returns unavailable -> handler 503 -> retry state |
| Database read error | 503/500 through existing error mapping -> retry state |
| Malformed/absent `resets_at` | countdown helper clamps to 0; page can refetch; no crash |
| Countdown reaches zero | page reloads once for the elapsed reset timestamp; a failed reload shows retry |
| No public activity | empty board message with "Start a lesson" action |
| Learner opted out/private | own totals shown with a notice and link to Profile settings |
| More than 500 daily rows | board uses the top 500 candidates; own totals still come from today's rollup, rank may show as not yet on board |

## Tasks

| Task | Plan / requirement | Done when |
| --- | --- | --- |
| T1: Daily board storage and profile directory | R1, R4 | Cockroach migration/index, `DailyLeaderboard` store/service methods, Postgres `LeaderboardProfiles`, and profile service `Own`/`LeaderboardProfiles` compile |
| T2: League service and HTTP route | R1-R5 | `internal/league` ranks/filters/resets with injectable clock; `GET /v1/leagues/daily` wired in main and HTTP API with tests |
| T3: Backend tests | R1-R5 | Unit tests prove ordering, ties, privacy, own rank, midnight boundary, unavailable storage; store/integration tests prove the SQL day query and endpoint privacy |
| T4: Leagues page | R6 | `leagueApi.ts`, `league.ts`, `LeaguesPage` and CSS cover all states and countdown refetch; `LearnPage` renders it |
| T5: Quests page | R7 | `quests.ts`, `QuestsPage` and CSS cover quests, done count, actions, and signed-out note; `LearnPage` renders it |
| T6: UX copy and docs | R8 | Progress panel, results card, Profile hint, `client-app.md`, `learning-path.md`, `user-service.md`, privacy inventory, plans index updated |
| T7: Verification | All | Node tests, Go tests, typecheck, build, lint, and a browser check with the local mock API pass; no stale placeholder copy remains |

## Risks

- **Privacy filtering scan bound**: the service reads up to 500 daily rows
  before profile filtering. At current scale it covers every account; if the
  app grows, move the two reads closer (denormalized league identity) rather
  than raising the bound blindly.
- **Public default**: existing profiles default to public and opted in.
  Viewing Leagues can create the placeholder profile; the opt-out is one
  checkbox on Profile. Changing defaults is a separate product/privacy
  decision.
- **UTC vs local midnight**: the board resets at midnight UTC. The UI shows
  the countdown and "Midnight UTC" label; learners in other timezones see a
  countdown, not a local-midnight promise.
- **Branch overlap**: PR #48 (adaptive practice) and PR #49 (progress cache)
  also touch `LearnPage` and the plans index; expect small merge conflicts
  when this branch merges after them.

## Validation

- `npm run test:lesson`, `npm run typecheck`, `npm run build`, `npm run lint`.
- `go -C services/user test ./...`, `go -C services/user vet ./...`.
- CockroachDB store test with `COCKROACH_URL`; Postgres+Cockroach user
  integration tests with `TEST_DATABASE_URL` and `COCKROACH_TEST_URL`.
- Browser check: dev app with a temporary local sign-in stub and a temporary
  local mock API serving `/v1/leagues/daily` and `/v1/progress`; verify
  Leagues ready/empty/error/opt-out states, countdown, Quests states, layout
  at desktop and narrow width, then remove the stub and stop the mock.
- Results:
  - `npm run test:lesson`: 76 pass, 0 fail, including the new league and quest tests.
  - `npm run typecheck`: app, site, and Go vet pass.
  - `npm run build`: app and user API build pass.
  - `npm run lint`: 0 errors, 7 pre-existing warnings (no new warnings).
  - `go -C services/user test ./internal/...`: all unit packages pass, including `internal/league`, `internal/profile`, and `internal/progress`.
  - CockroachDB store test with `COCKROACH_URL`: `TestDailyLeaderboardOrderingAndDay` passes and applies `0003_leaderboard.sql`.
  - HTTP integration test with `TEST_DATABASE_URL` and `COCKROACH_TEST_URL`: `TestDailyLeague` passes (signed-out 401, privacy filter, own totals, UTC day, next midnight, no email/seconds).
  - Browser check with a temporary local sign-in stub and mock API (both removed after the check): signed-out Leagues and Quests gates, Leagues loading, error with retry recovery, empty board, populated podium/ranks/own card, opt-out notice with Profile settings navigation and the new Profile hint, countdown hitting zero and refetching Dec 17 to Dec 18 with fresh rows, Quests partial 2/4 and complete 4/4 states, the View daily league action, and 390px layouts with no horizontal overflow. Screenshots of the narrow Leagues and Quests layouts were reviewed; the desktop ProgressPanel copy was viewed in a screenshot. The LessonResult copy change was not rendered in a lesson during the browser check.
  - The migration index is ordered for the query and day-first; at current scale that is the simpler choice. Revisit hash-sharding if day-first write volume concentrates one range.

## Rollout and rollback

Client and API change together; the learning database needs migration
`0003_leaderboard.sql` (adds an index only). Existing tokens keep working
because the route uses `progress.read`. Rollback is a revert of the branch;
the index is harmless if left in place and the migration down drops it.
