# Client app

- Location: `client/app`
- Package: `@rugo/app`
- Runtime: browser
- Stack: React 19, Vite, TypeScript
- Responsibility: the typing course interface, server-held progress, public profile settings, and sound

## Rendering flow

`App` sets the motion defaults and reads `window.location.pathname`. A `/u/{handle}` deep link renders the standalone read-only `PublicProfilePage`; every other path wraps `LearnPage` in the auth and sound providers. `LearnPage` owns all page state and renders one of the screens, with the sidebar, progress panel, and storage notice around it; `AuthDialogHost` sits beside it so any surface can open the shared sign-in form.

```
App (MotionConfig)
├── /u/{handle} -> PublicProfilePage (read-only, no auth)
└── AuthProvider
    └── SoundProvider
        ├── LearnPage
        ├── Sidebar            navigation, sound toggle, layout label
        ├── LearningPath       the 65-level path          (page = Learn)
        ├── PracticePage       warm-up exercise           (page = Practice)
        ├── ProfilePage        stats and public settings  (page = Profile)
        ├── SettingsPage       build version              (page = Settings)
        ├── LeaguesPage        daily UTC league            (page = Leagues)
        ├── QuestsPage         daily quests               (page = Quests)
        ├── ProgressPanel      XP, streak, daily goals
        └── AuthDialogHost     shared sign-in dialog
```

## Pages

| Page | Component | Contents |
| --- | --- | --- |
| `Learn` | `LearningPath` | Chapter and level nodes, unlock state, best stars |
| `Practice` | `PracticePage` | Home-row warm-up |
| `Leagues` | `LeaguesPage` | Current UTC-day top 20, live reset countdown, own rank, opt-out notice |
| `Quests` | `QuestsPage` | Four daily quests from today's lessons, best WPM, and typing time |
| `Profile` | `ProfilePage` | Handle, display name, avatar, visibility, stats, archived course history |
| `Settings` | `SettingsPage` | Build version |

Leaving a lesson returns to the path. `window.scrollTo(0, 0)` runs on every navigation.

## State

`LearnPage` holds `page`, `direction` (which way the next page should slide), `lesson`, `loadingLesson`, `justCleared` (the level whose burst plays on the path), and `progress`. Lessons run `startLesson` -> `LessonLoading` -> `Lesson` -> `finish`. `finish` is the only writer of scored progress: it saves the completion to a per-account pending queue first, shows an optimistic view, then sends it and refetches the server snapshot, which replaces the view. The server decides stars, XP, completion counts, today's totals, and streak dates; the client never decides them on its own.

On sign-in, `LearnPage` loads progress only from the server: it fetches `GET /v1/progress`, derives display state with `progressFromSnapshot` (`progressServer.ts`), and shows the per-account cache only until that fetch lands. There is no merge-on-sign-in any more.

## Storage

The server (CockroachDB) is the source of truth for progress. The browser keeps only a per-account cache of the last server snapshot (`rugo-progress-cache-<user_id>`, replaced wholesale on every fetch and deleted on sign-out) and a per-account pending-completion queue (`rugo-pending-<user_id>`). A cache never wins a disagreement; it exists so the path renders instantly and a lesson can finish offline. Daily totals come from the snapshot's own day slice.

`finish` queues the completion with its `completion_id` saved before its first send, then sends it (`progressSync.ts`). A retry after a dropped response is the same completion, and the server counts it once. Pending entries retry on sign-in load, on `online`, and when the tab becomes visible again. A failed cache write surfaces the storage-unavailable notice.

One-time import: if an old `rugo-progress` blob exists on sign-in, `progressServer.ts` parses it (migrations and sanitizers run only inside that one-time reader), uploads its cleared levels, totals, and activity dates once with `PUT /v1/progress`, and clears the blob only after the server accepts it. The server never fabricates a daily rollup from imported dates. After cutover the PostgreSQL progress tables are read-only history; progress is written only in CockroachDB.

## Daily league and quests

`LeaguesPage` fetches `GET /v1/leagues/daily` through `leagueApi.ts` and parses the payload with `parseDailyLeague` in `league.ts`. It shows the top three podium, ranks 4–20, the signed-in learner's own card, and a live countdown from the server `resets_at` timestamp. When the countdown reaches zero the page fetches once for the new UTC day; the reset key prevents a loop if the clocks disagree. The page has distinct signed-out, loading, expired-session, unavailable-with-retry, empty-board, ready, opted-in, and opted-out states. Choosing **Profile settings** on an opt-out notice navigates to Profile. Only lessons, best WPM, and XP for today are shown; seconds and email never reach the client.

Quests are derived on the client by `dailyQuests` in `quests.ts` from the existing `todayLessons`, `todaySeconds`, and `todayBest` totals: finish one lesson, finish three lessons, reach 40 WPM, and type for ten minutes. `QuestsPage` shows a done count, per-quest progress, a next-quest hint, a start-next-lesson action, a link to the league, and a sign-in note. Quests add no rewards or server writes; they reset with the same UTC-day totals. `npm run test:lesson` covers the countdown, day label, payload parser, and quest rules.

## Profile

`ProfilePage` reads `GET /v1/profile` when the account can supply a token (`profileApi.ts`). The first read creates the server row with a generated handle, so the page is useful before the account picks one. The form patches the handle, display name, avatar URL, visibility, and leaderboard opt-in; the server validates and returns the fresh profile plus stats, which replace the form values. The form states that appearing on the daily leaderboard needs a public profile and the checked **Show me on leaderboards** box. A profile opened during sign-in also refreshes when the one-time device import settles, so its stats do not keep the snapshot fetched before the import landed.

A signed-out visitor sees this device's totals and a sign-in prompt instead of the form. If the API is unreachable, the page keeps showing local stats and an inline error rather than an empty page. The profile page never shows the account email. Archived course history, which has no server copy, stays on this page.

A public profile has its own deep link at `/u/{handle}`. `PublicProfilePage` fetches `GET /v1/profiles/{handle}` without a token and shows only the public handle, display name, avatar, stats, and weekly totals; it does not mount the auth or sound providers. Private and missing profiles both return `404 profile_not_found`, and the page uses one generic "Profile not available" state so it does not reveal which one it is.

When the saved profile is public, `ProfilePage` shows a **Share profile** section with the absolute `/u/{handle}` link, a copy button, and a **View** action. A private profile shows only the hint to make it public. `nginx.conf.template` already falls back to `index.html`, so opening a shared link directly resolves to the SPA.

## Lesson internals

`components/lesson` holds the typing engine: prompt rendering, per-character comparison, WPM and accuracy calculation, correction handling, star scoring, and the results screen. `curriculum.ts` supplies chapters, levels, and authored examples; `npm run test:lesson` covers those rules.

## Accounts

`src/auth/` holds the Cognito calls, the local session exchange, and `AuthProvider`. The dialogs cover log in, sign up, email confirmation, a password reset (`ForgotPassword` then `ConfirmForgotPassword`, followed by an automatic sign-in), and a 30-second resend cooldown. The form shows the pool's real password policy (12 characters, upper, lower, number, symbol) as live checks, and the password field has a show/hide control.

## Loading states

`components/Skeleton.tsx` is the shared shimmer placeholder. It covers the account control while the stored session is exchanged, and the preparation screen previews the shape of the upcoming exercise with a few skeleton lines and stat blocks. Skeletons are hidden from assistive technology and stop shimmering under reduced motion.

## Motion

`src/motion/` holds the timing system: `tokens.ts` defines the durations, one easing curve, three springs, and the page and list variants, and `AnimatedNumber` counts a value up. Every animation takes its numbers from there.

The page body is a `motion.div.page-slot` keyed by page and swapped through `AnimatePresence mode="wait"`; the wrapper carries the column sizing that the screen used to own.

Starting a lesson opens a full-screen curtain from the control that was pressed (`LessonLaunch`), carrying the chapter, level name, round count and WPM goal while the preparation screen starts underneath. The intro screens exit upward, and the first round assembles its header, exercise, keyboard and actions in sequence. Later rounds swap as one unit. The curtain is skipped entirely under reduced motion. Feedback animations (typing, combo, buttons) stay under 400 ms and animate only transform and opacity. Infinite ambient motion is limited to the current-level halo, the START bob, the streak flame, and Rugo.

`MotionConfig reducedMotion="user"` removes transform animations for readers who ask for reduced motion; CSS-only effects carry their own `prefers-reduced-motion` block. Nothing in CSS sets a `transform` transition on an element framer-motion drives.

## Sound

`SoundProvider` exposes `enabled`, `toggle`, and `play`. `components/sound` maps cues to locally generated clips played through Howler.js. `SoundToggle` appears in the sidebar, in lessons, and on results.

## Build version

`vite.config.ts` reads the root `package.json` and defines `__APP_VERSION__`, which `SettingsPage` renders under **Settings → Build Version**.

## Checks

```bash
npm run typecheck
npm run lint
npm run test:lesson
```

Course behavior is documented in [`learning-path.md`](learning-path.md).
