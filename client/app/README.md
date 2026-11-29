# @kit/app

React 19 + Vite + TypeScript client for the typing course.

## Development

From the repository root:

```bash
npm install
npm run dev:app
```

The app runs at http://localhost:5173. The identity service runs separately on http://localhost:3001 via `npm run dev:user`, after `npm run db:up` and `npm run migrate:up`. The account control sits at the top of the right rail: it offers Log in and Sign up when signed out, and a profile menu with the account and Log out when signed in. Starting a level while signed out opens the same dialog with a short explanation instead of beginning the lesson.

Sign-in goes through Cognito and then exchanges the id token for a Rugo session at `POST /v1/auth/cognito/session`. The pool and API default to the deployed ones; override them with `VITE_COGNITO_REGION`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID`, and `VITE_API_URL`. The app client is public, so no secret is involved. The API only accepts requests whose `Origin` matches its `APP_ORIGIN`, so running the app against the deployed API from another port needs that variable changed.

The product version comes from the root `package.json`, is injected at build time by `vite.config.ts`, and appears under **Settings → Build Version**.

## Layout

- `src/pages/` - page-level orchestration
- `src/components/` - reusable interface elements
- `src/auth/` - Cognito sign-in, the session exchange, and the auth context
- `motion` drives the micro-interactions (page entrances, hover lifts, menu springs); `MotionConfig` turns them off when the reader prefers reduced motion
- `src/curriculum.ts` - chapters, levels, and authored lesson content
- `src/courseProgress.ts`, `src/progress.ts`, `src/dailyProgress.ts` - progress, scoring, and streaks in local storage
- `src/sound/` - Howler.js cues
- `src/assets/` - images and fonts

## Checks

```bash
npm run typecheck
npm run lint
npm run test:lesson
```

Course behavior is described in [`docs/systems/learning-path.md`](../../docs/systems/learning-path.md).
