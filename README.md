# Rugo

Rugo teaches typing: 13 chapters, 65 levels, ten short rounds per level.
Progress lives on the server, so it follows the learner across devices.

The hard parts are not the lesson list. They are the problems behind it:

- **Progress that cannot double-count.** A clear is saved with a completion id
  before its first send. A dropped response retries the same completion, and
  the server counts it once.
- **Server truth with offline play.** The browser keeps a per-account cache and
  a pending queue. The cache shows the last snapshot fast; it never wins a
  disagreement with the server.
- **Practice that adapts.** Every finished attempt feeds a per-key error model.
  Smart practice builds ten rounds around the keys the learner misses most,
  from the same authored examples the course uses.
- **Accounts and email links that stay safe.** One-time tokens are hashed and
  single-use. The outbox encrypts the token in the stored payload and attaches
  the real link only at send time. A password reset revokes earlier tokens
  across every server through a fan-out channel.
- **Production readiness with proofs.** Invariants I1–I12 each name a test, a
  query, or a drill. The API drains readiness on shutdown, refuses
  `AUTO_MIGRATE` in production, and bounds its database pool with `DB_MAX_CONNS`.
  Backups are proven by restore drills.

## The parts

| Folder | What it is | Language |
| --- | --- | --- |
| `client/app` | The course itself | React 19, Vite, TypeScript |
| `client/web` | Public website | Astro |
| `services/user` | Accounts, login, sessions, roles, email | Go |
| `tests` | Course tests, integration tests, load tests | Node, Go, k6 |
| `docs` | How everything works | Markdown |

## Design worth a look

| I want to see… | Read |
| --- | --- |
| How progress stays consistent across devices and offline | [`docs/systems/client-app.md`](docs/systems/client-app.md), [`docs/plans/2026-12-15-cockroachdb-course-progress.md`](docs/plans/2026-12-15-cockroachdb-course-progress.md) |
| How the adaptive practice engine works | [`docs/systems/learning-path.md`](docs/systems/learning-path.md), [`docs/plans/2026-12-17-adaptive-practice.md`](docs/plans/2026-12-17-adaptive-practice.md) |
| How accounts, the outbox, and revocation work | [`docs/systems/user-service.md`](docs/systems/user-service.md), [`docs/plans/2026-11-16-revocation-fanout.md`](docs/plans/2026-11-16-revocation-fanout.md) |
| How the system proves it is production-ready | [`docs/plans/2026-12-13-ideal-state-hardening.md`](docs/plans/2026-12-13-ideal-state-hardening.md), [`docs/plans/2026-12-17-readiness-remediation.md`](docs/plans/2026-12-17-readiness-remediation.md) |

## Run it locally

You need Node.js 22.23.4 or newer, Go 1.27.4, and Docker.

```bash
npm install
npm run db:up      # starts PostgreSQL and Mailpit in Docker
npm run migrate:up # creates the database tables
npm run dev:user   # the API, on port 3001
npm run dev:app    # the course app, on port 5173
```

Open http://localhost:5173 and start a lesson.

| Service | URL | What it is |
| --- | --- | --- |
| App | http://localhost:5173 | The typing course |
| API | http://localhost:3001 | Accounts, sessions, roles |
| Mailpit | http://localhost:8025 | Catches outgoing email |
| Metrics | http://localhost:9091/metrics | Prometheus counters and timings |

`docker compose up --build` runs the whole stack instead, including migrations.

The API does not read `.env` on its own. Copy `.env.example` to `.env`, then load it before starting:

```bash
cp .env.example .env
set -a; . ./.env; set +a
```

## Test it

```bash
npm test              # Go unit tests and course tests
npm run test:ci       # Go unit tests with the race detector
npm run test:int:user # full HTTP and database tests (needs npm run db:up)
```

Integration tests build their own throwaway database ending in `_test` and empty it before each run, so they never touch your development data.

## Names in this repository

You will see three names that all mean this project. This is what each one is:

- **Rugo** — the product, and what users see. The internal prefix is `rugo` too: database user and name, npm packages (`@rugo/app`, `@rugo/web`), the refresh cookie (`rugo_refresh`), the token issuer and audience (`rugo-user`, `rugo-api`), the mail sender (`no-reply@rugo.local`), the revocation channel (`rugo:revocations`), and the metrics namespace (`rugo_user_*`).
- **`Rugo-TypeFast`** — the repository name on GitHub.
- **`type-fast`** — internal infrastructure label: the Compose project, the Docker image, and the root npm package.

The old `kit` prefix is gone from code, config and docs. Two places still say `kit` on purpose, so live data is not lost: the Docker volume keys are pinned to the old physical volume names (`type-fast_kit-postgres` and friends, see `compose.yaml`), and a short story in the course text mentions a kitten. Everything else that used `kit` is now `rugo`, including names a running system sees: the cookie, the token issuer and audience, the metrics names, and the default database user and password for local runs. Users must sign in again once after a deploy that picks this up, because the old cookie name and the old token issuer no longer match. Dashboards and alerts must use the new `rugo_user_*` metric names.

## Documentation

- [`docs/README.md`](docs/README.md) — pick a task, get the right page
- [`docs/systems/user-service.md`](docs/systems/user-service.md) — how accounts and sessions work
- [`docs/contributor-guides/ci-cd.md`](docs/contributor-guides/ci-cd.md) — tests, releases, and deploys
- [`AGENTS.md`](AGENTS.md) — house rules for changes

## License and security

MIT, see [`LICENSE`](LICENSE). Found a security problem? Report it privately per [`SECURITY.md`](SECURITY.md) — not in a public issue.
