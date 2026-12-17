# Plan: keep the progress cache until sign-in restore reads it

- Status: done
- Owner: engineering
- Created: 2026-12-17
- Target: stop the initial zero progress state from overwriting a saved account cache before the restore effect reads it

## Problem

`LearnPage` has two effects that touch the per-account progress cache:

1. A cache write effect runs when `progress` or `userId` changes and writes
   `progress` to `rugo-progress-cache-<user_id>`.
2. A restore effect runs when auth state changes, reads the cache for the
   signed-in account, and then fetches the server snapshot.

The write effect is declared first, so on the render where sign-in completes,
it runs before the restore effect and writes the initial zero progress over
the saved cache. The restore effect then reads those zeros. On an account
switch it can write the previous account's progress under the new account's
key. The app usually hides this after the server fetch lands, but offline
loads and the first paint lose the cached progress.

## Goals

- Never write progress to an account cache until that account's cache has
  been read.
- Never write one account's progress into another account's cache.
- Keep the server as the source of truth and keep the existing per-account
  cache and restore flow.
- Prove the rule with a regression test that uses the real cache functions.

## Non-goals

- Changing the cache key format or the stored progress shape.
- Changing server sync, pending completions, or sign-in behavior.
- Changing the sign-out cache deletion rule.

## Requirements (locked)

| Id | Given | When | Then |
| --- | --- | --- | --- |
| R1 | A signed-in account has cached progress with `completed=4`, `xp=80`, `bestWpm=52`, and the page still holds initial zero progress | The first effect pass runs before the restore effect reads the cache | The cache still holds `completed=4`, `xp=80`, `bestWpm=52`; the restore effect reads those values |
| R2 | The current account's cache has been restored | The cache write effect runs for that account | The write is allowed and the restored progress stays in the cache |
| R3 | Progress for account A is loaded and `userId` is now account B before B is restored | The cache write effect runs | No write happens for B; once B is restored, only B's progress is written to B's cache |
| R4 | No account is signed in, or no account has been restored yet | The cache write effect runs | No cache write happens |

## Decision and tradeoffs

Chosen: track the hydrated account id in `LearnPage` state and allow cache
writes only through a small pure gate `canWriteProgressCache(userId,
hydratedUserId)` in `progressServer.ts`. The restore effect sets progress
and the hydrated id together after reading the cache. Initial progress is
shown when the account has no cache.

| Option | Cost | Why not chosen |
| --- | --- | --- |
| Reorder the effects | One line move | The write effect still runs in the same commit with the stale zero progress, so the cache is still overwritten |
| Write the cache inside `finish`, `refreshProgress`, and the daily reset | No gate state | Spreads the same rule across three call sites and is easy to miss in a new progress update |
| Merge the cache with existing data before writing | Extra merge rules | Masks the overwrite instead of preventing it, and conflicts with "the cache is replaced wholesale" |
| Add a React DOM test renderer dependency | New dependency | The project has no DOM test runner; a pure gate keeps the rule testable in the existing node test suite |

## Tasks

| Task | Plan / requirement | Done when |
| --- | --- | --- |
| T1: Regression tests | R1, R2, R3, R4 | `tests/progress-server.test.mjs` proves the first effect pass keeps the cached values and that the gate rejects signed-out, unhydrated, and cross-account writes |
| T2: Cache write gate and restore state | R1-R4 | `canWriteProgressCache` is exported from `progressServer.ts`; `LearnPage` gates the write effect on the hydrated user, sets the hydrated user with the restored progress, and resets it on sign-out |
| T3: Docs | R1-R4 | `docs/systems/client-app.md` describes the hydration rule; this plan records the checks |

## Risks

- **Stale cache after restore**: progress updates that happen after hydration
  still write the cache, because the gate only blocks writes before restore.
- **User switch race**: a server fetch for the previous account that lands
  after a switch is a separate, existing race and is not changed here.

## Validation

- `tests/progress-server.test.mjs` passed: 13 tests, including 2 new regression
  tests. The new test failed first because `canWriteProgressCache` did not
  exist yet.
- `npm run test:lesson` passed: 68 tests.
- `npm run typecheck`, `npm run build`, and `npm run lint` passed (0 errors,
  7 pre-existing warnings).
- Browser check on the dev app with a temporary local sign-in stub and seeded
  cached progress (`completed=4`, `xp=80`, `bestWpm=40`) while the server
  request failed: the first paint showed 80 XP, 40 best WPM, a 1-day streak,
  and level 5 unlocked; the saved cache kept its values. The stub was reverted
  and the seeded data removed after the check.

## Rollout and rollback

Client-only change. Rollback is a revert of the branch; the cache key and
format do not change.
