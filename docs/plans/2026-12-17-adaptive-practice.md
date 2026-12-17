# Plan: adaptive practice from per-key error history

- Status: done
- Owner: engineering
- Created: 2026-12-17
- Target: a practice mode that turns the learner's own mistakes into targeted drills, so the app's hardest feature is a real algorithm instead of another list

## Problem

The course tracks mistakes only inside one round, shows the worst key on the
results screen, and then throws the history away. Every replay is drawn at
random from the level's bank. A learner who misses `q` and `z` every time gets
no different practice from someone who misses nothing.

The rest of the product is strong: server-held progress, idempotent
completions, offline retry, outbox encryption, revocation fanout. But the
practice loop itself is still "pick a lesson, get random rounds".

## Goals

- Keep a per-key error model on the device, fed by every finished attempt.
- Rank weak keys with a fair score that does not overreact to one miss.
- Build a 10-round smart practice session from authored course snippets that
  packs the weak keys and stays varied.
- Show the weakest keys on the Practice page and let the learner start the
  session there.
- Add no server change and no new dependency.

## Non-goals

- Syncing the key model between devices or accounts (the server has no key
  data and this plan does not add a migration).
- Generating new sentences from scratch. Every drill is an authored snippet.
- Changing stars, XP, completion rules, or the normal lesson flow.
- Composing multi-key bigram drill text beyond scoring existing snippets.

## Requirements (locked)

| Id | Given | When | Then |
| --- | --- | --- | --- |
| R1 | A finished attempt with text `aab` and mistake count `{a: 1}` | The attempt is recorded into a key model | Every expected character adds one attempt, every positive mistake count adds errors for that key, and the input model is not changed |
| R2 | A key model where key `c` has fewer than 3 attempts and key `n` has 0 errors | Weak keys are ranked | `c` and `n` are not in the ranking; keys at or above 3 attempts with at least 1 error are ordered by smoothed error rate `(errors + 1) / (attempts + 2)`, then by error count, then by key name |
| R3 | A key model with weak keys `q`, `z`, `x` | Smart rounds are built with a seeded random source | 10 unique authored snippets are returned, no chapter-level group contributes more than 2 picks while 5 or more groups qualify, and the mean weak-key coverage is more than twice the pool average |
| R4 | An empty key model | Smart rounds are built | 10 unique authored snippets are returned as a general mix |
| R5 | A saved key model, corrupt JSON, or storage that throws | The model is read or written | Valid keys round-trip under `rugo-key-model`; corrupt or refused storage reads as an empty model and never throws into a lesson |
| R6 | A learner with weak keys on the Practice page | The learner starts smart practice | Ten targeted rounds run in the existing lesson engine; each finished attempt updates the model; the session awards no stars, XP, or completion; closing returns to Practice |

## Decision and tradeoffs

Chosen: a pure client-side engine (`components/lesson/adaptive.ts`) plus a thin
storage module (`adaptiveStore.ts`), reusing the existing `Lesson` engine with
an `adaptive` prop.

| Option | Cost | Why not chosen |
| --- | --- | --- |
| Store the key model on the server in CockroachDB | Needs a migration, an API, merge rules, and auth on the practice path | The signal is useful per device and cheap to rebuild; adding a server table is larger than the feature |
| Generate drill text from weak keys at runtime | Can produce awkward strings and needs a word list | Authored snippets already exist (650+) and read well; scoring them gets the targeting without low-quality text |
| New standalone practice component | Duplicates round timing, sound, results, and scoring rules | Reusing `Lesson` keeps one engine and one set of rules; the added prop is small and inert for normal lessons |
| Pick by raw error count | A key that appears often in text always wins | Laplace-smoothed error rate compares keys fairly regardless of exposure, and a minimum of 3 attempts hides noise |

Implicit tradeoff surfaced: the key model lives in `localStorage` on the device,
not on the account, so it does not follow a learner to a second device and is
not covered by server backups. That is accepted for this plan; the practice
path still requires sign-in (same as lessons) so progress stays consistent.

## Tasks

| Task | Plan / requirement | Done when |
| --- | --- | --- |
| T1: Pure key model and ranking | Decision; R1, R2 | `adaptive.ts` has `recordAttempt`, `weakestKeys`, `sanitizeKeyModel`; tests prove counts, immutability, smoothing, tie-breaks, and minimum attempts |
| T2: Adaptive round selection | Decision; R3, R4 | `adaptiveRounds` scores the authored pool by weighted weak-key coverage with a length scale and per-group cap; seeded tests prove coverage, uniqueness, determinism, and empty-model fallback |
| T3: Device storage | Decision; R5 | `adaptiveStore.ts` reads/writes `rugo-key-model`; tests cover round-trip, corrupt JSON, and throwing storage |
| T4: Lesson hook and adaptive mode | R6 | `Lesson` accepts `onAttempt` and `adaptive`; every finished attempt is reported once; adaptive sessions keep targeted rounds on retry and skip stars/XP/completion |
| T5: Practice page integration | R6 | `LearnPage` keeps the model in state and `localStorage`; `PracticePage` shows the weakest keys and starts smart practice behind the sign-in gate |
| T6: Docs | R1–R6 | `docs/systems/learning-path.md`, `docs/systems/client-app.md`, `docs/plans/README.md`, and `README.md` describe the feature and its limits |

## Risks

- **Weak-key overfitting**: one round with many `e`s can make `e` look weak.
  The 3-attempt floor and smoothing reduce this; the model keeps accumulating,
  so a later clean round pulls the score back down.
- **Storage refusal**: private browsing can block `localStorage`. Every access
  is wrapped; a refused write means smart practice falls back to the general
  mix on the next visit.
- **Adaptive session looks like a level**: the result screen uses an override
  title and has no next-lesson button; the completion path is not called, so
  server progress cannot change.

## Validation

- `npm run test:lesson` passed: 78 tests, including 9 adaptive tests.
- `npm run typecheck` passed: app, web, and Go vet.
- `npm run build` passed: app, web, and Go API bundle.
- Browser check on the dev app passed with seeded key data:
  - The Practice card showed the weak key chips and enabled Start.
  - Smart practice opened with the "Smart practice" heading, 10 rounds, the
    computed WPM goal, and 4 allowed mistakes.
  - A passed round moved to the next round and updated the saved key model.
  - A failed round showed "Keep practicing!", retried the same targeted text,
    and added its mistakes to the model.
  - The final passed result showed "Smart practice complete!" with 0 XP and
    returned to Practice, where the chips showed the updated ranking.
  - The sign-in flow used a temporary local stub for the check and was reverted.
  - Rounds 5 to 10 were completed with synthetic input after the real-input
    checks above.
- Review fixes: keys with 0 errors no longer appear as weak keys, a failed
  adaptive session no longer shows the complete title, and the unused
  `clearKeyModel` helper was removed.

## Rollout and rollback

Client-only change shipped with the app bundle. No migration and no env
change. Rollback is a revert of the branch; the `rugo-key-model` key is
ignored by older builds and can be removed from browser storage.
