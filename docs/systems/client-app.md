# Client app

- Location: `client/app`
- Package: `@rugo/app`
- Runtime: browser
- Stack: React 19, Vite, TypeScript
- Responsibility: the typing course interface, local progress, public profile settings, and sound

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
        ├── InfoPage           Leagues, Quests            (other pages)
        ├── ProgressPanel      XP, streak, daily goals
        └── AuthDialogHost     shared sign-in dialog
```

## Pages

| Page | Component | Contents |
| --- | --- | --- |
| `Learn` | `LearningPath` | Chapter and level nodes, unlock state, best stars |
| `Practice` | `PracticePage` | Home-row warm-up |
| `Leagues` | `InfoPage` | League placeholder until a leaderboard exists |
| `Quests` | `InfoPage` | Today's lessons, best speed, daily goals |
| `Profile` | `ProfilePage` | Handle, display name, avatar, visibility, stats, archived course history |
| `Settings` | `SettingsPage` | Build version |

Leaving a lesson returns to the path. `window.scrollTo(0, 0)` runs on every navigation.

## State

`LearnPage` holds `page`, `direction` (which way the next page should slide), `lesson`, `loadingLesson`, `justCleared` (the level whose burst plays on the path), and `progress`. Lessons run `startLesson` -> `LessonLoading` -> `Lesson` -> `finish`, and `finish` is the only writer of scored progress: it raises the completed count, keeps the best stars, awards the 20 XP first-clear bonus, updates best WPM, and records today's totals and streak date.

Progress is read once through `readProgress`, which migrates older stored shapes (`courseProgress.ts`) and sanitises star arrays before use.

## Storage

Local storage under `rugo-progress` stays the source of truth: completed levels, stars, XP, best WPM, activity dates, and daily totals. A failed write surfaces the "Progress could not be saved" notice. Daily totals reset when the calendar day changes, checked by a one-minute timer and on `visibilitychange`.

Signed-in accounts also get a server copy. `finish` posts one completion (`progressSync.ts`) with a `completion_id`, and signing in fetches `/v1/progress` and folds it in with `mergeServerProgress` (`progressMerge.ts`). The merge only raises values: a device can hold clears the server has not seen, so totals take the larger side.

Signing in also uploads those local-only clears: `progressToImport` lists levels the account lacks or has with fewer stars, and `PUT /v1/progress` stores them together with the device's `lessons`, `seconds`, and `best_wpm` in one request. The server carries the lessons and seconds its level rows cannot explain, so a second device shows the same totals as the device that imported instead of only its cleared-level count. Activity dates and today's totals stay local.

## Profile

`ProfilePage` reads `GET /v1/profile` when the account can supply a token (`profileApi.ts`). The first read creates the server row with a generated handle, so the page is useful before the account picks one. The form patches the handle, display name, avatar URL, visibility, and leaderboard opt-in; the server validates and returns the fresh profile plus stats, which replace the form values. A profile opened during sign-in also refreshes when the local-to-server backfill settles, so its stats do not keep the snapshot fetched before the import landed.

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
