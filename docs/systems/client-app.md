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
        ├── LearningPath       the 65-level path + onboarding (page = Learn)
        ├── PracticePage       warm-up, sprint, custom text  (page = Practice)
        ├── SprintPage         60-second typing sprint      (page = Sprint)
        ├── ProfilePage        stats, achievements, settings (page = Profile)
        ├── SupportPage        ticket form, category filters, local history, JSON download (page = Support)
        ├── SettingsPage       keyboard layout, build version (page = Settings)
        ├── LeaguesPage        daily UTC league + friends    (page = Leagues)
        ├── QuestsPage         daily quests                 (page = Quests)
        ├── ProgressPanel      XP, streak, daily goals, next milestone
        └── AuthDialogHost     shared sign-in dialog
```

## Pages

| Page | Component | Contents |
| --- | --- | --- |
| `Learn` | `LearningPath` | Chapter and level nodes, unlock state, best stars, onboarding and placement card |
| `Practice` | `PracticePage` | Replay unlocked lessons, 60-second sprint entry, custom-text entry |
| `Sprint` | `SprintPage` | 60-second timed sprint with live WPM, accuracy, and a local best |
| `Leagues` | `LeaguesPage` | Current UTC-day top 20, live reset countdown, own rank, opt-out notice, local friend watch list |
| `Quests` | `QuestsPage` | Four daily quests from today's lessons, best WPM, and typing time |
| `Profile` | `ProfilePage` | Handle, display name, avatar, visibility, stats, achievements, share profile, archived course history |
| `Support` | `SupportPage` | Bug, feature, and account issue ticket form; local history with category filters; JSON download and copy |
| `Settings` | `SettingsPage` | Keyboard layout choice (QWERTY, Dvorak, Colemak), build version |

Leaving a lesson returns to the path. `window.scrollTo(0, 0)` runs on every navigation.

## State

`LearnPage` holds `page`, `direction` (which way the next page should slide), `lesson`, `loadingLesson`, `justCleared` (the level whose burst plays on the path), and `progress`. Lessons run `startLesson` -> `LessonLoading` -> `Lesson` -> `finish`. `finish` is the only writer of scored progress: it saves the completion to a per-account pending queue first, shows an optimistic view, then sends it and refetches the server snapshot, which replaces the view. The server decides stars, XP, completion counts, today's totals, and streak dates; the client never decides them on its own.

On sign-in, `LearnPage` loads progress only from the server: it fetches `GET /v1/progress`, derives display state with `progressFromSnapshot` (`progressServer.ts`), and shows the per-account cache only until that fetch lands. There is no merge-on-sign-in any more.

## Storage

The server (CockroachDB) is the source of truth for progress. The browser keeps only a per-account cache of the last server snapshot (`rugo-progress-cache-<user_id>`, replaced wholesale on every fetch and deleted on sign-out) and a per-account pending-completion queue (`rugo-pending-<user_id>`). A cache never wins a disagreement; it exists so the path renders instantly and a lesson can finish offline. Daily totals come from the snapshot's own day slice.

`finish` queues the completion with its `completion_id` saved before its first send, then sends it (`progressSync.ts`). A retry after a dropped response is the same completion, and the server counts it once. Pending entries retry on sign-in load, on `online`, and when the tab becomes visible again. A failed cache write surfaces the storage-unavailable notice.

One-time import: if an old `rugo-progress` blob exists on sign-in, `progressServer.ts` parses it (migrations and sanitizers run only inside that one-time reader), uploads its cleared levels, totals, and activity dates once with `PUT /v1/progress`, and clears the blob only after the server accepts it. The server never fabricates a daily rollup from imported dates. After cutover the PostgreSQL progress tables are read-only history; progress is written only in CockroachDB.

## Local preferences and onboarding

These values stay on this device and tolerate blocked or broken storage:

- `rugo-onboarding-v1`: goal, experience, placement WPM, recommended level, and completion time.
- `rugo-sprint-best-<user_id|guest>`: best 60-second sprint WPM per account or guest.
- `rugo-friends-v1`: up to 8 friend handles for the league watch list.
- `rugo-keyboard-layout-v1`: `qwerty`, `dvorak`, or `colemak`.
- `rugo-profile-handle-v1`: last valid public handle, used for invite links.
- `rugo-support-tickets-v1`: up to 20 recent support tickets on this device. Submitting also emails a copy to support.

When a learner has no completed lessons and no saved onboarding, `Onboarding`
shows a four-step card on the learning path. The placement check recommends a
chapter from speed and experience; starting it uses the normal lesson flow, so
skipped levels stay unearned. Skipping the card saves no choice and hides it for
that device.

## Daily league and quests

`LeaguesPage` fetches `GET /v1/leagues/daily` through `leagueApi.ts` and parses the payload with `parseDailyLeague` in `league.ts`. It shows the top three podium, ranks 4–20, the signed-in learner's own card, and a live countdown from the server `resets_at` timestamp. When the countdown reaches zero the page fetches once for the new UTC day; the reset key prevents a loop if the clocks disagree. The page has distinct signed-out, loading, expired-session, unavailable-with-retry, empty-board, ready, opted-in, and opted-out states. Choosing **Profile settings** on an opt-out notice navigates to Profile. Only lessons, best WPM, and XP for today are shown; seconds and email never reach the client.

Quests are derived on the client by `dailyQuests` in `quests.ts` from the existing `todayLessons`, `todaySeconds`, and `todayBest` totals: finish one lesson, finish three lessons, reach 40 WPM, and type for ten minutes. `QuestsPage` shows a done count, per-quest progress, a next-quest hint, a start-next-lesson action, a link to the league, and a sign-in note. Quests add no rewards or server writes; they reset with the same UTC-day totals. `npm run test:lesson` covers the countdown, day label, payload parser, and quest rules.

Leagues also shows `FriendLeague`, a local watch list of up to 8 handles. A friend on the top-20 board gets a **Friend** chip and a highlighted row; the page explains that the daily API returns only the top 20, so a friend outside it is not shown. The list is stored on this device and is never sent to the server.

## Streak, results, and sharing

`ProgressPanel` shows the current streak, the week's activity dots, and a local-day note. When the learner has a streak and has not practiced today, it shows the streak at risk, the time left in their local day, and a **Start a lesson** action. Leagues and quests reset at midnight UTC; the panel states both boundaries so the two days do not look like a bug.

After a lesson, `DailyLoopCard` on `LessonResult` shows the updated streak, daily quest progress, league status, and actions to start the next lesson, open quests, or open the league. `ShareResultCard` builds short result text and an invite link from the cached handle; it uses the native share sheet when available and falls back to clipboard copy. The text never includes email or raw seconds.

## Achievements

`achievements.ts` defines 15 milestones from existing progress: lesson count, cleared levels, best WPM, XP, streak length, and daily practice. `ProfilePage` renders earned and locked badges with progress bars, and `ProgressPanel` shows the next milestone. Achievements add no rewards, storage, or server calls.

## Practice modes

`PracticePage` still lists unlocked lessons for replay. It also offers a 60-second sprint and custom text practice. The sprint starts its timer on the first key, shows live WPM, accuracy, and time left, stops at zero, and keeps a local best per account. Custom text accepts a sentence, paragraph, or code snippet up to 600 characters, keeps paste blocked during the run, and shows WPM, accuracy, correct keys, and time. Neither mode writes progress or XP. The keyboard layout setting changes only the on-screen keyboard guide and finger hints; physical keyboard settings stay untouched.

## Support tickets

`SupportPage` is reachable from the `Support` navigation item. A learner picks
`Bug`, `Feature request`, or `Account issue`, enters a title and description,
and can add steps and expected behavior where they apply. On submit,
`support.ts` validates the draft, builds a schema version 1 ticket, and
`downloadSupportTicket` immediately saves a JSON file named
`rugo-ticket-<category>-<date>-<suffix>.json`. The same helper backs the
**Download JSON** action on each history card; **Copy JSON** copies the same
text to the clipboard.

The ticket contains normalized fields, a UTC `created_at`, status `open`, tags,
category-specific `agent` instructions and checks, and a whitelisted `context`
(app version, route, locale, viewport, signed-in state, cached public handle,
keyboard layout, and progress totals). It never reads or includes the account
email, password, access token, authorization header, or raw browser storage.
The local history is stored in `rugo-support-tickets-v1`, keeps the newest 20
tickets, deduplicates by ticket id, filters by category with live counts, and
tolerates malformed or blocked storage. When storage is blocked the page keeps
the just-created ticket in memory and still downloads it.

On submit, the page also posts the ticket to `POST /v1/support/tickets` through
`supportApi.ts`. The API validates the ticket and queues it in `outbox_events`
for the existing mailer to send to `SUPPORT_EMAIL` (default
`galletoandre94@gmail.com`). If the API or email queue is unavailable, the
downloaded JSON file remains the fallback and the page says so. The page shows
separate notices for the download/history result and the email delivery
result.

## Profile

`ProfilePage` reads `GET /v1/profile` when the account can supply a token (`profileApi.ts`). The first read creates the server row with a generated handle, so the page is useful before the account picks one. The form patches the handle, display name, avatar URL, visibility, and leaderboard opt-in; the server validates and returns the fresh profile plus stats, which replace the form values. The form states that appearing on the daily leaderboard needs a public profile and the checked **Show me on leaderboards** box. A profile opened during sign-in also refreshes when the one-time device import settles, so its stats do not keep the snapshot fetched before the import landed.

The page also shows the local achievements, and saving or loading a profile updates the cached handle for invite links.

A signed-out visitor sees this device's totals and a sign-in prompt instead of the form. If the API is unreachable, the page keeps showing local stats and an inline error rather than an empty page. The profile page never shows the account email. Archived course history, which has no server copy, stays on this page.

A public profile has its own deep link at `/u/{handle}`. `PublicProfilePage` fetches `GET /v1/profiles/{handle}` without a token and shows only the public handle, display name, avatar, stats, and weekly totals; it does not mount the auth or sound providers. Private and missing profiles both return `404 profile_not_found`, and the page uses one generic "Profile not available" state so it does not reveal which one it is.

When the saved profile is public, `ProfilePage` shows a **Share profile** section with the absolute `/u/{handle}` link, a copy button, and a **View** action. A private profile shows only the hint to make it public. `nginx.conf.template` already falls back to `index.html`, so opening a shared link directly resolves to the SPA.

## Lesson internals

`components/lesson` holds the typing engine: prompt rendering, per-character comparison, WPM and accuracy calculation, correction handling, star scoring, and the results screen. `curriculum.ts` supplies chapters, levels, and authored examples; `npm run test:lesson` covers those rules. The on-screen `TypingKeyboard` takes the chosen layout's rows, home keys, and finger hints, and keeps focus outlines and reduced-motion behavior.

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
