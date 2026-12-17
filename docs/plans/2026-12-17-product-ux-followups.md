# Plan: product and UX follow-ups

- Status: done
- Owner: engineering
- Created: 2026-12-17
- Target: turn the ranked product/UX follow-ups into small, testable client features that follow the existing design system

## Problem

The daily league and quests loop is now real, but the product still has gaps
that make the first session, the result screen, and daily practice feel less
complete than the rest of the app:

- A new learner lands on the path with no guidance and no placement check.
- The lesson result screen does not show the daily loop it just changed.
- The streak has no warning, no local-day explanation, and no clear next action.
- There is no short timed sprint for a quick practice break.
- Results cannot be shared, and there is no invite link.
- Achievements and milestones are not visible.
- Friends cannot be followed on the daily board.
- Practice only offers unlocked lessons; custom text and keyboard layouts are missing.

## Goals

- Keep every follow-up client-side and derived from existing progress, league,
  and profile data. Add no new backend endpoint, database table, or dependency.
- Follow the design system: purple for structure, orange for the main action,
  green for progress, amber for attention, red for errors; Fredoka headings,
  Nunito body; motion values from `motion/tokens.ts`; reduced-motion support.
- Put pure rules in small modules with node tests, and keep UI in focused
  components or pages.
- Keep each commit buildable and the relevant tests passing.

## Non-goals

- Server-side friend leagues, chat, or invitations.
- Rewriting the typing engine or the server progress model.
- Changing XP, stars, or league ranking rules.
- Adding a new dependency or a backend migration.

## Requirements (locked)

| Id | Given | When | Then |
| --- | --- | --- | --- |
| R1 | A learner has no completed lessons and has not finished onboarding | They open Learn | A guided onboarding card offers a goal, experience level, and a short placement check; finishing it saves the choice on this device and can start the recommended lesson |
| R2 | A learner finishes a lesson | The result screen opens | It shows the streak, daily quest progress, league status, and next actions (next lesson, quests, league) |
| R3 | A learner has a streak and has not practiced today | They view the progress panel | It shows the streak at risk, the time left in their local day, and a practice action; leagues and quests state their UTC reset clearly |
| R4 | A learner opens Practice | They choose the sprint | A 60-second timed sprint runs with live WPM and accuracy, ends at zero, and shows a result with a local best |
| R5 | A learner finishes a lesson | They choose Share result | A result card can be shared or copied, and an invite link can be copied; the card contains no email or raw seconds |
| R6 | A learner opens Profile | They view achievements | Earned and locked milestones show progress from existing totals |
| R7 | A learner is on Leagues | They add a friend handle | The friend is saved on this device and highlighted on today's board when present; the page explains the top-20 limit |
| R8 | A learner opens Practice or Settings | They choose a keyboard layout or enter custom text | The layout changes the on-screen keyboard guide; custom text runs a practice session without changing server progress |

## Decisions

- **Client-only features.** All new data is derived from `Progress`, the daily
  league payload, or local device settings. No server contract changes.
- **Local storage keys are versioned and per device.** Onboarding, sprint best,
  friends, keyboard layout, and cached handle use `rugo-*` keys and tolerate
  storage failures.
- **Streak day is local; league and quest day is UTC.** The UI states both
  boundaries instead of pretending they are the same.
- **Placement is a recommendation, not a server skip.** The check recommends a
  level; starting it uses the normal lesson flow, and skipped levels become
  unearned on the server snapshot.
- **Friends are a local watch list.** The daily API returns the top 20, so the
  page says that friends outside the top 20 are not shown.
- **Custom practice and sprint do not write progress.** They are practice
  tools; only normal lessons update the server.

## Architecture map

- `client/app/src/dayBoundary.ts`, `streak.ts`: local/UTC day keys, reset
  countdowns, streak summary.
- `client/app/src/achievements.ts`: milestone definitions and progress.
- `client/app/src/share.ts`: result text, invite link, clipboard/share helper.
- `client/app/src/dailyLoop.ts`: result-screen daily summary.
- `client/app/src/onboarding.ts`: onboarding state, placement recommendation.
- `client/app/src/sprint.ts`: sprint texts, timer result, local best.
- `client/app/src/friends.ts`: local friend handles and board filtering.
- `client/app/src/keyboardLayouts.ts`: QWERTY, Dvorak, and Colemak guides.
- `client/app/src/customPractice.ts`: custom text validation and stats.
- `client/app/src/components/Onboarding.tsx`, `Achievements.tsx`,
  `ShareResultCard.tsx`, `CustomPractice.tsx`: focused UI.
- `client/app/src/pages/SprintPage.tsx`: timed sprint page.
- `client/app/src/pages/LearnPage.tsx`, `Lesson.tsx`, `LessonResult.tsx`,
  `ProgressPanel.tsx`, `ProfilePage.tsx`, `LeaguesPage.tsx`,
  `PracticePage.tsx`, `SettingsPage.tsx`: wiring.

## Tasks

1. Add day-boundary and streak helpers with tests.
2. Show streak status and local/UTC clarity in the progress panel.
3. Add achievements model and profile badges.
4. Add share helpers and result share card.
5. Add daily-loop summary to lesson results.
6. Add guided onboarding and placement check.
7. Add 60-second typing sprint.
8. Add local friend watch list on Leagues.
9. Add keyboard layout choice.
10. Add custom text practice.
11. Update system docs and plan status.

All tasks are complete. The work is in 16 commits on `dev/product-ux-followups`,
stacked on `dev/daily-leagues-quests` (PR #50).

## Validation

- `npm run test:lesson`: passed (121 tests).
- `npm run typecheck`: passed (app, site, Go vet).
- `npm run build`: passed (Vite chunk-size warning only).
- `npm run lint`: 0 errors, 7 pre-existing warnings.
- Browser check at 1280×720 and a 390×844 viewport: onboarding welcome,
  goal, experience, placement, and result steps; Practice cards; Sprint setup
  and result; custom text setup, active practice, and result; Dvorak guide and
  finger hints; Profile achievements; Settings layout selector and sidebar
  layout label; Leagues signed-out gate; desktop and phone navigation.
- Signed-in browser check against a temporary local mock API at 1280×720:
  streak-at-risk warning in the progress panel turning safe after a lesson;
  Leagues daily board, friend watch list validation, friend highlighting,
  off-board status, and removal; Profile achievements with account stats;
  lesson completion flushing before fetching daily league rank; DailyLoopCard
  rank and quest/league navigation; ShareResultCard clipboard sharing and
  `/u/<handle>` invite link; desktop mascot clearance below `Settings`.
