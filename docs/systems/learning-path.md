# Learning path

The course is a single ordered path of 13 chapters, five levels each: left-hand letters, right-hand letters, both hands, capitalization, punctuation, sentences, numbers, paragraphs and whitespace, symbols, Java basics, Java decisions and arrays, Java classes and methods, and mixed mastery.

## Course structure

- The path shows all 65 levels as circular nodes. The path follows a fixed curve. New learners can open their recommended level or start at level one. Other future levels stay locked.
- Locked labels use dark, readable text.
- Each new lesson opens with an introduction, a practice preview, and chapter-specific tips. Replays go straight to practice.
- Every level has 10 randomized rounds drawn from at least ten distinct, authored examples for that level. Hand drills add fresh key or word practice, and short complete examples may be paired into longer rounds without scrambling their words.
- The WPM goal and mistake allowance come from the chapter's difficulty and apply to each round independently.
- After rounds 1–9 the learner sees speed and accuracy and explicitly starts the next line with Enter or a button. A failed round can be retried without losing the rounds already cleared.
- Clearing all ten rounds unlocks the next level and awards 20 XP on the first clear. Replays can improve the saved best stars but do not repeat the XP reward.
- The full-screen welcome includes an F/J warm-up, optional placement and a daily goal. Starting a recommended chapter uses the normal signed-in lesson flow, so skipped levels stay unearned. Learners can explore the path before signing up.

## Typing rules

- The first three chapters accept uppercase and lowercase as equivalent. From chapter four, case must match.
- In whitespace exercises Enter is displayed as `↵` and Tab as `⇥`. When Tab is the next expected character, the Tab key inserts it; Shift+Tab still moves backward. Keyboards without a Tab key can use the Insert Tab button.
- Mistakes must be corrected before advancing. Exceeding the round's allowance ends it, and finishing below the WPM goal also fails. Results explain the failure, highlight the most missed key and focus Retry round. Press Enter to retry. Successful results group the chart, quests and sharing under Lesson details.
- A retry uses the same prompt and can start with an optional untimed rehearsal. Rehearsal never advances the course or changes scores. Stars, accuracy and WPM use passed rounds. Separate retry feedback includes missed keys and the daily practice duration includes failed attempts. Results offer a visible finish action beside the next lesson.
- WPM counts correct characters as five-character words over active typing time, excluding time when the input loses focus. Switching away pauses the lesson. The exercise accepts end-only edits and shows the pressed and expected keys on a mistake. Records are announced only for a finished lesson.

## Interruptions

Close, Pause and Escape open a modal. Resume keeps the current line. Save & leave restarts that line on the same device. Discard asks for confirmation. After each passed round, the device retains drill order and passed results under an account, edition and level key. Reopening the level restores that checkpoint. Only finishing the tenth round awards progress. Clearing or discarding removes the checkpoint.

## Progress and storage

- Progress, XP, best WPM, activity dates, and daily goal totals live on the server (CockroachDB). The browser keeps a per-account cache of the last server snapshot (`rugo-progress-cache-<user_id>`) and a per-account pending-completion queue (`rugo-pending-<user_id>`) for clears the server has not confirmed yet. The cache is replaced wholesale by every fetch and deleted on sign-out; it never wins a disagreement. The old `rugo-progress` blob is read only by the one-time device import on sign-in; it is cleared after the server accepts it, and a second import changes nothing.
- A pending entry is saved with its `completion_id` before its first send, so a retry is the same completion and the server counts it once. Entries retry on sign-in load, on `online`, and when the tab becomes visible again. When storage is unavailable, the main screen warns the learner to keep the tab open while the in-memory queue retries. Results withhold league rank until the server acknowledges the attempt.
- Streaks, daily goals, quests and the daily league use the server’s UTC activity date. All reset at midnight UTC. The progress panel shows the countdown. The league ranks the current UTC day by lessons completed (replays count), then best WPM, XP, and user id. Only public profiles with **Show me on leaderboards** checked appear; the page also shows the learner's own totals and an opt-out link to Profile.
- Local device settings use `rugo-*` keys: onboarding (`rugo-onboarding-v1`), sprint best and last fresh speed (`rugo-sprint-v2-<user_id|guest>`, legacy record `rugo-sprint-best-<user_id|guest>`), league friends (`rugo-friends-v1:<user_id>`), keyboard layout (`rugo-keyboard-layout-v1`), and cached profile handle (`rugo-profile-handle-v1:<user_id>`). They never replace server progress and tolerate storage failures.
- Practice modes on the Practice page: replay unlocked lessons, a 60-second sprint, and custom text up to 600 characters. Sprint and custom text do not write progress, XP, or streaks. Keyboard layout choices (QWERTY, Dvorak, Colemak) change only the on-screen guide and finger hints.
- Six-level course progress is archived in `legacyCourse`. Upgrading from the previous three-level chapters keeps original completed levels, stars, unlocks, XP, and records; the newly added fourth and fifth levels in previously unlocked chapters are available but marked uncompleted.
- Original chapter-course results are archived in `previousCourse` and can be reviewed in Profile.

## Presentation

- Opening an exercise from the path or Practice shows a brief full-screen preparation screen, then continues automatically. Retrying from results starts a fresh attempt directly.
- Lessons use a focused layout; navigation and progress return when the learner goes back to the path.
- Rugo is a reusable SVG character with independently animated head, eyes, eyebrows, mouth, body, arms, legs, and tail.
- On the path he cycles through idle, happy, curious, thinking, surprised, proud, and celebration expressions, walks across a scrolling ground during preparation, and reacts to results with distinct celebration, surprise, thought, and encouragement shapes.
- Typing answers every key: the newest character pops, the cursor blinks, a fresh mistake shakes the exercise, the combo pill increments, and the keyboard guide presses the key it names.
- Results enter in sequence: Rugo, then overshooting stars, then the headline and counted stats, then the chart, which draws its line before the dots appear. Confetti falls once on a pass.
- Motion respects reduced-motion settings, and page swaps slide in the direction of the navigation order.
- On the learning path Rugo stays visible while scrolling; smaller screens use a compact corner placement with a smaller footprint. On desktop the sidebar sound control sits compact beside the layout row so Rugo does not cover it.
- Lesson results show the daily loop summary (streak, quests, league) and a share card with result text and invite link. Profile shows earned and locked achievement badges, and the progress panel shows the next milestone. The sidebar layout label reflects the chosen keyboard layout.
- On phones the navigation row scrolls horizontally, and the learning path, progress cards, and practice cards stack in one column.
- Compact screens adapt the learning path, progress panels, keyboard guide, and results to the available width. Lesson and results action bars stay pinned to the bottom of the viewport while content scrolls.
- The earlier Rive and illustrated experiments are retained as source material and are not used in the app.

## Sound

- Sound effects use Howler.js with short locally generated cues for starting a lesson, typing, mistakes, combo milestones, and results. Five, ten, twenty, thirty, fifty, seventy-five, and one hundred correct keys each trigger a short milestone, and larger milestones have a distinct cue.
- Rugo reacts to long combos and offers encouragement after a mistake.
- The Sound control is available on the learning path, during lessons, and on results; the setting persists on the device. Sounds start only after interaction and can be muted.

## Tests

Run `npm run test:lesson` to check the curriculum, case and whitespace handling, round generation and aggregation, migration, scoring, correction, stars, mistake summaries, daily rollover rules, the league countdown/parser, daily quests, streak and day boundaries, achievements, result sharing, daily-loop summaries, onboarding and placement, sprint scoring, friends, keyboard layouts, and custom practice.

## Returning to practice

The home path, streak button, course practice and daily actions share the next available lesson, preserving advanced placement when a learner reviews earlier material. The course recap offers a low-star level for review. The onboarding Back button follows the steps actually visited. Setup explains when an account is required.

Each section and lesson has a browser history entry. Closing a lesson returns to the section that launched it. A reload of an active lesson in the same account reopens its last checkpoint. Unsaved profile edits trigger a prompt before navigation and a browser warning before reload.

Learn and Practice show the saved round number for a resumable level. Between rounds, the learner can preview the next prompt without starting its timer. The save indicator requires a successful device read-back.

New learners can try a five-key untimed sample with the real lesson renderer, input rules and Backspace repair before choosing a daily lesson goal. The sample awards no credit. Placement explains the recommendation and offers chapter one. The path displays one chapter at a time, with locked previews and a return to the current lesson. Guest course actions disclose signup.
