# User service tests

What the suites cover for the Go service at `services/user`.

## Layers

| Layer | Where | Answers |
| --- | --- | --- |
| Unit | `services/user/internal/**/*_test.go` | Does one rule hold? |
| Integration | `tests/int/user` | Does the real HTTP stack plus PostgreSQL behave? |
| Load | `tests/k6/user-session.k6.js` | Does it hold up under traffic? |
| Failure and security | `tests/failure`, `tests/security` | What breaks, and who can get in? |

## Replica checks

Set `TEST_DATABASE_URL`, `COCKROACH_TEST_URL` and `REDIS_TEST_URL` to disposable
test services. CI uses all three. Running `go -C tests test -race ./int/user/... -run TestReplica -count=1`
exercises two independent HTTP stacks with a common signing key. The tests alternate
replicas between login, profile changes, scoring, retry and daily rank reads. They
also exercise a shared registration budget, Redis ban delivery, and a closed
Redis port where stricter limits must still allow lesson saves. Each run uses a
unique client address and channel. The harness truncates both SQL stores, so
run the CockroachDB storage suite separately, after the HTTP suite.

## Run them

```bash
npm run test:user     # unit
npm run test:ci       # unit with -race
npm run test:int:user # integration (needs npm run db:up)
```

Direct commands:

```bash
go -C services/user test ./...
go -C tests test ./int/user/... -count=1
```

## How integration tests stay safe

- They build the real router, real services, and a real store against PostgreSQL. The database is not mocked.
- They create the database, apply migrations, and truncate `users`, `profiles`, `sessions`, `one_time_tokens`, `audit_events`, `outbox_events`, `progress_levels`, `progress_totals`, and `progress_daily` before each run. Roles and permissions seeded by migration survive.
- `DATABASE_URL` is ignored on purpose, so a development database cannot be truncated by accident. Set `TEST_DATABASE_URL` to choose another scratch database; its name must end in `_test`.
- Email is never sent. The test reads the outbox payload directly to get verification and reset tokens.

## Unit coverage

- **Input**: email, password, display name, and status validation.
- **Secrets**: Argon2id hashing, random tokens, Ed25519 signing and parsing (tampering, wrong audience, wrong key).
- **Rules**: registration, recovery, login outcomes, authorization, account updates, progress validation and summary folding, profile validation, lazy creation, private-profile hiding, and ISO week boundaries.
- **Delivery**: outbox send, retry, and backoff.
- **HTTP**: JSON decoding, CORS, security headers, request IDs, origin checks, rate limits, problem responses.
- **Runtime behavior**: the revocation snapshot and its event merge rules, the Redis bus (round trip, reconnect gap, malformed payload), the retention sweep, email link shape, the metrics listeners, and configuration defaults.

## Integration coverage

- Registration, duplicate-email masking, verification, login, profile read and update.
- Session listing, current-session marker, logout, refresh.
- Refresh rotation, replayed token, session-family revocation.
- Password reset, old password refused, sessions revoked, reset token refused on reuse.
- Admin listing, suspend and activate, role grant and revoke, permission enforcement.
- Internal permission checks, and rejection of a wrong internal token.
- Audit events visible to the account owner.
- CSRF origin rejection, content-type enforcement, weak passwords, invalid tokens.
- Health and readiness, and the absence of a metrics route on the API port.
- Bans: a suspended account is refused with `token_revoked` everywhere, other accounts keep working, reactivation leaves old tokens dead, another replica picks the ban up.
- Cognito identity storage: creation from a subject, duplicate rejection, lookup, linking, re-point conflicts, soft-deleted accounts, and the default role a created account receives.
- Cognito id tokens: signature, pinned RS256, issuer, audience, expiry, `token_use`, verified email, key caching, refetch on an unknown key id, and a stale cached key surviving a failing JWKS endpoint.
- Cognito sign-in over HTTP: first sign-in creates the account and a working session plus refresh cookie, later sign-ins reuse it, a suspended account is refused, a local account with the same email is not taken over, linking reaches the same account, and the routes answer `cognito_disabled` without a pool.
- Progress over HTTP: empty read, recording a level, a replayed completion not double-counting, maxima and seconds accumulating, rejected level keys, signed-out `401`, and one account never seeing another's levels.
- Progress backfill: local clears imported in one request, duplicate keys keeping the best stars, a repeat import leaving clears alone, a completion after import still counting, carried lessons/seconds/best WPM exact on a fresh device, totals-only imports, and out-of-range levels and totals rejected.
- Daily rollup: two real completions adding lessons/seconds/XP to one UTC-day row, a replayed completion adding nothing, best WPM on the day limited to genuine clears, and an import writing no daily rows.
- Profiles over HTTP: first read creating the row and placeholder handle, partial edits normalizing the handle and display name, a private profile hidden from the public route but visible to its owner, the public payload omitting email/seconds/private settings, current-week stats including today but excluding an older daily row, handle collisions returning `409 handle_taken`, invalid fields rejected, signed-out edits returning `401`, a foreign origin returning `403`, and each account resolving only its own profile.
- Retention against real rows: expired tokens and sessions deleted; live and revoked-but-unexpired sessions kept; delivered outbox rows past the window deleted; a backlog larger than one batch fully drained.

## Learning database harness

- Integration tests run against a real PostgreSQL 18 (identity) and a real CockroachDB (course and progress). See `tests/int/user/harness_test.go`: `TEST_DATABASE_URL` points at PostgreSQL, `COCKROACH_TEST_URL` at CockroachDB. Progress and course tests seed a small fixture course (`c1l1`, `c1l2`) into CockroachDB through the store pool and read totals back from there.
- Without `COCKROACH_TEST_URL` the learning tests skip. The CockroachDB storage integration tests skip without `COCKROACH_URL`. CI runs them after the HTTP suite because that harness truncates the learning tables.
- To run the same storage checks locally, set `COCKROACH_TEST_URL` to a disposable test database and run `COCKROACH_URL="$COCKROACH_TEST_URL" go -C services/user test ./internal/storage/cockroach -count=1`. This covers concurrent completions, UTC boundaries, carried totals, weekly stats and the public follower read delay.
- Public profile reads are follower reads with a five-second bound (Stage 5), so an immediate read after a completion may lag. The int tests assert no error inside the bound and check committed stats through the own strong read; the bound drill itself is `TestFollowerReadDrill` in the CockroachDB store tests.

## Load

`tests/k6/user-session.k6.js` runs login, account read, refresh, and logout against a dedicated environment with a pre-verified account.

```bash
USER_EMAIL=load@example.com \
USER_PASSWORD='correct horse battery staple' \
BASE_URL=http://localhost:3001 \
APP_ORIGIN=http://localhost:5173 \
k6 run tests/k6/user-session.k6.js
```

One virtual user every seven seconds stays under the rate limits. Raise it only with rate limiting disabled.

## Known gaps

- Browser end-to-end journeys are not automated; no runner is configured.
- Database outage, migration failure, SMTP timeout, graceful shutdown, and overload are described in [`tests/failure`](../../tests/failure/) but not all scripted.
- Secrets scanning runs in CI; dependency scans run locally and in CI.

## Before merging backend work

```bash
go -C services/user vet ./...
go -C services/user test -race ./...
npm run test:int:user
```
