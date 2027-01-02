# Browser smoke tests

Run these commands from the repository root after installing dependencies with `npm ci`.

```bash
npm run build --workspace @rugo/app
npx playwright install chromium
npm run test:smoke
```

To use an existing browser, skip the browser installation and set `SMOKE_CHROMIUM` to its executable path. The GitHub hosted runner uses Google Chrome.

## Local checks

Playwright starts Vite preview on 127.0.0.1 port 4173 and shuts it down at the end. The guest journey completes the F/J warm-up, selects a goal, explores the path and finishes custom practice. A separate local test uses a simulated session and course to exercise passing a round, pausing, saving and resuming after refresh. It rejects any partial completion submission.

The coach checks share the local lesson fixture. They cover keyboard previews and focus restoration, the wave, glasses adjustment and running animations, all five portraits at 320 × 568 with reduced motion, a saved choice across a lesson and pause, and session-only selection when storage fails. They also check that coaches turn toward the prompt and the pause badge clears Galileo’s bill. To run just those checks against a fresh build, use `npm run test:smoke -- coach.spec.ts`.

The audio checks delay the local instrument request while switching coaches. They verify that audio never starts on decode, preview and confirmation follow the highlighted coach, and a clear follows the saved coach. A separate check blocks the request to exercise synthesized feedback, muting and persistence. Run both with `npm run test:smoke -- --grep 'sound starts|slow instrument'`.

## Deployed checks

Set both `SMOKE_WEB_URL` and `SMOKE_API_URL` to run the guest journey and the public course check against deployed services. The browser reads the current course and its first lesson from the frontend origin, checks their identifiers and requires ten nonempty rounds. A browser policy error or missing course fails the check even if the client can use bundled practice content. The remote suite requires no login and submits no lesson scores.

The Client and Production smoke jobs upload `test-results/` on failure. For local debugging run `npx playwright show-trace` with the path to the failed test’s trace.zip.
