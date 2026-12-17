# Learning path

The course is a single ordered path of 13 chapters, five levels each: left-hand letters, right-hand letters, both hands, capitalization, punctuation, sentences, numbers, paragraphs and whitespace, symbols, Java basics, Java decisions and arrays, Java classes and methods, and mixed mastery.

## Course structure

- The path shows all 65 levels as circular nodes. Horizontal positions vary between visits, and future levels stay locked.
- Locked labels use dark, readable text.
- Each new lesson opens with an introduction, a practice preview, and chapter-specific tips. Replays go straight to practice.
- Every level has 10 randomized rounds drawn from at least ten distinct, authored examples for that level. Hand drills add fresh key or word practice, and short complete examples may be paired into longer rounds without scrambling their words.
- The WPM goal and mistake allowance come from the chapter's difficulty and apply to each round independently.
- Finishing a round starts the next one. A failed round can be retried without losing the rounds already cleared.
- Clearing all ten rounds unlocks the next level and awards 20 XP on the first clear. Replays can improve the saved best stars but do not repeat the XP reward.

## Typing rules

- The first three chapters accept uppercase and lowercase as equivalent. From chapter four, case must match.
- In whitespace exercises Enter is displayed as `↵` and Tab as `⇥`. When Tab is the next expected character, the Tab key inserts it; Shift+Tab still moves backward. Keyboards without a Tab key can use the Insert Tab button.
- Mistakes must be corrected before advancing. Exceeding the round's allowance ends it, and finishing below the WPM goal also fails. Results explain the failure and offer a retry of that round.
- The final result aggregates the completed rounds from their total active time and character attempts; failed attempts that were retried are not included. The arrow at the top left returns to the learning path.
- WPM counts correct characters as five-character words over active typing time, so pausing does not lower it.

## Progress and storage

- Progress, XP, best WPM, activity dates, and daily goal totals live on the server (CockroachDB). The browser keeps only a per-account cache of the last server snapshot (`rugo-progress-cache-<user_id>`) and a per-account pending-completion queue (`rugo-pending-<user_id>`) for clears the server has not confirmed yet. The cache is replaced wholesale by every fetch and deleted on sign-out; it never wins a disagreement. The old `rugo-progress` blob is read only by the one-time device import on sign-in; it is cleared after the server accepts it, and a second import changes nothing.
- A pending entry is saved with its `completion_id` before its first send, so a retry is the same completion and the server counts it once. Entries retry on sign-in load, on `online`, and when the tab becomes visible again. When storage is unavailable, the main screen says so.
- Daily goals reset at the next server (UTC) day. The league page is informational until an online leaderboard exists.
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
- On the learning path Rugo stays visible while scrolling; smaller screens use a compact corner placement with a smaller footprint.
- Compact screens adapt the learning path, progress panels, keyboard guide, and results to the available width. Lesson and results action bars stay pinned to the bottom of the viewport while content scrolls.
- The earlier Rive and illustrated experiments are retained as source material and are not used in the app.

## Sound

- Sound effects use Howler.js with short locally generated cues for starting a lesson, typing, mistakes, combo milestones, and results. Five, ten, twenty, thirty, fifty, seventy-five, and one hundred correct keys each trigger a short milestone, and larger milestones have a distinct cue.
- Rugo reacts to long combos and offers encouragement after a mistake.
- The Sound control is available on the learning path, during lessons, and on results; the setting persists on the device. Sounds start only after interaction and can be muted.

## Adaptive practice

- Every finished attempt, passed or failed, feeds a per-key model stored on the device under `rugo-key-model`. Each expected character adds one attempt; each mistake adds one error for that expected key. The model is cleaned on read and write, and corrupt or refused storage reads as an empty model.
- A key needs at least 3 expected occurrences and at least one miss before it can be called weak. Weak keys rank by the smoothed error rate `(errors + 1) / (attempts + 2)`, then by error count, then by key name. Smoothing keeps one lucky miss from outranking steady misses.
- Smart practice builds 10 rounds from the authored course snippets (650+ distinct examples, up to 120 characters). Each snippet scores its weighted coverage of the weak keys divided by the square root of its length, so long paragraphs do not win just for length. Picks are capped at two per chapter-level while enough groups qualify, which keeps the session varied.
- With no key data, smart practice returns a shuffled general mix from the whole course. The Practice page shows the weakest keys and disables the start button until there is data.
- Smart practice reuses the normal lesson engine and rules. It does not award stars, XP, or completion, and closing it returns to Practice. A failed round retries the same targeted text. The WPM goal is 90% of your personal best with a floor of 12, and the round allows 4 mistakes.
- The key model is per device, not per account, and is not backed up on the server. The Practice path still requires sign-in, like the lesson path.

## Tests

Run `npm run test:lesson` to check the curriculum, case and whitespace handling, round generation and aggregation, migration, scoring, correction, stars, mistake summaries, adaptive key model and round selection, and daily rollover rules.
