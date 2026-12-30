# User service

The Go service behind accounts. It stores who a user is, proves who they are when they sign in, keeps their sessions, controls what they may do, shows the profile they choose to share, and sends the emails that make all of that possible.

- Location: `services/user`
- Language: Go 1.27.4
- Databases: PostgreSQL 18 for identity and CockroachDB for learning
- Port: `3001`
- Health: `GET /healthz` · readiness: `GET /readyz`

Readiness checks both configured databases within two seconds. A Redis outage reduces request budgets and delays remote bans until the next database poll. See the [replica rollout guide](horizontal-scaling.md). Budget connections separately for each store. Divide available capacity after administrative and migration reserves by the maximum simultaneous replicas, including upgrades. Replicas require stable JWT and outbox keys and startup migrations disabled.

## What it owns

Accounts, passwords, sessions, roles and permissions, account audit history, public profile handles, each account's learning progress, the daily leaderboard built from that progress and public profile identity, verification and reset emails, and the trusted permission check other services call.

The client app holds no identity of its own. It sends a bearer token and the API decides.

## Run it

```bash
npm run db:up        # PostgreSQL and Mailpit
npm run migrate:up   # apply migrations
npm run dev:user     # start the API
```

| Command | Does |
| --- | --- |
| `go run ./cmd/api` | HTTP API, email worker, cleanup sweeper |
| `go run ./cmd/migrate up` | Apply migrations |
| `go run ./cmd/migrate down` | Roll back one migration |
| `go run ./cmd/migrate status` | Show where the database is |
| `go run ./cmd/admin …` | List users, change roles and status |
| `go run ./cmd/keygen` | Write an Ed25519 signing key to `.secrets/` |

All four binaries ship in one image; the default entrypoint is `/app/api`.

## How the pieces fit

[![Rugo modules and the data they own](service-boundaries.svg)](service-boundaries.svg)

The API runs as one Go process. `cmd/api/main.go` wires the modules together. `internal/httpapi` checks permissions and maps requests and responses. Modules call Go interfaces inside the process.

| Module | Owns | Reads from other modules |
| --- | --- | --- |
| Accounts and sessions | Identity, login, roles, recovery, tokens, audit and queued email in PostgreSQL | Cognito verifies identity for the browser sign-in flow |
| Profile | Handle, name, avatar and visibility in PostgreSQL | One optional `progress.CourseRecord` after the visibility check or successful save |
| Progress | Completion IDs, level results, imports, activity, XP and UTC totals in CockroachDB | Validates level keys against the published edition |
| Course | Published lessons and pass rules in CockroachDB | None |
| League | Daily ranking, personal result and top 20 | Progress supplies scores and Profile filters public, opted-in learners |

### From lesson to leaderboard

1. The browser requests a published lesson. If the response fails validation, the app uses the bundled lesson. A finished level goes into the account’s local queue before its first send.
2. Progress records the completion once. A fresh snapshot replaces the browser cache. A replay with a new ID counts as practice, while XP is awarded on the first clear.
3. League reads ordered scores and checks eligibility in batches. The two stores share a user ID. There is no cross-database transaction or SQL join.
4. Profile reads a single aggregate record. A failed learning read leaves the saved identity and privacy controls usable. The browser can retry a GET to refresh the missing statistics.

## How signing in works

Two tokens do the work.

- **Access token** — a 15-minute Ed25519-signed pass. Any replica can check it without asking the database.
- **Refresh token** — a 30-day key in an HttpOnly cookie. It gets you a new access token.

### Signing up

1. Email is normalised and the password checked against the rules.
2. The password is hashed with Argon2id; the user is stored as `pending`.
3. A verification token is hashed and stored, and the email is queued in the same transaction.
4. The email worker sends the link.
5. Following the link consumes the token, activates a pending account, and records an audit event. If the account is suspended first, the link is refused and left unused.

Registering an address that already exists returns the same `202` as a new one. Otherwise the endpoint would tell strangers which addresses have accounts.

### Signing in

1. Email and password are verified. An unknown address still runs a dummy hash, so both failures take equally long.
2. Accounts that are not `active` are refused.
3. Roles and permissions are loaded and copied into the token.
4. A session row is created holding a SHA-256 hash of the refresh token.
5. `rugo_refresh` is set for `/v1/auth`; the access token and user are returned in JSON.

### Signing in with Cognito

A user pool can prove identity instead of a password. It is off unless `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, and `COGNITO_CLIENT_ID` are all set, and it changes nothing about the account model: Cognito says who is signing in, this service still owns the account, its roles, and its session.

1. The client app sends the browser to the pool's hosted UI with an authorization-code flow (PKCE, the app client's callback URL). Cognito returns an id token to the app, not to this API.
2. The app posts it: `POST /v1/auth/cognito/session` with `{"id_token":"…"}`.
3. The service verifies the token against the pool's JWKS. The signature method is pinned to RS256, so a token re-signed as HMAC with the public key, or one with `alg: none`, is rejected. Issuer, audience, expiry, `token_use=id`, and a verified email are all required.
4. It finds the account by `sub`. On first sign-in it creates one, with the same default `user` role registration grants, provided the email is free.
5. It answers with the same access token and `rugo_refresh` cookie password sign-in issues.

Cognito's own access and refresh tokens are never accepted on API routes. Only the id token is read, and only once, at the exchange. Suspending an account still stops it signing in through the pool, because the status check runs after verification.

An existing local account is **not** linked automatically: an email claim alone would let whoever controls that address at the provider take over the local account. Sign in with the password first, then `POST /v1/auth/cognito/link` with the id token. The verified email has to match, and re-pointing an account at a different subject is refused.

### Refreshing

The cookie looks like `<session-id>.<random-secret>`. Every refresh replaces the stored hash and issues a new access token, so a stolen cookie is only useful until the real client refreshes.

Presenting a refresh token that was already used means one of the two copies is an attacker: the entire session family is revoked, and both sides must sign in again.

### Signing out, bans, and why tokens die early

An access token cannot be recalled once signed; it is checked offline. So the service keeps a **revocation snapshot**: a small in-memory list of banned accounts and a timestamp per account.

A request fails with `401 token_revoked` when the account is suspended, or when the token was issued at or before the account's `revoked_before` marker.

Suspending an account does three things in one transaction: sets `status = 'suspended'`, revokes every session, and stamps `revoked_before = now()`.

- Suspension is absolute. Even a token minted after the ban is refused, which is what stops a refresh from restoring access.
- Reactivating lifts the suspension but keeps the marker, so new tokens work and pre-ban tokens stay dead.
- A ban and its lift carry the same marker, so replicas order the two by the event's send time. A lift that is not provably newer than the ban it reverses is ignored, and equal times keep the suspension.
- The replica handling the ban applies it immediately; others reload every `REVOCATION_REFRESH_INTERVAL` (default `5s`).
- With `REVOCATION_BUS=redis`, replicas also broadcast each change on a Redis channel, so the rest apply it in milliseconds instead of waiting for the next reload. PostgreSQL records bans even when Redis is unreachable. The periodic reload closes gaps in event delivery.
- The `admin` CLI publishes to the same channel when `REVOCATION_BUS` and `REDIS_URL` are set for its process, so `set-status` from a shell reaches other replicas as fast as a ban from the API. Without those variables it stays local and replicas learn on their next refresh.
- The check is a map lookup, so it adds no database load and grows with banned accounts, not users.
- Issued-at times have one-second resolution, so a token minted in the same second as a ban is allowed. The window is under a second, and the trade is deliberate: never lock out someone who just signed in.
- A failed refresh keeps the previous snapshot, so a database hiccup cannot quietly un-ban anyone. A failed first load stops startup.
- Bans apply to this API only. A suspended account cannot start a new session through Cognito, but Cognito's own tokens are untouched: `AdminUserGlobalSignOut` and `AdminDisableUser` are still not called, which is what would add an AWS SDK dependency.

Users can also revoke one session from `/v1/account/sessions`, and signing out revokes the current one.

### Resetting a password

1. A reset request is accepted for unknown addresses too, so the endpoint reveals nothing.
2. The token is hashed, single-use, and expires in 30 minutes.
3. Following the link updates the password, revokes every session, and stamps `revoked_before` in one statement.
4. Access tokens issued before the reset stop working at once on the replica that handled it, and within `REVOCATION_REFRESH_INTERVAL` on the rest.

## API reference

Each IP budget covers a registered route across all dynamic handles and keys. Password login also checks normalized email. Each authenticated route additionally checks its own account bucket. The table lists IP limits. Account reads allow five requests per second with a burst of 20. Writes allow one per second with a burst of five, except completions (one per two seconds, burst 10), progress imports (one per two seconds, burst five) and Cognito linking (one per six seconds, burst five). A 429 carries the actual wait rounded up to seconds in `Retry-After`. Local storage retains the 10,000 most recently used buckets.

| Method | Path | Access | Limit |
| --- | --- | --- | --- |
| `GET` | `/healthz` | none | none |
| `GET` | `/readyz` | none | none |
| `POST` | `/v1/auth/register` | none | 1 per 12s, burst 5 |
| `POST` | `/v1/auth/email/verify` | none | 1 per 3s, burst 10 |
| `POST` | `/v1/auth/email/resend` | none | 1 per 12s, burst 5 |
| `POST` | `/v1/auth/login` | none | 1 per 6s, burst 10, plus a per-account throttle |
| `POST` | `/v1/auth/refresh` | refresh cookie | 1 per 1s, burst 30 |
| `POST` | `/v1/auth/logout` | bearer | none |
| `POST` | `/v1/auth/password/forgot` | none | 1 per 12s, burst 5 |
| `POST` | `/v1/auth/password/reset` | none | 1 per 6s, burst 5 |
| `POST` | `/v1/auth/cognito/session` | none, id token in the body | 1 per 6s, burst 10 |
| `POST` | `/v1/auth/cognito/link` | bearer | none |
| `GET` | `/v1/account` | `account.read` | none |
| `PATCH` | `/v1/account` | `account.update` | none |
| `GET` | `/v1/account/sessions` | `sessions.read` | none |
| `DELETE` | `/v1/account/sessions/{id}` | `sessions.revoke` | none |
| `GET` | `/v1/account/events` | `account.read` | none |
| `GET` | `/v1/progress` | `progress.read` | none |
| `POST` | `/v1/progress/completions` | `progress.write` | Before auth 1 per 250ms, burst 80. Authorized writes 1 per 500ms, burst 40. |
| `PUT` | `/v1/progress` | `progress.write` | 1 per 2s, burst 5 |
| `GET` | `/v1/profile` | `profile.read` | none |
| `PATCH` | `/v1/profile` | `profile.write` | none |
| `GET` | `/v1/profiles/{handle}` | none | 1 per 200ms, burst 20 |
| `GET` | `/v1/leagues/daily` | `progress.read` | 1 per 200ms, burst 40 |
| `GET` | `/v1/admin/users` | `users.read` | none |
| `PATCH` | `/v1/admin/users/{id}/status` | `users.manage` | none |
| `POST` | `/v1/admin/users/{id}/roles` | `roles.manage` | none |
| `DELETE` | `/v1/admin/users/{id}/roles/{role}` | `roles.manage` | none |
| `GET` | `/v1/admin/roles` | `roles.manage` | none |
| `POST` | `/internal/v1/authz/check` | `X-Internal-Token` | 1 per 50ms, burst 20 |

Errors use `application/problem+json` with `type`, `title`, `status`, `code`, `detail`, and `request_id`.

## Rules the API enforces

- Only `APP_ORIGIN` may call with credentials, and state-changing requests carrying an `Origin` header must match it.
- JSON is capped at 1 MiB and rejects unknown fields.
- `X-Request-ID` is accepted or generated, and echoed on every response.
- Security headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, a restrictive permissions policy, and `Strict-Transport-Security` whenever `COOKIE_SECURE` says this is an HTTPS deployment.
- Login is limited per address and per account, so one host cannot spray a single address.
- Argon2 parameters read from a stored hash are bounded; a tampered or corrupt hash cannot force unbounded memory and CPU.
- Passwords are 12 to 128 characters, hashed with Argon2id at 64 MiB, 3 iterations, parallelism 2.

## Roles and permissions

| Role | Can |
| --- | --- |
| `user` | `account.read`, `account.update`, `sessions.read`, `sessions.revoke`, `progress.read`, `progress.write`, `profile.read`, `profile.write` |
| `admin` | everything above, plus `users.read`, `users.manage`, `roles.manage` |

Permissions are baked into the access token, so a role change lands on the next sign-in or refresh. Middleware checks permissions on every route.

## The internal permission check

Other trusted services ask:

```http
POST /internal/v1/authz/check
X-Internal-Token: <shared secret>
Content-Type: application/json

{"user_id":"<uuid>","permission":"users.read"}
```

It reads the account's current status and roles, so it is fresher than a client's token. The endpoint is disabled when `INTERNAL_SERVICE_TOKEN` is empty, returns `401` for a wrong token, is rate limited per address, and production refuses to start if the token still holds the value published in `.env.example`.

## Data

PostgreSQL migrations live in `internal/storage/migrations`. They are embedded in the binary and run through goose. Add the next number and leave applied migrations unchanged. The active identity tables are listed below.

| Table | Holds |
| --- | --- |
| `users` | email, password hash, status, display name, timestamps, `cognito_sub`, `revoked_before` |
| `roles`, `permissions`, `role_permissions`, `user_roles` | who may do what |
| `sessions` | refresh-token hash, family, client metadata, expiry, revocation |
| `one_time_tokens` | hashed verification and reset tokens |
| `audit_events` | actor, subject, action, IP, metadata |
| `outbox_events` | queued email with retry state |
| `profiles` | one row per account: unique handle, display name, avatar URL, visibility, leaderboard opt-in |

Indexes cover user status, active sessions, token lookup, audit history, pending outbox work, token and session expiry, and delivered outbox rows — the last three exist for the cleanup sweeper.

Privileged changes write their audit row in the same database transaction as the change itself: suspending a user, granting or revoking a role, resetting a password, verifying an email, updating a display name, and revoking a session either all commit or all roll back. A failed audit insert therefore fails the whole action, never a silent unaudited change. High-volume events (login, refresh reuse, Cognito sign-in) are recorded after the fact; a failed write there is logged at `Warn` with the request ID, counted in `rugo_user_audit_write_failed_total`, and must not fail the request. Audit rows past `AUDIT_RETENTION` are removed by the sweeper, so the table stays bounded; see Housekeeping.

CockroachDB migrations live in `internal/storage/cockroach/migrations`. The active learning tables are separate from historical PostgreSQL progress tables.

| Table | Holds |
| --- | --- |
| `course_editions`, `chapters`, `levels`, `level_examples` | Published content, ordering, examples and rules |
| `attempts` | One accepted submission per account and completion ID |
| `level_progress` | Best stars and speed, clears and time per account, edition and level |
| `progress_daily`, `activity_days` | Daily scores and dates for streaks |
| `carried_totals` | Imported practice totals beyond the per-level records |

### Cognito identity

Cognito proves who someone is; this service still owns the account. The canonical record is always a `users` row.

- `users.cognito_sub` holds the subject. A partial unique index allows at most one live account per subject and leaves local accounts unlinked.
- Accounts created through Cognito store a placeholder in `password_hash`, so password login always fails for them.
- `postgres.Store` exposes `CreateUserFromCognito`, `GetUserByCognitoSub`, and `LinkCognitoSub`. Errors distinguish `cognito_sub_taken`, `cognito_sub_already_linked`, `email_exists`, and `cognito_identity_not_found`.
- Linking the same subject twice is idempotent; re-pointing an account at a different subject is refused.
- Soft-deleted accounts keep their `cognito_sub`. Signing in again returns `cognito_sub_taken` until an operator restores the account or clears the link, so a deleted identity cannot quietly become a second account.

- `POST /v1/auth/cognito/session` and `POST /v1/auth/cognito/link` are the only routes that reach these queries, and both require a verified id token.

Setting the three `COGNITO_*` variables turns sign-in through a pool on; leaving them empty keeps the two routes answering `404 cognito_disabled`. No AWS SDK is involved, so the image is unchanged; [`aws-services.md`](aws-services.md) tracks the live inventory and what breaks when the pool is unreachable.

## Public profiles

A profile is the public face of an account: a unique handle, a display name, an optional avatar URL, and the choice of whether strangers may see it. The email, password, sessions, and raw practice seconds are never part of it.

| Method | Path | Body |
| --- | --- | --- |
| `GET` | `/v1/profile` | — the signed-in account's profile and stats; creates the profile on first use |
| `PATCH` | `/v1/profile` | any of `{handle, display_name, avatar_url, visibility, show_on_leaderboard}`; returns the fresh profile |
| `GET` | `/v1/profiles/{handle}` | — a public profile and stats; `404 profile_not_found` when private or missing |

New profiles start private with league participation off. Publishing and joining the league are separate choices. Saving a private profile clears participation. Migration `0009_profile_consent.sql` preserves all previously stored settings.

The first read is the create: `EnsureProfile` inserts the row with `display_name` copied from `users.display_name` (or `Typist`) and a generated `typist_<12 hex>` handle, so the profile tab works before the account picks a handle. Two simultaneous first reads are safe: the loser of the `ON CONFLICT (user_id)` insert reads the row the winner created. Handles are 3–20 lowercase letters, numbers, or underscores; a case-insensitive duplicate is `409 handle_taken`. Avatar URLs must be `http` or `https` and at most 500 characters.

- **Private means indistinguishable from missing.** `GET /v1/profiles/{handle}` answers `404` for a private profile, so a stranger cannot enumerate who opted out. The owner still sees it through `GET /v1/profile`.
- **Stats are bounded.** The response carries all-time levels, XP, lessons, and best WPM from the progress service, plus the current ISO week (Monday 00:00 UTC). One CockroachDB query reads lifetime and weekly counters at the same timestamp. Lessons include replays, XP counts first clears, and practice seconds are omitted.
- **Profile settings survive a stats outage.** PostgreSQL owns visibility and identity. After checking visibility or saving changes, Profile gives Progress two seconds to return a course record. If that read fails, the API returns the profile with `stats.unavailable: true`. Clients should ignore numeric placeholders and retry with GET. A healthy response omits the flag.
- **The settings stay private.** `visibility` and `show_on_leaderboard` appear only on the owner's response; both gate the daily leaderboard. A handle can be renamed, but the old one is immediately free.

The table has a foreign key to `users` with `ON DELETE CASCADE`, unlike the progress tables: a profile is identity, not learning data, and is meaningless without the account. Migration `0008_profiles.sql` creates the table and adds `profile.read` / `profile.write` to the `user` and `admin` roles.

## Daily league

The result screen requests `GET /v1/leagues/daily?view=standing` once the
save is confirmed. It uses the same authorization and request budget as
the full board. The response keeps `me`, `day`, `resets_at` and an empty
`entries` array. Private, opted-out and scoreless learners need only their
own profile and totals. Other learners use the ID-only ranking projection
from the first page. Both views can use the
[small opt-in lookup](horizontal-scaling.md#when-most-scores-are-private).
If a checkout exceeds the admission budget, HTTP 429 carries
`league_busy` and `Retry-After: 1`. A failed rank read leaves the saved
lesson intact. The full Leagues page can fetch a fresh board later.

`GET /v1/leagues/daily` returns the current UTC day's leaderboard for a signed-in learner. The board resets at midnight UTC with no scheduled job: every request asks for the current UTC date and returns `resets_at` as the next UTC midnight.

- **Ranking.** `progress_daily` rows for the current UTC day are ordered by `lessons` desc, `best_wpm` desc, `xp` desc, then `user_id` asc. Lessons include replays; best WPM and XP break ties. Ranks are assigned after privacy filtering, so the visible top 20 has ranks 1..N with no gaps.
- **Privacy.** The service reads 128 scores at a time until the top 20 are filled. Further pages use up to 768 scores and only request the set of visible IDs. The cursor carries all four ordering fields. Each replica groups requests with the same day, cursor and projection for 1 ms. The first page can wait 32 ms when another board read started in the previous 100 ms. Identical requests can also join during pool acquisition. The batch closes before either query starts. No completed page or personalized response is cached. Paging stops once the public top 20 and personal rank are resolved or scores run out. Only profiles with `visibility='public'` and `show_on_leaderboard=true` are kept; PostgreSQL applies the same filter to both projections. The profile service checks full profiles again. Email, seconds, privacy flags, and private profiles never appear in the response.
- **Own status.** The personal score and the board use the same exact UTC date, including requests that cross midnight. The signed-in account gets `me` even when not listed. `opted_in` is true only for a public opted-in profile; `rank` is 0 when opted out or without a qualifying score, while `lessons`, `xp`, and `best_wpm` are the learner's own UTC-day totals. Viewing the page calls the profile ensure path, so a first-time account gets a private placeholder profile with participation off.
- **Composition.** `internal/league` joins two reads across the database split without a cross-database join: `progress.Service.DailyLeaderboard`/`DailyTotalsForUser` on CockroachDB and `profile.Service.Own`/`LeaderboardProfiles` on PostgreSQL. The learning store serves the board with a strong read so a just-recorded lesson counts. The route uses the existing `progress.read` permission, so issued tokens keep working, and shares its address budget between the two league views.
- **Storage and docs.** CockroachDB migration `0003_leaderboard.sql` adds `progress_daily_day_board_idx` on `(day, lessons DESC, best_wpm DESC, xp DESC, user_id)`; the index is an additive read optimization and is harmless if a rollback leaves it in place.

## Learning progress

The server is authoritative for progress. Each snapshot reads levels, carried totals, activity dates and the UTC-day score on one connection in a pipelined read-only transaction. The service computes summary XP from those rows. The browser keeps a per-account cache of the last snapshot and a per-account pending-completion queue; a queued clear is saved with its `completion_id` before its first send and retries until the server confirms it, so an offline clear is not lost and is still counted only once.

| Method | Path | Body |
| --- | --- | --- |
| `GET` | `/v1/progress` | — returns `summary`, `levels`, `edition_id`, `activity_days`, and today's totals (`today`) |
| `GET` | `/v1/leagues/daily` | — current UTC-day board: `{day, resets_at, entries, me}`; up to 20 public opted-in entries, plus the signed-in account's own totals and rank |
| `POST` | `/v1/progress/completions` | `{level_key, stars, wpm, seconds, completion_id, edition_id?}`; `200` with `{level, first_clear, xp_awarded}` (a replayed `completion_id` returns the stored level with `first_clear=false`, `xp_awarded=0`) |
| `PUT` | `/v1/progress` | `{levels: [{key, stars, best_wpm}], totals: {lessons, seconds, best_wpm}}`, up to 200 levels; backfills a device's local clears and totals; `204`, no body |
| `GET` | `/v1/courses/current` | public; the published edition with chapters, levels, and pass rules. `404 course_unavailable` when the learning database is unconfigured |
| `GET` | `/v1/courses/{edition_id}/lessons/{level_key}` | public; the 10 assembled round texts, pass rules, and `case_sensitive` for one level. Assembly ports the client's selection and pairing rules; hand-practice strings stay client-side |

`level_key` is `c<chapter>l<level>` (for example `c1l3`), checked against the course bounds. Stars, WPM, and seconds are range-checked before they reach storage; a bad body is `400 invalid_request`.

- **One transaction per clear.** The first batch checks the published level and prior clear and claims the completion ID in `attempts`. An invalid level rolls back the claim. Only a new ID proceeds to the second batch, which updates `level_progress`, `progress_daily` and `activity_days`. Both batches share one serializable transaction. A conflict retries the whole operation.
- **Retries are safe.** The same account and `completion_id` return the stored result without adding a second lesson or awarding XP again.
- **Replays count.** A new ID on a cleared level adds practice seconds and a lesson. Each level earns 20 XP once.
- **One-time device import.** The browser omits skipped levels even if the path has advanced beyond them. Duplicate records for one level contribute the highest stars and fastest speed independently. A device with an old `rugo-progress` blob uploads its cleared levels, totals, and activity dates once with `PUT /v1/progress` on sign-in. That statement inserts missing rows and only raises existing stars and WPM — it never touches `clears` or `seconds`, so re-importing (or importing from two devices at once) cannot double-count. Per-level time stays 0 because the browser only stores totals, and the daily rollup is never fabricated from imported dates, so it starts at cutover.
- **Totals the rows cannot hold are carried.** The browser knows how many lessons a device played and how long it spent, but not how a replay split across levels. Import therefore writes the residual, `totals.lessons - SUM(clears)` and `totals.seconds - SUM(seconds)`, to `carried_totals` in CockroachDB, keeping the larger residual it already had. The summary adds those extras and takes the larger `best_wpm`, so a second device shows the same lessons and seconds as the device that imported. A later completion still adds to the sums on top of the carry. Only the per-level split stays approximate.
- **The server snapshot replaces the cache, it does not merge.** On sign-in the client fetches the snapshot and derives display state from it alone: `completed` is the highest cleared level plus one, levels below that frontier with no server row are unearned, and today's totals and streak dates come from the server. The per-account browser cache exists only for instant first paint and offline display, and the pending queue holds clears the server has not confirmed yet.

### Progress already split into its own database

Progress lives in CockroachDB. Identity (users, sessions, roles, outbox, audit, and profiles) stays in PostgreSQL. The split has landed (Stages 2-5 of `docs/plans/2026-12-15-cockroachdb-course-progress.md`); there is no fallback store to select.

- No foreign keys, joins, or cascade to `users`, `sessions`, or roles. `user_id` is an opaque uuid the owning service reads from the access token, so the rows stay valid in their own database.
- `internal/progress` owns validation and scoring. It uses `progress.Store` for snapshots, exact UTC days, aggregate records, leaderboard pages and writes. Profile depends on the single method in `profile.ProgressReader`. League asks Profile for eligible identities and Progress for scores.
- `internal/storage/cockroach` implements the interface on CockroachDB. It deduplicates with an `attempts` primary key and a serializable retry loop instead of the old advisory lock, validates levels against the published course tables, and stores imported activity dates for the streak without fabricating a daily rollup. Course reads come from `internal/course`, served only by the CockroachDB store.
- Production startup refuses an empty `LEARNING_DATABASE_URL`. A development boot without it serves identity routes and answers `503` on progress routes. The PostgreSQL progress tables (`progress_levels`, `progress_totals`, `progress_daily`) stay as read-only history for rollback and for the importer; the PostgreSQL request-path progress methods are removed.
- Reads are split by kind (Stage 5): course and lesson endpoints and public profile stats are bounded follower reads (five seconds as of five seconds ago, one read-only transaction per read, strong retry on timestamp error). Course and lesson misses are checked once against the current publication before returning 404. The API keeps immutable examples cached for an hour at each replica (128 levels maximum). Course metadata supports 60-second HTTP caching and conditional ETag reads. Assembled lesson responses use `no-store` so their random prompts stay fresh. Own snapshot, own profile, and the completion write path stay strong. Learning reads are counted by kind in `rugo_user_learning_reads_total`.
- Backups: the nightly `pg_dump` job dumps PostgreSQL only. It does not cover CockroachDB. Learning data needs its own CockroachDB backup (`BACKUP INTO` an external store, verified with `SHOW BACKUP`) before the split is called production-safe; see the CI/CD guide.

Migration `0005_progress.sql` creates `progress_levels` and adds `progress.read` / `progress.write` to the `user` and `admin` roles; `0006_progress_totals.sql` adds the carried totals; `0007_progress_daily.sql` adds the per-day rollup. Migration `0008_profiles.sql` adds the public profile table and its permissions. These PostgreSQL migrations stay for history and rollback; the CockroachDB schema lives under `storage/cockroach/migrations/`, where `0003_leaderboard.sql` adds the daily board index.

## Email

Handlers write the message into `outbox_events` in the same transaction as the state change, so a failed email never rolls back a registration and a rolled-back registration never sends mail.

The worker leases one row immediately before each send with `FOR UPDATE SKIP LOCKED`. Migration 0010 adds the claim UUID. The lease lasts 60 seconds, SMTP has a 35-second deadline, and only the current unexpired owner can acknowledge or reschedule a delivery. Delivery is **at least once**: a crash between sending and updating can duplicate a message.

A message with an unknown topic or unreadable payload is retired immediately, and a delivery that keeps failing is retired after 24 claims, so one poison row cannot be retried forever. Retired rows keep their error for `RETENTION_OUTBOX_WINDOW` and are then removed by the sweep.

| Setting | Behaviour |
| --- | --- |
| `MAILER=log` | Records metadata only, never the body |
| `MAILER=smtp` | Sends through `SMTP_ADDR` as `MAIL_FROM`; Mailpit catches it locally |

Links put the token in the URL fragment (`/verify-email#token=…`), so it never appears in a request line, access log, or `Referer` header. The client reads `location.hash` and posts the token.

Bodies contain those tokens, so the hop matters: `SMTP_TLS=starttls` refuses a relay that cannot upgrade, `opportunistic` upgrades when offered, `none` sends in clear text. Development defaults to `none` because local Mailpit has no certificate; a clear-text relay must never carry these links. With `SMTP_USERNAME` and `SMTP_PASSWORD` both set (a partial pair refuses startup), the mailer signs in with AUTH PLAIN after any upgrade and before MAIL FROM. A password with `SMTP_TLS=none` refuses startup unless the relay is on localhost.

One-time tokens are locked before they are stored: the outbox payload carries `enc:v1:` ciphertext, never the raw token. The worker unlocks with `OUTBOX_ENCRYPTION_KEY` (base64, 32 bytes; required in production, ephemeral with a warning in development) and builds the link at send time. A legacy plain row from before encryption is sent once unchanged; a row locked with another key is retired unsent, never retried.

## Housekeeping

Expired tokens and sessions are dead the moment they expire, but nothing else deletes them. A PostgreSQL advisory lock allows one sweeper at a time across replicas. The sweeper runs inside the API process every `RETENTION_INTERVAL` and removes:

- expired one-time tokens,
- expired sessions,
- outbox rows delivered more than `RETENTION_OUTBOX_WINDOW` ago,
- audit rows older than `AUDIT_RETENTION` (default 8760h, one year).

A row exactly at the audit cutoff survives until a later sweep, because the delete is strictly older-than. `AUDIT_RETENTION=0` turns only the audit sweep off; the other tables still sweep. A negative value fails startup.

Each table is swept in batches of 1000 with a bounded number of batches per tick, so a large backlog drains over several ticks instead of holding a lock.

Two rows are kept on purpose: a consumed but unexpired token (so replaying it still says "already used") and a revoked but unexpired session (so the sign-out stays visible in account history). Pending outbox rows are never deleted.

`RETENTION_INTERVAL=0` turns the sweep off and production warns at startup, because then nothing removes these rows.

## Metrics

`cmd/api` keeps a Prometheus registry under the `rugo_user` namespace and serves it on its own listener, `METRICS_ADDR` (default `127.0.0.1:9091`, `off` disables it). The API port answers `404` for `/metrics`, so a scrape never touches the surface users reach.

| Metric | Type | Labels |
| --- | --- | --- |
| `rugo_user_http_requests_total` | counter | `method`, `path`, `status` |
| `rugo_user_http_request_duration_seconds` | histogram | `method`, `path` |
| `rugo_user_panics_total` | counter | none |
| `rugo_user_build_info` | gauge | `version` |
| `rugo_user_audit_write_failed_total` | counter | none |
| `rugo_user_outbox_dead_total` | counter | none |
| `rugo_user_email_delivery_failed_total` | counter | none |
| `rugo_user_revocation_refresh_failed_total` | counter | none |
| `rugo_user_retention_deleted_total` | counter | `table` |

Latency buckets run from 5 ms to 10 s. The `path` label is folded into `health`, `auth_user`, `auth_session`, `account`, `admin`, `internal`, `metrics`, or `other`, so series count stays fixed as traffic and identifiers grow.

A panicking request increments `rugo_user_panics_total` but not the request counter, because the recoverer sits outside the logging middleware. Alert on panics directly instead of inferring them from status codes.

The five failure counters count what used to be log-only failures. `rugo_user_audit_write_failed_total` counts failed best-effort audit writes on the volume paths (login, refresh reuse, Cognito sign-in); the request still succeeds. `rugo_user_outbox_dead_total` counts messages retired as dead. `rugo_user_email_delivery_failed_total` counts sends that failed and will be retried. `rugo_user_revocation_refresh_failed_total` counts snapshot reloads that failed, with the previous snapshot kept. `rugo_user_retention_deleted_total{table}` counts rows the sweeper removed, per table; a failed table sweep adds nothing, because the counter is for deletions, and its `Warn` log remains the failure signal. All five are present at zero after startup.

No tracing exporter is configured yet.

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `APP_ENV` | `development` | `development`, `test`, or `production`; anything else stops startup |
| `PORT` | `3001` | API port |
| `METRICS_ADDR` | `127.0.0.1:9091` | Prometheus listener, separate from `PORT`; `off` disables it |
| `DATABASE_URL` | local development URL | Required in production |
| `LEARNING_DATABASE_URL` | empty | CockroachDB URL for course progress; required in production. Progress writes and stats reads use it; identity stays on PostgreSQL. An empty value in development boots identity-only routes (progress answers 503). |
| `LEARNING_EDITION_ID` | `typing-v4` | Published course edition the learning store reads and writes by default |
| `LEARNING_AUTO_MIGRATE` | `false` | Apply CockroachDB learning migrations at startup; needs `LEARNING_DATABASE_URL` |
| `APP_ORIGIN` | `http://localhost:5173` | CORS and origin checks |
| `PUBLIC_APP_URL` | `http://localhost:5173` | Links in verification and reset email |
| `JWT_PRIVATE_KEY` | random in development | Base64 Ed25519 seed or private key; required in production |
| `JWT_KEY_ID` | `dev-1` | Key ID in the token header |
| `JWT_ISSUER` | `rugo-user` | Token issuer |
| `JWT_AUDIENCE` | `rugo-api` | Token audience |
| `ACCESS_TOKEN_TTL` | `15m` | Must be shorter than the refresh TTL |
| `REFRESH_TOKEN_TTL` | `720h` | Session lifetime |
| `COOKIE_SECURE` | true in production | Also the signal that this deployment is HTTPS |
| `COOKIE_DOMAIN` | empty | Optional cookie domain |
| `MAILER` | `log` | `log` or `smtp` |
| `SMTP_ADDR` | `localhost:1025` | SMTP server |
| `MAIL_FROM` | `no-reply@rugo.local` | Envelope sender |
| `SMTP_TLS` | `none` in development, `starttls` in production | `starttls`, `opportunistic`, or `none` |
| `INTERNAL_SERVICE_TOKEN` | empty | Enables the internal permission check |
| `COGNITO_REGION` | empty | Region of the user pool; also part of the token issuer |
| `COGNITO_USER_POOL_ID` | empty | Pool whose id tokens are accepted |
| `COGNITO_CLIENT_ID` | empty | App client id, checked as the token audience |
| `RATE_LIMIT_ENABLED` | `true` | Enforce request limits |
| `POSTGRES_MAX_CONNS` | `10` | PostgreSQL connections per API process |
| `LEARNING_MAX_CONNS` | `10` | CockroachDB connections per API process |
| `RATE_LIMIT_BACKEND` | `local` | Use `redis` for shared atomic budgets. Use a dedicated Redis with no eviction. On failure each process divides its local rate and burst by the replica count (minimum burst one), logs a warning and lets one request probe after 100 ms. Repeated failures double the delay up to one second. |
| `REPLICA_COUNT` | `1` | Maximum simultaneous API processes including deployment overlap. Multiple processes require Redis for shared limits. |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-For` only when the peer is in `TRUSTED_PROXIES`; `true` without proxies stops startup |
| `TRUSTED_PROXIES` | empty | Comma-separated IPs/CIDRs of trusted proxies (e.g. Railway edge); production value is read off the live deployment |
| `REVOCATION_REFRESH_INTERVAL` | `5s` | How often replicas reload the ban list |
| `REVOCATION_BUS` | `none` | `none` keeps bans local; `redis` shares them between instances |
| `REDIS_URL` | empty | Required when either limits or revocation uses Redis |
| `REVOCATION_CHANNEL` | `rugo:revocations` | Channel name, so two environments can share one Redis |
| `RETENTION_INTERVAL` | `1h` | Cleanup cadence; `0` disables it |
| `RETENTION_OUTBOX_WINDOW` | `168h` | How long delivered email rows are kept |
| `AUDIT_RETENTION` | `8760h` | How long audit rows are kept; `0` disables the audit sweep; a negative value fails startup |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `AUTO_MIGRATE` | `false` | Apply migrations at API startup |

Generate a signing key from the repository root with `go run ./services/user/cmd/keygen` and keep `.secrets/` out of git. Compose reads optional values from the repository-root `.env`.

## When something goes wrong

| Situation | What happens |
| --- | --- |
| Database unreachable at startup | The API refuses to start |
| Database goes away later | `/readyz` returns `503`; the process stays up |
| JWT key invalid | The API refuses to start |
| Email delivery fails | The outbox row stays pending with backoff; the registration or reset still stands |
| Two refreshes race | The session family is revoked instead of issuing overlapping tokens |
| Process restarts | Local budgets and caches reset. Shared limits survive API restarts. |
| Ban written elsewhere | Visible within `REVOCATION_REFRESH_INTERVAL`, or at once with the bus |
| Redis unavailable (shared limits) | Reduced per-process budgets, a warning and fallback metrics until recovery |
| Redis unreachable (bus on) | The ban commits and applies locally; other replicas catch up on the next reload |

## Before you deploy

- Bans and forced sign-outs land on the next request, and on other replicas within `REVOCATION_REFRESH_INTERVAL`.
- Permission claims inside a client's token can be up to 15 minutes stale. Use the internal check when freshness matters.
- The refresh cookie is hardcoded to `SameSite=Lax`, which works when app and API share a site. On different registrable domains, add a configurable `SameSite=None; Secure` first.
- Rate limits, audit entries, and session IPs use the TCP peer address by default, and proxy headers are ignored. Set `TRUST_PROXY=true` with named `TRUSTED_PROXIES` (IPs/CIDRs) only behind a trusted proxy such as Railway's, after reading the real hop count off the live deployment; startup refuses `TRUST_PROXY=true` without proxies. With trust on, the client IP is the first untrusted `X-Forwarded-For` entry from the right; an unparseable entry falls back to the TCP peer.
- Every log line carries `service`, `version`, and the request ID when in a request, so one failed request traces through handlers and services from logs alone. `rugo_user_build_info{version}` reports the running build on the metrics listener.
- Prometheus must scrape `METRICS_ADDR`, not `PORT`, over a private network.
- Token rotation uses a single Ed25519 key. To rotate, deploy a new key and let old access tokens expire.

## Local operations

```bash
npm run db:up
npm run migrate:up
npm run dev:user
```

Or the full container stack:

```bash
docker compose up --build
```

Admin commands:

```bash
go -C services/user run ./cmd/admin list-users
go -C services/user run ./cmd/admin grant-role <user-id> admin
go -C services/user run ./cmd/admin set-status <user-id> suspended
```

## Backups

The database is dumped in PostgreSQL custom format by `scripts/backup.sh`. Each run writes a `rugo-<label>-<stamp>.dump` file plus a SHA-256 check file, uploads both outside the host with `rclone`, re-reads the uploaded check file to confirm it matches, and deletes dumps older than `BACKUP_RETENTION_DAYS` (default 14). The job fails loud: an empty dump, a failed check file, a failed upload or a failed prune all exit non-zero.

Two callers use the script. The nightly `backup.yml` workflow dumps, then proves the dump by restoring the newest one into a throwaway database, comparing `users` and `audit_events` row counts with the source, and signing in against an API booted on the restored data. The Railway deploy workflow takes a `pre-deploy` dump before it runs migrations, and stops if that fails. A dump that has never been restored is not a backup, so the restore is part of the nightly job, not a separate chore.

Production runs with `AUTO_MIGRATE=false`. Migrations run as a one-off step (`/app/migrate up`) before the new version serves, never inside every replica at startup. On Kubernetes later the same step becomes a Job. Image rollback never undoes schema; to undo a bad migration, restore the matching dump and redeploy the previous image. See [Backups and restore](../contributor-guides/ci-cd.md#backups-and-restore) for the commands, the secrets and the restore runbook.

## Related

- [Design plan](../plans/2026-10-27-user-service.md)
- [Contributor guide](../contributor-guides/go-services.md)
- [Test documentation](../tests-docs/user-service.md)
