# Client app

- Location: `client/app`
- Package: `@kit/app`
- Runtime: browser
- Stack: React 19, Vite, TypeScript
- Responsibility: the typing course interface, local progress, and sound

## Rendering flow

`App` sets the motion defaults and wraps `LearnPage` in the auth and sound providers. `LearnPage` owns all page state and renders one of the screens, with the sidebar, progress panel, and storage notice around it; `AuthDialogHost` sits beside it so any surface can open the shared sign-in form.

```
App (MotionConfig)
└── AuthProvider
    └── SoundProvider
        ├── LearnPage
        ├── Sidebar            navigation, sound toggle, layout label
        ├── LearningPath       the 65-level path          (page = Learn)
        ├── PracticePage       warm-up exercise           (page = Practice)
        ├── SettingsPage       build version              (page = Settings)
        ├── InfoPage           Leagues, Quests, Profile   (other pages)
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
| `Profile` | `InfoPage` | Totals, best speed, archived course history |
| `Settings` | `SettingsPage` | Build version |

Leaving a lesson returns to the path. `window.scrollTo(0, 0)` runs on every navigation.

## State

`LearnPage` holds `page`, `direction` (which way the next page should slide), `lesson`, `loadingLesson`, `justCleared` (the level whose burst plays on the path), and `progress`. Lessons run `startLesson` -> `LessonLoading` -> `Lesson` -> `finish`, and `finish` is the only writer of scored progress: it raises the completed count, keeps the best stars, awards the 20 XP first-clear bonus, updates best WPM, and records today's totals and streak date.

Progress is read once through `readProgress`, which reads the active blob (`rugo-progress`), migrates older stored shapes (`courseProgress.ts`), and sanitises star arrays before use.

## Storage

Local storage under `rugo-progress` stays the source of truth: completed levels, stars, XP, best WPM, activity dates, and daily totals. A failed write surfaces the "Progress could not be saved" notice. Daily totals reset when the calendar day changes, checked by a one-minute timer and on `visibilitychange`.

A device holds one blob but can remember whose it is. `rugo-progress-owner` names the account that owns the active blob, and `rugo-progress:account:<user id>` stashes the other account's copy (`progressAccounts.ts`). Anonymous progress is adopted by the first account that signs in. Signing into a different account stashes the outgoing blob under its owner and starts from that account's own stash, so a shared device never uploads one account's clears to another; the stash is deleted once restored.

Signed-in accounts also get a server copy. `finish` posts one completion (`progressSync.ts`) with a `completion_id`, and signing in fetches `/v1/progress` and folds it in with `mergeServerProgress` (`progressMerge.ts`). The merge only raises values: a device can hold clears the server has not seen, so totals take the larger side.

Signing in also uploads those local-only clears: `progressToImport` lists levels the account lacks or has with fewer stars, and `PUT /v1/progress` stores them together with the device's `lessons`, `seconds`, and `best_wpm` in one request. The server carries the lessons and seconds its level rows cannot explain, so a second device shows the same totals as the device that imported instead of only its cleared-level count. Activity dates and today's totals stay local.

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
