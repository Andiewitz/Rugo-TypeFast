# Client app

- Location: `client/app`
- Package: `@rugo/app`
- Runtime: browser
- Stack: React 19, Vite, TypeScript
- Responsibility: the typing course interface, server-held progress, public profile settings, and sound

## Rendering flow

`App` sets the motion defaults and reads `window.location.pathname`. A `/u/{handle}` deep link renders the standalone read-only `PublicProfilePage`; every other path wraps `LearnPage` in the auth, sound and coach providers. `LearnPage` owns all page state and renders one of the screens, with the sidebar, progress panel, and storage notice around it; `AuthDialogHost` sits beside it so any surface can open the shared sign-in form.

```
App (MotionConfig)
├── /u/{handle} -> PublicProfilePage (read-only, no auth)
└── AuthProvider
    └── CoachProvider → SoundProvider
        ├── BackGuard → LearnPage
        ├── Sidebar            navigation, sound toggle, layout label
        ├── Onboarding         first visit and guided trial
        ├── LearningPath       the 65-level path (page = Learn)
        ├── PracticePage       warm-up, sprint, custom text  (page = Practice)
        ├── SprintPage         60-second typing sprint      (page = Sprint)
        ├── ProfilePage        stats, achievements, settings (page = Profile)
        ├── SettingsPage       daily goal, keyboard layout, build version (page = Settings)
        ├── LeaguesPage        daily UTC league + friends    (page = Leagues)
        ├── QuestsPage         daily quests                 (page = Quests)
        ├── ProgressPanel      XP, streak, daily goals, next milestone
        └── AuthDialogHost     shared sign-in dialog
```

## Pages

| Page | Component | Contents |
| --- | --- | --- |
| `Learn` | `LearningPath` | Coach picker, chapter and level nodes, unlock state, best stars |
| `Practice` | `PracticePage` | Replay unlocked lessons, 60-second sprint entry, custom-text entry |
| `Sprint` | `SprintPage` | 60-second timed sprint with word-aligned match, speed and local records |
| `Leagues` | `LeaguesPage` | Current UTC-day top 20, live reset countdown, own rank, opt-out notice, local friend watch list |
| `Quests` | `QuestsPage` | Four daily quests from today's lessons, best WPM, and typing time |
| `Profile` | `ProfilePage` | Handle, display name, avatar, visibility, stats, achievements, share profile, archived course history |
| `Settings` | `SettingsPage` | Keyboard layout choice (QWERTY, Dvorak, Colemak), build version |

Lesson inputs mount on activation while the surrounding content animates. Back during an attempt opens the pause menu. Passed rounds save on this device. Sprint and Custom use focused history entries without the dashboard. Their dialogs guard Back and active work triggers the browser unload warning. Custom drafts live only in memory.

`courseApi.ts` fetches a published lesson separately from progress sync. `parseLesson` checks edition, stable level key, curriculum position, pass rules and all ten prompts together. If any part fails or the request exceeds 2.4 seconds, a new attempt uses the bundled level. Leaving or changing accounts aborts the request. Saved checkpoints keep their original text.

## State

`LearnPage` holds `page`, `direction` (which way the next page should slide), `lesson`, `loadingLesson`, `justCleared` (the level whose burst plays on the path), and `progress`. Lessons run `startLesson` → `Lesson` → `finish`. The waiting screen appears immediately and runs alongside the request. If the request fails or exceeds 2.4 seconds, the bundled lesson takes over. `finish` is the only writer of scored progress: it saves the completion to a per-account pending queue first, shows an optimistic view, then sends it and refetches the server snapshot, which replaces the view. The server decides stars, XP, completion counts, today's totals, and streak dates; the client never decides them on its own.

On sign-in, `LearnPage` loads progress only from the server: it fetches `GET /v1/progress`, derives display state with `progressFromSnapshot` (`progressServer.ts`), and shows the per-account cache only until that fetch lands. There is no merge-on-sign-in any more.

## Storage

The server (CockroachDB) is the source of truth for progress. The browser keeps only a per-account cache of the last server snapshot (`rugo-progress-cache-<user_id>`, replaced wholesale on every fetch and deleted on sign-out) and a per-account pending-completion queue (`rugo-pending-<user_id>`). A cache never wins a disagreement; it exists so the path renders instantly and a lesson can finish offline. Daily totals come from the snapshot's own day slice.

`finish` queues the completion with its `completion_id` saved before its first send, then sends it (`progressSync.ts`). A retry after a dropped response is the same completion, and the server counts it once. Pending entries retry on sign-in load, on `online`, and when the tab becomes visible again. A failed cache write surfaces the storage-unavailable notice. When queue persistence fails, an in-memory queue preserves the same IDs for this tab. Closing the tab before a successful send can lose these unsaved attempts. Pending results show a sync message and withhold rank. A full snapshot replaces speculative totals even if a response was lost. The snapshot can already contain a queued ID. Adding the queue to the snapshot would double-count that attempt. Validation failures (400 and 422) stay on device for explicit retry and allow later items through. Authentication errors prompt a login. Transient failures preserve queue order. Acknowledged attempts trigger a league refresh. The latest progress request for the active account owns the display.

`syncAccountProgress` coordinates the import, delivery and snapshot read. The page receives the save outcome before the snapshot arrives. In one tab, concurrent sends for the same account and token share the delivery result, including authentication failure. A renewed token or an explicit retry of rejected IDs waits for the current delivery to settle before checking the queue again. Network calls time out after ten seconds each. HTTP 429 pauses the affected operation for the server’s Retry-After interval. Progress and league views explain the pause and retry automatically. Transient completion failures retry after 1, 2, 4 and 8 seconds while preserving the completion ID. Signing out cancels pending timers.

One-time import: if an old `rugo-progress` blob exists on sign-in, `progressServer.ts` parses it (migrations and sanitizers run only inside that one-time reader), uploads its cleared levels, totals, and activity dates once with `PUT /v1/progress`, and clears the blob only after the server accepts it. The server never fabricates a daily rollup from imported dates. After cutover the PostgreSQL progress tables are read-only history; progress is written only in CockroachDB.

## Local preferences and onboarding

These values stay on this device and tolerate blocked or broken storage:

- `rugo-coach-v1:<user_id>` stores one character name per account. Guests use `rugo-coach-v1`.
- `rugo-onboarding-v1`: goal, experience, placement WPM, recommended level, and completion time.
- `rugo-sprint-best-<user_id|guest>`: read-only legacy sprint best.
- `rugo-sprint-v2-<user_id|guest>` stores only the last and best fresh sprint speeds on this device.
- `rugo-friends-v1:<user_id>`: up to 8 friend handles for the league watch list.
- `rugo-keyboard-layout-v1`: `qwerty`, `dvorak`, or `colemak`.
- `rugo-profile-handle-v1:<user_id>`: last valid public handle, used for invite links.

New visitors see a full-screen introduction before the course. Returning learners
can sign in directly. The four-key warm-up works with a keyboard or by tapping
the keys. Experienced learners can try placement. The timer stops on the last
input, and the selected 5, 10 or 15 minute goal drives the daily progress panel.
The target can be changed for this device in Settings. The ten-minute quest remains a separate challenge. Choosing signup queues the
lesson until the dialog closes successfully. Dismissing it leaves the learner on
the map. Only account lessons earn XP and advance course progress.

## Choosing a coach

Open **Learn → Coaches** to preview a coach. Tapping a portrait or using the arrow keys changes the preview and plays the coach’s greeting. Tap the same portrait again to replay the greeting. Confirm with **Learn with …** to switch. Escape, the close button and a tap on the backdrop discard the preview. Focus returns to **Coaches**.

| Coach | Dinosaur | Outfit and movement |
| --- | --- | --- |
| Rugo | Rugops | He wears his teal scarf and waves on the path. |
| Sauria | Saurophaganax | She wears a violet dress with a heart bow that bobs when she cheers. |
| Dai | Deinocheirus | She wears coral overalls and a daisy. She tilts her broad bill and waves a long claw. |
| Pachi | Pachycephalosaurus | Seated in a striped polo, Pachi nudges square glasses up beneath a rounded dome. |
| Galileo | Gallimimus | A sprinter in orange trainers and goggles, Galileo pumps his arms in mid-stride. |

`CoachProvider` reads the active account's device preference and falls back to Rugo for missing or unknown names. If browser storage fails, the choice lasts in memory until reload. Changing the coach leaves lesson checkpoints, XP, public profiles and the API untouched.

`Coach` renders that choice on the path, in lesson feedback, pause dialogs, celebrations, sprints, quests and leagues. The navigation mark and welcome screen use `Mascot` directly so they always show Rugo. The standalone public page has no provider and defaults to Rugo.

`components/mascot/` contains the SVG drawings. Rugo and Sauria share eyes, smiles and timing. Dai, Pachi and Galileo have their own faces, poses and animation pivots in their components and `Friends.css`. Galileo faces right beside lesson instructions. Dai and Pachi face left toward the titles on the path, quests and league pages. The portrait view boxes in `Mascot.tsx` frame each head independently of its full-body proportions. `components/coach/cast.ts` supplies the picker order, species, dialogue and greeting. Reduced motion keeps the poses but removes the entrance, looping and accessory animations.

## Daily league and quests

The authenticated daily board comes from `GET /v1/leagues/daily`. `LeaguesPage` shows the learner’s rank, UTC totals and next action above the standings. The target beats the next visible score by one lesson, using rank 20 for learners farther down the board. Replays count. Best WPM and XP break ties. The private state links directly to expanded Profile settings. Public names link to their existing `/u/<handle>` pages.

The countdown uses the server’s `resets_at`. The board refreshes at rollover, on return to the tab and after progress sync. Movement compares the most recent observed rank for this user and UTC day in this tab. Reloading clears the comparison. The selected coach reacts to the new position. Reduced motion disables reordering animations and mascot motion.

**Watching** saves up to eight handles for the current account on this device. Only matches in the public top 20 have scores. The app never sends the watchlist to the server. Older unscoped `rugo-friends-v1` data stays separate until explicit import. Import deduplicates handles and clears the old list after the scoped write succeeds. An over-capacity merge leaves both lists alone.

Quests use the same UTC day as the server. The first unfinished objective shows the exact effort left. Completing one lesson, completing three lessons, reaching 40 WPM and accumulating ten minutes of finished lessons are independent goals. The personal practice preference does not change these thresholds. Newly finished quests appear on the lesson result after synchronization. Quests generate no additional XP or server writes.

## Streak, results, and sharing

`ProgressPanel` shows the current streak, UTC week and personal practice goal. The clock, activity dots and streak warnings use the same UTC dates as the server, including immediately after completion. A learner can launch the recommended lesson directly from the streak panel.


After a lesson, `DailyLoopCard` on `LessonResult` shows the updated streak, daily quest progress, league status, and actions to start the next lesson, open quests, or open the league. `ShareResultCard` builds short result text and an invite link from the cached handle; it uses the native share sheet when available and falls back to clipboard copy. The text never includes email or raw seconds.

## Achievements

`achievements.ts` defines 15 milestones from existing progress: lesson count, cleared levels, best WPM, XP, streak length, and daily practice. `ProfilePage` renders earned and locked badges with progress bars, and `ProgressPanel` shows the next milestone. Achievements add no rewards, storage, or server calls.

## Practice modes

`PracticePage` still lists unlocked lessons for replay. It also offers a 60-second sprint and custom text practice. The focused sprint starts with the first committed input. Its 60-second clock continues through blur and confirmation. A space commits one word. Minimum edits align characters in each word, an exact two-word join costs one separator and an unfinished suffix costs nothing. Final match divides matches by matches plus edits. Five matches make one standard word. Speed appears after five seconds. Two missed examples of the same letter pair offer a local untimed drill. Same-text repeats skip records. Custom text accepts a sentence, paragraph, or code snippet up to 600 characters, keeps paste blocked during the run, and shows WPM, accuracy, correct keys, and time. An expected Tab inserts indentation and Shift+Tab still moves focus. A fully correct custom attempt finishes automatically. Otherwise the learner can edit or submit at the end. Neither mode writes progress or XP. The keyboard layout setting changes only the on-screen keyboard guide and finger hints; physical keyboard settings stay untouched.

## Profile

`ProfilePage` reads `GET /v1/profile` when the account can supply a token (`profileApi.ts`). The first read creates the server row with a generated handle, so the page is useful before the account picks one. The form patches the handle, display name, avatar URL, visibility, and leaderboard opt-in; the server validates and returns the fresh profile plus stats, which replace the form values. The form states that appearing on the daily leaderboard needs a public profile and the checked **Show me on leaderboards** box. A profile opened during sign-in also refreshes when the one-time device import settles, so its stats do not keep the snapshot fetched before the import landed.

On both owner and public pages, `stats.unavailable` hides numeric placeholders. **Retry stats** repeats the profile GET without resubmitting any changes. Owners can still edit their identity and privacy settings.

The page also shows the local achievements, and saving or loading a profile updates the cached handle for invite links.

A signed-out visitor sees this device's totals and a sign-in prompt instead of the form. If the API is unreachable, the page keeps showing local stats and an inline error rather than an empty page. The profile page never shows the account email. Archived course history, which has no server copy, stays on this page.

A public profile has its own deep link at `/u/{handle}`. `PublicProfilePage` fetches `GET /v1/profiles/{handle}` without a token and shows only the public handle, display name, avatar, stats, and weekly totals; it does not mount the auth or sound providers. Private and missing profiles both return `404 profile_not_found`, and the page uses one generic "Profile not available" state so it does not reveal which one it is.

While the profile editor is open, the header is inert. Closing the editor
after a save, cancellation or discard returns keyboard focus to **Edit
profile** once the header is interactive again.

When the saved profile is public, `ProfilePage` shows a **Share profile** section with the absolute `/u/{handle}` link, a copy button, and a **View** action. A private profile shows only the hint to make it public. `nginx.conf.template` already falls back to `index.html`, so opening a shared link directly resolves to the SPA.

## Lesson internals

`components/lesson` holds the typing engine: prompt rendering, per-character comparison, WPM and accuracy calculation, correction handling, star scoring, and the results screen. `curriculum.ts` supplies chapters, levels, and authored examples; `npm run test:lesson` covers those rules. The on-screen `TypingKeyboard` takes the chosen layout's rows, home keys, and finger hints, and keeps focus outlines and reduced-motion behavior.

## Accounts

`src/auth/` holds the Cognito calls, the local session exchange, and `AuthProvider`. The dialogs cover log in, sign up, email confirmation, a password reset (`ForgotPassword` then `ConfirmForgotPassword`, followed by an automatic sign-in), and a 30-second resend cooldown. The form shows the pool's real password policy (12 characters, upper, lower, number, symbol) as live checks, and the password field has a show/hide control.

## Loading states

`components/RugoLoader.tsx` shows a full-body leap above four keys and an indeterminate bar during the first session check, lesson requests and initial profile and league fetches. The first beat lasts 1,040 ms in parallel with the request. Slow requests keep the stripes moving. Background refreshes and reduced motion skip the extra wait. Lesson loading keeps its Cancel action. The smaller account control uses `Skeleton` while the session is exchanged. Both placeholders stay still under reduced motion.

## Motion

`ActionDialog` uses the native modal focus trap for lesson pauses, sprint resets and unsaved profile changes. The safe action receives focus on open and when the question changes. Escape backs out one step at a time. Closing releases focus immediately, even while the card settles away. The sprint clock continues during confirmation. Leaving the browser tab with unsaved changes still uses the browser’s own warning.

`src/motion/` holds the timing system: `tokens.ts` defines the durations, one easing curve, three springs, and the page and list variants, and `AnimatedNumber` counts a value up.

Enabled buttons compress on press and release with a short spring. The account menu unfolds from its trigger. Arrow keys move between options and Escape returns focus to the trigger. Both profile views share the avatar and stat entrances. The settings drawer keeps drafts while closed and uses `inert` to prevent focus on hidden form controls.

The page body is a `motion.div.page-slot` keyed by page and swapped through `AnimatePresence mode="wait"`; the wrapper carries the column sizing that the screen used to own.

Rugo is a front-facing Rugops with round cheeks, low brow scales, a freckled snout, short arms, three-toed feet and a striped tail. The navigation mark and public profile reuse the same SVG head as the full character. Walking alternates the feet on the same body. Keep the simplified browser icon in `src/favicon.svg` in sync with the face. Vite versions its URL when the artwork changes.

Rugo waves on the welcome screen. The selected coach celebrates a completed exercise once. The first round introduces the controls, exercise and keyboard together. A clear fills the next segment, plays the selected coach’s tune during a jump and reveals the scores in order. The learner chooses when to advance. Starting the next round mounts and focuses the typing field immediately behind a short takeoff scene. A keystroke dismisses it and goes straight into the field. A tap dismisses it as well. Reduced motion, resumes and retries skip the takeoff. The finish screen staggers earned stars, floats a small XP badge above the score and points toward the next lesson once. None of these animations start another round or advance the lesson. Feedback appears on individual keys, keeping the text still on mistakes. The on-screen keyboard depresses and rebounds the key actually typed, including repeats. A green key confirms a match and a coral key flags a mistake. Pause is beside the sound control. Closing a pause dialog restores typing focus and the stopwatch together, including when the browser silently restores native focus. Results keep the chart, daily progress and sharing in an optional disclosure.

`MotionConfig reducedMotion="user"` removes transform animations for readers who ask for reduced motion; CSS-only effects carry their own `prefers-reduced-motion` block. The button release and keystroke effects use the Web Animations API with a motion preference check. Button release uses individual scale and translate properties so the page and menu transitions can own transform.

## Sound

`SoundProvider` reads the active coach and exposes `enabled`, `toggle` and `play`. On the first audible interaction, it opens Web Audio and requests one [local bank of CC0 recordings](coach-audio.md). The score uses synthesized notes while loading and if the bank fails. Decoding cannot trigger playback. Muting aborts an outstanding request and closes the audio context, including scheduled notes. Browsers without Web Audio retain the same controls and visual feedback.

`sound/arrangement.ts` gives each coach a short greeting and variations for the expressions on the learning path. Rugo and Sauria play the same three pitches an octave apart on cello and harp. Dai’s ocarina rises with her wave. Pachi’s woodblock click follows the glasses adjustment. Galileo’s shaker and running steps lead into a recorder whistle.

The picker uses the highlighted coach for its greeting and confirmation. Other screens use the saved coach. A round clear starts with that coach’s greeting, follows the 390 ms peak of the jump and lands at 635 ms. Finishing a level or a practice session adds an ensemble ending. A new action fades the preceding phrase. Keystrokes retain their short synthesized taps and can interrupt the launch tune immediately.

## Build version

`vite.config.ts` reads the root `package.json` and defines `__APP_VERSION__`, which `SettingsPage` renders under **Settings → Build Version**.

## Checks

```bash
npm run typecheck
npm run lint
npm run test:lesson
```

Course behavior is documented in [`learning-path.md`](learning-path.md).

## Profile audiences

The owner and visitor routes share the cover, identity and course records. The owner has an achievements collection and a device-only sprint record. The public link opens the independent visitor route, which reads only the public service response. Private owners have no share controls. The editor keeps Save and Cancel within reach, warns about handle changes, and resets league consent when switching to private.

Learn and Practice prioritize the most recently saved checkpoint. Older records without timestamps remain readable. Course practice can filter replays by chapter. The daily lesson goal shows minutes and seconds, while the separate optional ten-minute quest uses completed lesson time. Free practice has no lesson credit. The results page combines unconfirmed daily rewards in one status until the server responds.

The activity league offers Watch and Unwatch on public entries. Name links open public profiles. Manual handles remain unverified, and missing scores only indicate that no public top-20 entry matched. The eight-handle watchlist is scoped to the current account on this browser.

Custom practice preserves indentation, final spaces and line breaks. The target scrolls within a bounded area to keep the current line visible. Round previews reuse the lesson text and caret in a scrollable two-line window. Reduced motion removes decorative transitions and keyboard-guide expansion.
