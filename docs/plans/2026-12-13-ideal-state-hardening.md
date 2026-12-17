# Plan: the ideal state, and the stages that get us there without caveats

- Status: in progress — I1–I9 (except I8 learning drill) and I11 done; I10 open; see `2026-12-17-readiness-remediation.md` for the remaining items
- Owner: engineering
- Created: 2026-12-13
- Target: production on Railway today; a vanilla Kubernetes cluster later, with no redesign

## How to read this plan

This plan is written **ideal-state first**. The section *Desired end state* is the
specification: the finished system, stated as invariants, each with the exact
observation that proves it. The implementation stages after it only exist to reach
that state. A stage is not "done when the code is merged"; it is done when its
acceptance test passes exactly as written. If a claim in this document cannot be
checked by a named test, a named query, or a named drill, it does not belong in
the *Desired end state* — it belongs in *Open questions*.

Every stage is one commit-sized step on its own `dev/<topic>` branch (200–600
changed lines per `AGENTS.md`), leaves the branch buildable with tests passing,
and updates the docs it renders stale in the same commit. Nothing here lands on
`main` directly, and nothing merges without the repository owner's approval.

## Problem

The Go user service in `services/user` is already well-shaped for correctness:
registration, password reset, suspension, and progress writes are atomic
transactions; email goes through a transactional outbox with
`FOR UPDATE SKIP LOCKED` claiming, quadratic backoff capped at one hour, and
retirement after 24 claims; bans propagate through an in-memory revocation
snapshot refreshed from PostgreSQL every 5 s, optionally fanned out over Redis.

What is missing is not the happy path — it is everything around it:

1. **Audit rows are best-effort.** Privileged actions record their audit event
   *after* the transaction commits, with the error discarded
   (`_ = s.audit.Record(...)` in `internal/authorization/service.go`,
   `internal/account/service.go`, `internal/session/service.go`,
   `internal/recovery/service.go`, `internal/register/service.go`, and
   `cmd/admin/main.go`). A failed audit insert loses the record of a ban or a
   role grant silently, exactly when the record matters most.
2. **`audit_events` is never pruned.** The retention sweeper deletes expired
   tokens, expired sessions, and delivered outbox rows after
   `RETENTION_OUTBOX_WINDOW` (`internal/retention/retention.go`,
   `internal/storage/postgres/maintenance.go`). The audit table grows without
   bound on a 0.5 GB Railway free-tier volume.
3. **A bearer credential is persisted in clear text.** The previous plan
   (`2026-12-07` outbox work, see [`../plan.md`](../plan.md)) removed the raw
   *link* from `outbox_events.payload`, but `mailer.Message.Token` — the raw
   one-time token itself — is still stored verbatim (`internal/mailer/mailer.go`:
   "Token is the raw one-time bearer token persisted in the outbox payload").
   Anyone who can read the outbox table holds working verification and reset
   links until they expire.
4. **Production email cannot authenticate.** `mailer.SMTP` never calls
   `client.Auth` — there is no username/password support anywhere in the
   module. It can only talk to an open relay. Real providers require
   authentication, DKIM/SPF alignment, and reputation; none of that is
   reachable through the current `Send` implementation.
5. **Client IP is wrong behind the production proxy.** `clientIP()` in
   `internal/httpapi/middleware.go` returns the TCP peer. On Railway that is
   the platform proxy, so every user's rate-limit bucket is shared, and every
   audit row records the proxy's address instead of the user's.
6. **Only HTTP-middleware logs carry `request_id`.** `logRequests` and the
   panic recoverer log it, but service-layer logs (register, login, outbox,
   retention, revocation) have no request context, so a failed request cannot
   be followed through the layers from the log alone — despite
   [`../systems/observability.md`](../systems/observability.md) promising
   "Every log line carries the request ID."
7. **Failures are logged but never alerted on.** Metrics exist
   (`rugo_user_http_requests_total`, duration histogram, `rugo_user_panics_total`,
   `rugo_user_revocation_events_total` on the separate `METRICS_ADDR` listener),
   but Prometheus/Grafana only run locally under the Compose `observability`
   profile. As [`../contributor-guides/ci-cd.md`](../contributor-guides/ci-cd.md)
   states: "Alerting: Prometheus and Grafana run locally, not on the Railway
   services." There is no outbox-depth, audit-write-failure, or
   revocation-refresh-failure signal at all — those failures only produce log
   lines that expire with Railway's short free-plan log retention.
8. **The Railway deploy path has no backup.** `scripts/deploy.sh` dumps the
   database before deploying, but only on the self-hosted path. The Railway
   path (`railway-deploy.yml`) applies migrations (currently with
   `AUTO_MIGRATE=true` on the service, per the CI/CD guide) with no dump, and
   rollbacks do not undo schema. A bad migration on Railway is unrecoverable
   except by whatever Railway's own backups happen to hold.
9. **Scale knobs are compiled in.** The connection pool is hardcoded
   (`config.MaxConns = 10` in `internal/storage/postgres/store.go`), and
   readiness does not flip during shutdown drain. Both are invisible at one
   replica and load-bearing at ten.

## Desired end state

The finished system behaves as follows. These are invariants, not aspirations:
each one names how to prove it. Stages below exist solely to make every
invariant true; no stage is allowed to declare victory on a weaker reading.

### Architecture (unchanged in shape, completed in proof)

```
browser ──HTTPS──▶ rugo-web (static, Railway CDN)
                      │  bearer token + kit_refresh cookie (same-site)
                      ▼
              Rugo-TypeFast API (Go, stateless, PORT-driven)
                handlers ─▶ services ─▶ PostgreSQL (source of truth)
                │             │  ├─ outbox ─▶ authenticated mailer ─▶ provider SMTP/API
                │             │  ├─ audit (same transaction as the change)
                │             │  └─ revocation snapshot (in-memory, ★Redis μs)
                │             └─ JWKS cache (1 h TTL, stale-on-error)
                ├─ JSON logs to stdout, every line: request_id + service + version
                └─ /metrics on METRICS_ADDR only (never on the API port)
                      │
        external checker ─▶ /healthz (1 min), /readyz (5 min) ─▶ alert destination
        scheduled backup ─▶ pg_dump + checksum ─▶ off-Railway object storage
        restore drill ────▶ throwaway DB from latest dump ─▶ smoke login passes

Kubernetes later: the SAME image, promoted by digest. Probes map 1:1 to
/healthz and /readyz. Migrations run as a Job, never per-replica.
★ Redis joins only when a second API replica exists (revocation bus +
shared rate limits). No other service is added at any stage of this plan.
```

### Invariants

**I1 — No privileged change without its audit row.**
Suspending a user, granting/revoking a role, resetting a password, consuming a
verification token, and every `admin` CLI mutation write their `audit_events`
row **inside the same transaction** as the change. If the audit insert fails,
the change rolls back. Volume events (register, login, refresh-reuse) may stay
best-effort, but a failed insert logs a `Warn` with `request_id` and increments
`rugo_user_audit_write_failed_total` — it is never discarded silently again.
*Proof:* integration test that forces the audit insert to fail (see Stage 2)
observes the privileged change absent; grep gate finds no
`_ = *.Record(` on any privileged path. No caveat: "the audit insert failed
but the ban went through" is impossible by construction, not unlikely by luck.

**I2 — Every table is bounded.**
`audit_events` is pruned by the retention sweeper at `AUDIT_RETENTION`
(default 8760h = 365 days; `0` disables that table's sweep, negative values
fail startup). Rows strictly older than the cutoff are deleted in batches;
a row exactly at the cutoff survives until a later sweep. *Proof:* sweeper
tests pin the clock and assert boundary behaviour per table; an integration
test inserts rows on both sides of the cutoff and counts survivors.

**I3 — No bearer credential exists at rest in usable form.**
`outbox_events.payload` never contains a raw one-time token. New payloads store
the token AES-256-GCM-encrypted (`enc:v1:` prefix, key from
`OUTBOX_ENCRYPTION_KEY`, base64 32 bytes, required in production). The worker
decrypts only at send time; an undecryptable row is retired with a logged
error, never sent in the clear. Rows written before this stage carry plaintext
(`token` without the prefix) and are still delivered **once** — they expire
within 30 min (reset) / 24 h (verification) regardless. *Proof:* after a
registration, `SELECT payload FROM outbox_events` does not contain the raw
token substring; the delivered message still contains the real
`#token=` link; a row encrypted with the wrong key is retired unsent.

**I4 — Production mail authenticates.**
`SMTP_USERNAME`/`SMTP_PASSWORD` are both-or-neither (a partial pair fails
startup). When set, `smtp.PlainAuth` runs **after** STARTTLS, and startup
refuses a password over `SMTP_TLS=none` except on localhost in development.
When unset, behaviour is byte-for-byte today's (local Mailpit keeps working).
*Proof:* a fake SMTP test server asserts `AUTH PLAIN` precedes `MAIL FROM`;
unset credentials assert no AUTH command is sent; config tests assert the
partial-pair and clear-text-password refusals.

**I5 — Client identity is trustworthy exactly when the proxy is trusted.**
`TRUST_PROXY=false` (default): `X-Forwarded-For` is ignored entirely — today's
behaviour, bit for bit. `TRUST_PROXY=true`: the client IP is the first
untrusted entry walking `X-Forwarded-For` right-to-left past
`TRUSTED_PROXIES` (comma-separated IPs/CIDRs); if every entry is trusted, the
leftmost entry wins; an unparseable entry stops the walk and falls back to
`RemoteAddr`. *Proof:* table tests for spoofed header with trust off (ignored),
multi-hop chain with the platform proxy trusted (real client returned), chain
with an untrusted hop (that hop returned, spoofed entries to its left ignored),
and malformed entries — for rate-limit keys, audit IPs, and session IPs alike,
since all three read the same helper.

**I6 — One request is traceable end to end from logs alone.**
Every log line emitted while handling a request carries that request's
`request_id`, including lines from service packages. Mechanism: a
`loggerFor(ctx)` helper (or `slog` handler reading the context value) used by
register/login/recovery/authorization/account/session/outbox paths, plus
constant `service` and `version` fields (`rugo_user_build_info` gauge and log
field, version stamped at image build). *Proof:* a test drives a failing login
through the handlers and asserts the service-layer log record contains the
same `request_id` as the HTTP 401 response header; `/metrics` output contains
`rugo_user_build_info{version="…"}`.

**I7 — Every failure mode has a signal with a named threshold.**
Counters exist for each currently-log-only failure: audit write failures,
outbox dead-letter retirements, email delivery failures, revocation refresh
failures, retention sweep failures (per-table deletions already logged). An
external checker polls `/healthz` every minute and `/readyz` every five
minutes and alerts a human-operated destination (webhook/email/chat) within
one missed interval. *Proof:* unit tests assert each counter increments on its
failure and is present at zero after startup; a drill points the checker at a
dead URL and observes the alert arrive; the thresholds table in
*Failure modes* is the alert configuration, not documentation of intent.

**I8 — A backup exists off-Railway and has been restored, on a schedule.**
Nightly: `pg_dump` (custom format) + SHA-256 checksum + upload to object
storage outside Railway; the job fails loudly if the dump is empty or the
checksum mismatches; dumps older than the retention window (default 14 days)
are deleted by the job. Before every API deploy (Railway path included), one
additional dump is taken. *Proof:* a restore drill — latest dump into a
throwaway PostgreSQL, row counts compared with production at dump time, then a
real login against the restored database — passes and is recorded with its
date in the runbook. A backup that has never been restored is not a backup;
this invariant is not satisfied by the dump existing.

**I9 — Migrations run exactly once, before the new version serves.**
On Railway: `AUTO_MIGRATE=false`; the deploy workflow runs the image's
`migrate` binary as a one-off step and only then releases the new API. On
Kubernetes later: the same contract becomes a Job. *Proof:* deploy log shows
migration step completing before the health poll that gates the release; a
deliberately broken migration on a staging project fails the workflow before
any new replica serves traffic. Image rollback never pretends to undo schema —
the runbook says restore-from-dump, and I8 makes that possible.

**I10 — Scaling is configuration, not surgery.**
`DB_MAX_CONNS` (default 10, validated 1–200) replaces the hardcoded pool size;
the runbook states the budget `replicas × DB_MAX_CONNS ≤ Postgres
max_connections − headroom`. Readiness flips to 503 the moment shutdown
begins (atomic flag consulted by `handleReady`), while `/healthz` stays 200
until the process exits — so a load balancer drains us instead of racing us.
*Proof:* config tests for bounds; a test that begins shutdown and asserts
`/readyz` 503 + `/healthz` 200; `grep` shows no remaining hardcoded pool size.

**I11 — The request path never depends on optional infrastructure.**
Redis, SMTP, and Cognito may each be down or absent; user requests still
succeed or fail only for the documented reason. This already holds and every
stage must preserve it: the revocation bus publishes after commit with a
250 ms timeout and never returns an error to the caller; Cognito serves stale
JWKS keys on fetch failure; SMTP failure only delays outbox delivery.
*Proof:* existing bus/JWKS/outbox failure tests keep passing untouched at
every stage; no new synchronous call is added to any handler.

**I12 — Docs describe the system that runs.**
[`../systems/user-service.md`](../systems/user-service.md),
[`../systems/observability.md`](../systems/observability.md),
[`../contributor-guides/ci-cd.md`](../contributor-guides/ci-cd.md), and
[`../privacy/data-inventory.md`](../privacy/data-inventory.md) are updated in
the same commit that changes behaviour. The observability page's claim that
"every log line carries the request ID" is false today (I6) and must not be
repeated anywhere until Stage 1 makes it true.

### Invariant status (checked 2026-12-17)

| Invariant | Status | Proof or gap |
| --- | --- | --- |
| I1 — no privileged change without its audit row | done | Store methods take `audit.Event` and insert it in the same transaction (`SetUserStatus`, `GrantRole`, `RevokeRole`, `ResetPassword`, `ConsumeVerification`, `UpdateDisplayName`, `RevokeUserSession`). Forced-failure tests in `authorization/service_test.go` and `login/service_test.go`; `_ = .*Record(` no longer exists; volume events check errors and count in `rugo_user_audit_write_failed_total`. |
| I2 — every table is bounded | done | `AUDIT_RETENTION` (default 8760h, `0` disables, negative refused) and `DeleteAuditEvents` in `retention.go`, pinned-clock tests in `retention_test.go`. |
| I3 — no bearer credential at rest | done | `enc:v1:` cipher in `internal/outbox/token_cipher.go`; production requires `OUTBOX_ENCRYPTION_KEY`; legacy plain rows deliver once; wrong-key rows retire unsent; covered by `outbox/worker_test.go`. |
| I4 — production mail authenticates | done | `SMTP_USERNAME`/`SMTP_PASSWORD` both-or-neither in `config.go`; `smtp.PlainAuth` after STARTTLS in `mailer.go`; config and fake-SMTP tests. |
| I5 — client identity is trustworthy | mechanism done, live value open | `clientIP` in `middleware.go` walks `X-Forwarded-For` under `TRUST_PROXY`/`TRUSTED_PROXIES`, plus the opt-in `RAILWAY_REQUEST_IP` edge `X-Real-IP` path; config tests cover the refusals. The production value is an owner decision (remediation checklist). |
| I6 — one request traceable from logs alone | done | `loggerFor` and `observability.WithRequestID` handler carry `request_id` into service logs; `observability_test.go` asserts the match and `rugo_user_build_info`; `SetBuildInfo` wired in `cmd/api/main.go`. |
| I7 — every failure has a signal and threshold | partial | Counters exist at zero (`prometheus_test.go`, `TestFailureCountersStartAtZero`): audit write, outbox dead, email delivery, revocation refresh, retention deleted. `healthcheck.yml` probes `/healthz` and `/readyz`. Counter thresholds and `ALERT_WEBHOOK_URL` are open: remediation Stage 5 and the owner checklist. |
| I8 — backup proven by a restore on a schedule | partial | PostgreSQL: nightly dump + restore drill in `backup.yml`, pre-deploy dump in `railway-deploy.yml`. CockroachDB: nightly backup in `backup-learning.yml`, but no restore drill and the job skips green until the secret exists: remediation Stages 2 and 3. |
| I9 — migrations run once before serving | done in the workflow; one residual | `railway-deploy.yml` runs migrations before `railway up`; `AUTO_MIGRATE` defaults to false. Residual: `config.Load` does not refuse `AUTO_MIGRATE=true` when `APP_ENV=production`, so a drifted service variable is only caught by review: remediation Stage 4. |
| I10 — scaling is configuration | **open** | The pool size is still hardcoded (`config.MaxConns = 10` in `internal/storage/postgres/store.go` and `internal/storage/cockroach/store.go`); `handleReady` pings only and does not flip to 503 during shutdown drain: remediation Stage 4. |
| I11 — the request path never depends on optional infrastructure | done | Revocation publish failure, JWKS stale-on-error, and outbox failure tests pass (`TestPublishFailureKeepsLocalState`, `registry_test.go`, `outbox/worker_test.go`); no new synchronous call in any handler. |
| I12 — docs describe the system that runs | in progress | This check and Stage 1 of `2026-12-17-readiness-remediation.md`; remaining drift is tracked there. |

### Transactions (the desired boundaries, stated once)

| Write | Atomic unit | Mechanism | Idempotency |
| --- | --- | --- | --- |
| Register | user + role + verification token + **encrypted** outbox row + audit | one tx (`users.go`) | unique email; duplicate → same generic response |
| Resend / forgot | consume old tokens + new token + outbox row | one tx | re-issue supersedes prior token |
| Verify email | consume token + activate user + audit | one tx, `FOR UPDATE` | single-use token |
| Login | session row (audit best-effort, counted on failure) | single insert | — |
| Refresh | rotate hash (CAS) | conditional update | reuse → family revoked |
| Password reset | consume token + new hash + `revoked_before` + revoke sessions + audit | one tx | single-use token |
| Suspend / reactivate | status + marker + session revocation + audit | one tx (`admin.go`) | monotonic marker |
| Grant / revoke role | `user_roles` row + audit | one tx (new in Stage 2) | `ON CONFLICT DO NOTHING` |
| Progress completion | level row + daily rollup | one tx, advisory lock | `completion_id` |
| Progress import | levels + totals | one tx | max-only upserts |
| Outbox claim/send | claim (`SKIP LOCKED`) → send → mark sent/failed/dead | at-least-once | duplicate send possible after crash; token single-use bounds harm |
| Retention sweeps | per-table batched deletes | independent statements | re-running is a no-op |

Isolation stays Read-Committed everywhere; correctness comes from the locks
and conditional updates already in place, not from stronger isolation levels.

### Failure modes (desired behaviour, exactly)

| Failure | User sees | System does | Signal |
| --- | --- | --- | --- |
| DB down at startup | — (deploy fails) | process exits; deploy health gate fails; old version keeps serving | deploy workflow red |
| DB down at runtime | 503s on DB-backed routes | `/healthz` 200, `/readyz` 503; revocation snapshot keeps last state (fail-closed for bans) | external `/readyz` alert ≤5 min |
| SMTP down / auth rejected | verification/reset delayed | outbox retries with backoff; dead after 24 claims | `rugo_user_email_delivery_failed_total`, outbox-dead alert |
| Outbox poison row | none | retired at once (bad payload/topic) or after 24 claims; error kept for the retention window | `rugo_user_outbox_dead_total` |
| Redis down (bus on) | none | bans commit; propagation falls back to 5 s polling | `rugo_user_revocation_events_total{result="failed"}` |
| Cognito JWKS unreachable | Cognito sign-in fails after cached keys expire (~1 h) | stale keys served until then; password sign-in unaffected | log + existing 401s |
| Audit insert fails (privileged) | request fails; change does **not** happen | tx rolls back (I1) | `rugo_user_audit_write_failed_total` |
| Audit insert fails (volume event) | request succeeds | Warn log with `request_id`; counted | same counter |
| Panic in handler | generic 500, no stack trace to client | recovered, stack logged with `request_id` | `rugo_user_panics_total` |
| Disk/volume full from `audit_events` | — | prevented by I2 sweep; sweeper failure itself is counted + logged | `rugo_user_retention_*` |
| Deploy with bad migration | old version keeps serving | migration step fails before release (I9) | workflow red, no traffic shift |
| Process killed / OOM | brief connection errors | Railway restarts; sessions/rate-limit state is per-process by design; DB is truth | `/healthz` alert if >1 min |
| Shutdown (deploy/scale) | in-flight requests drain ≤10 s | `/readyz` 503 immediately, `/healthz` 200 until exit (I10) | — |

### Caching (what is cached, and the rule for adding more)

Kept, unchanged: the in-memory revocation snapshot (sized by bans, checked by
map lookup), the JWKS cache (1 h TTL, stale-on-error, failed-refresh
throttle), permissions inside the 15-minute access token with the internal
authz check for freshness, and the browser's localStorage progress (the
server copy is a sync target, never a cache invalidation problem).

Never cached: sessions, authorization decisions per-request, progress writes.
No general-purpose cache (Redis-as-cache) is introduced by this plan. Redis
arrives only as the revocation bus — and later shared rate limiting — when a
second replica exists, behind the existing `revocation.Publisher` interface.
A cache is added only when a measured query hurts, and its invalidation story
is written in the system doc in the same commit. That is the whole policy.

## Goals

- Make I1–I12 true, in stage order, each proven by its acceptance test.
- Keep every existing behaviour that is correct byte-for-byte where the plan
  says so (trust-off proxy handling, unauthenticated local SMTP, legacy
  plaintext outbox rows delivering once).
- Reach a state where moving to Kubernetes is a manifest-writing exercise:
  same image, same probes, same env contract, migrations as a Job.

## Non-goals

- A new queue, Kafka, or any broker beyond the optional revocation Redis.
- Self-hosted Prometheus/Loki/Grafana on Railway. On the free tier (1 vCPU /
  0.5 GB RAM per service, ~3-day logs) the observability stack cannot live
  next to the API; it stays local for development, and production observability
  is the external checker + counters + durable audit table until the Hobby
  trigger below fires.
- Hash-chained or otherwise tamper-evident audit storage. No compliance
  driver exists; the Railway Postgres operator already owns the table.
- Distributed tracing. One service, one database, one SMTP hop: `request_id`
  in logs (I6) is the trace.
- Read replicas, connection poolers (PgBouncer), or multi-region anything.
- Changing the client's localStorage-first progress model.

## Proposal

Eight stages. Each names its files, its exact acceptance test, and its size
estimate. Stages 1–7 are the Railway-era work; Stage 8 is gated on the
triggers below and may become its own plan when its time comes — its
invariants (I9, I10) are already honoured by Stages 6–7 so it stays cheap.

### Stage 1 — Trustworthy client IP and request-scoped logs (I5, I6)

**Files:** `internal/config/config.go` (+test), `internal/httpapi/middleware.go`
(+test), `internal/httpapi/server.go`, `cmd/api/main.go`, `.env.example`,
`docs/systems/user-service.md`, `docs/systems/observability.md`.

- `TRUST_PROXY` (bool, default false) and `TRUSTED_PROXIES` (comma-separated
  IPs/CIDRs) in config; `TRUST_PROXY=true` with an empty list is a startup
  error — trusting proxies you have not named is trusting everyone.
- `clientIP(r, cfg)` implements the I5 walk; all callers (rate limiter,
  `logRequests`, every handler passing IP to services) use it.
- `slog` handler that injects `request_id` from context; services in
  register/login/recovery/authorization/account/session take the
  context-carrying logger. `service`/`version` fields on the root logger;
  `rugo_user_build_info` gauge (requires the observability metrics interface
  to gain `SetBuildInfo` — a small, contained change).

**Acceptance (exact):**
1. `go test ./internal/httpapi/ -run TestClientIP` passes the table: trust off
   + spoofed `X-Forwarded-For` → `RemoteAddr`; trust on + trusted platform hop
   → real client; untrusted middle hop → that hop; malformed entry → fallback.
2. A handler test drives a bad login and asserts a service-layer log record
   contains the response's `X-Request-ID`.
3. `curl` the metrics listener and find `rugo_user_build_info` with the
   build's version; the API port still answers 404 for `/metrics`
   (existing test untouched).
4. With `TRUST_PROXY` unset, the full existing test suite passes byte-for-byte.

*Size: ~350 lines. Branch: `dev/trusted-client-ip`.*

### Stage 2 — Audit inside the transaction for privileged actions (I1)

**Files:** `internal/storage/postgres/{admin,recovery,users,audit}.go`,
`internal/authorization/service.go`, `internal/recovery/service.go`,
`internal/account/service.go`, `internal/session/service.go`,
`internal/register/service.go`, `internal/login/service.go`,
`cmd/admin/main.go`, affected `*_test.go`, `tests/int/user/{admin,revocation}_test.go`,
`docs/systems/user-service.md`.

- A transaction-scoped recorder: store methods that already open a tx gain an
  `audit.Event` parameter (or a `TxRecorder` bound to the tx) so the audit
  `INSERT` executes on the tx. `SetUserStatus`, `ResetPassword`,
  `ConsumeVerification`, `GrantRole`, `RevokeRole` become single transactions
  including audit (role grant/revoke are currently bare `Exec`s — they gain a
  tx). The `admin` CLI's three `_ = store.Record` calls become checked errors
  that fail the command.
- Volume paths (register/login/refresh-reuse/account-update/session-revoke):
  errors are checked, logged at `Warn` with `request_id`, and counted via the
  new `rugo_user_audit_write_failed_total` (Stage 5 defines it; land the counter
  method here or in Stage 5 — either way this stage must not leave a bare
  `_ =`).

**Acceptance (exact):**
1. New integration test: wrap the store so the audit insert inside the tx
   fails; call suspend; assert the user is **not** suspended, sessions are
   **not** revoked, and no audit row exists. Repeat for role grant.
2. Positive path: suspend via API → exactly one `audit_events` row with
   actor, subject, IP, `admin.user_status_changed`, and metadata
   `{"status":"suspended"}`.
3. Grep gate in CI review (and asserted in the stage's test list):
   `grep -rn "_ = .*Record(" services/user/internal services/user/cmd`
   returns nothing on privileged paths, and nothing anywhere without an
   adjacent `Warn` log.
4. All pre-existing tests pass unchanged in behaviour.

*Size: ~500 lines (the largest stage; split CLI changes into this commit
only if it stays under ~600, otherwise CLI follows in Stage 2b). Branch:
`dev/audit-in-transaction`.*

### Stage 3 — Bound the audit table (I2)

**Files:** `internal/config/config.go` (+test), `internal/retention/retention.go`
(+test), `internal/storage/postgres/maintenance.go`,
`internal/storage/postgres/maintenance_test.go` or `tests/int/user/retention_test.go`,
`.env.example`, `docs/systems/user-service.md`, `docs/privacy/data-inventory.md`.

- `AUDIT_RETENTION` (duration, default `8760h`; `0` disables the audit sweep;
  negative fails startup). New `DeleteAuditEvents(ctx, before)` running the
  same batched-delete pattern as the other sweepers; `Result.AuditEvents`
  added and logged; the package doc's table list updated to include audit.

**Acceptance (exact):**
1. Sweeper test with pinned clock: events at `cutoff-1s` deleted, at `cutoff`
   and `cutoff+1s` kept; `Result.AuditEvents` equals the deleted count;
   `AUDIT_RETENTION=0` deletes nothing and does not error.
2. Integration test in `tests/int/user/retention_test.go`: insert one old and
   one fresh audit row, run a sweep, assert the fresh row survives and remains
   visible via `GET /v1/account/events`.
3. Config tests: default is 8760h; `-1h` fails startup with the variable named.

*Size: ~250 lines. Branch: `dev/audit-retention`.*

### Stage 4 — No credential at rest, authenticated mail (I3, I4)

**Files:** `internal/mailer/mailer.go` (+test), `internal/outbox/outbox.go`
(+test), `internal/config/config.go` (+test), `cmd/api/main.go`, `.env.example`,
`docs/systems/user-service.md` (email + config sections).

- Encryption at the `enqueueEmail` boundary (the single place outbox payloads
  are serialized): if `Message.Token != ""`, replace it with
  `enc:v1:` + base64(nonce‖ciphertext). The worker decrypts when the prefix
  is present; no prefix → legacy plaintext (delivered once, per I3). Key from
  `OUTBOX_ENCRYPTION_KEY`; production requires it; development generates an
  ephemeral key with a startup `Warn` (mirroring the JWT key pattern).
- `SMTP_USERNAME`/`SMTP_PASSWORD` on `mailer.SMTP`; both-or-neither enforced
  in config; `client.Auth(smtp.PlainAuth(...))` after STARTTLS completes;
  refuse password + `SMTP_TLS=none` outside localhost development.

**Acceptance (exact):**
1. Registration integration test: the raw token substring does not appear in
   `payload::text`; the worker's sent message contains the real link; calling
   the verification endpoint with that link activates the account (proves the
   round trip, not just the storage).
2. Wrong-key row: worker retires it, mailer spy receives nothing, log names
   the outbox id.
3. Legacy plaintext row inserted by hand: delivered exactly once with the
   correct link.
4. Fake-SMTP tests: AUTH PLAIN observed before MAIL FROM with credentials
   set; no AUTH command when unset; config rejects username-only,
   password-only, and password-over-cleartext in production.

*Size: ~450 lines. Branch: `dev/outbox-encryption-smtp-auth`.*

### Stage 5 — Counters for every log-only failure (I7, first half)

**Files:** `internal/observability/{metrics,prometheus,noop}.go` (+tests),
`internal/outbox/outbox.go`, `internal/retention/retention.go`,
`internal/revocation/registry.go`, `cmd/api/main.go`,
`docs/systems/observability.md`, `docs/systems/user-service.md` (metrics table).

- New counters (all under the existing `rugo_user` namespace, all present at
  zero on startup): `rugo_user_audit_write_failed_total`,
  `rugo_user_outbox_dead_total`, `rugo_user_email_delivery_failed_total`,
  `rugo_user_revocation_refresh_failed_total`,
  `rugo_user_retention_deleted_total{table}`. Wire each at the exact site that
  today only logs. No gauges queried per-scrape; counts only.

**Acceptance (exact):**
1. `prometheus_test.go` asserts each new series exists at zero.
2. Behaviour tests: forced audit failure increments the counter (Stage 2's
   seam); a poison outbox row increments `outbox_dead_total` exactly once;
   a failing sweeper table increments nothing but its `Warn` remains (the
   counter is for deletions, and the test says so).
3. `/metrics` still 404s on the API port; still 200 on `METRICS_ADDR`.

*Size: ~300 lines. Branch: `dev/failure-counters`.*

### Stage 6 — Backups that are proven, deploys that migrate first (I8, I9)

**Files:** `scripts/backup.sh` (new), `.github/workflows/backup.yml` (new),
`.github/workflows/railway-deploy.yml`, `docs/contributor-guides/ci-cd.md`,
`docs/systems/user-service.md` (new Backups section), runbook addition under
`docs/systems/` or the CI/CD guide's Railway-backup subsection.

- `backup.sh`: `pg_dump --format=custom` from `DATABASE_URL` → gzip →
  `sha256sum` sidecar → upload via `rclone` (or provider CLI) to the bucket
  named by env; fails non-zero on empty dump or checksum mismatch; prunes
  objects older than `BACKUP_RETENTION_DAYS` (default 14). The same script
  runs pre-deploy (upload outside Railway, not to the host disk).
- `backup.yml`: nightly schedule + `workflow_dispatch`; restores the newest
  dump into a throwaway Postgres service container, compares `users` and
  `audit_events` row counts against the dump's manifest, and runs one login
  smoke against an API booted on the restored DB. The job is red or green —
  there is no third state.
- `railway-deploy.yml`: `AUTO_MIGRATE=false` documented as the service value;
  the workflow runs one-off `migrate up` (Railway run-one-off against the
  production DATABASE_URL) and aborts before `railway up` if it exits
  non-zero.

**Acceptance (exact):**
1. Local rehearsal: dump a seeded dev DB, destroy it, restore, and show
   identical row counts + a successful API login — recorded in the PR
   description with the commands used.
2. `backup.sh` against an unreachable bucket exits non-zero (tested with a
   bogus target in CI on dispatch only; never in the PR gate).
3. Deploy-workflow dry run on a staging Railway project with a deliberately
   failing migration: workflow fails at the migrate step; the previously
   deployed API still answers `/healthz` 200 afterwards.

*Size: ~400 lines (mostly workflow + script + docs). Branch:
`dev/proven-backups`.*

### Stage 7 — An external checker that wakes a human (I7, second half)

**Files:** `.github/workflows/healthcheck.yml` (new) or equivalent external
service config recorded in-repo, `docs/systems/observability.md` (thresholds
table = the alert config), `docs/contributor-guides/ci-cd.md`.

- Checker hits `/healthz` every 1 minute and `/readyz` every 5 minutes from
  outside Railway; two consecutive failures (or one `/readyz` failure plus a
  failing smoke login) post to the alert destination secret. The thresholds
  table (from *Failure modes*) is checked in as documentation of exactly what
  pages and what does not.

**Acceptance (exact):**
1. Drill: temporarily point the checker at a stopped service; alert arrives
   at the destination within two intervals, with service name and failing
   endpoint in the message.
2. Drill: `/healthz` 200 + `/readyz` 503 (DB stopped) alerts as "database",
   distinctly from "process down".
3. The workflow itself is the thing being tested — if GitHub scheduling is
   the checker, its failures are visible in the Actions tab and the runbook
   names the fallback (manual ping) rather than pretending otherwise.

*Size: ~200 lines. Branch: `dev/external-healthcheck`.*

### Stage 8 — Kubernetes-ready, when its triggers fire (I9, I10 completion)

Not committed now. Becomes a real plan (likely `YYYY-MM-DD-kubernetes.md`,
following this file's template) when any trigger in *Rollout* fires. Its
contract, fixed now so earlier stages honour it:

- Same multi-binary image, promoted by digest; `PORT`-driven listen unchanged.
- Probes: liveness → `GET /healthz`; readiness → `GET /readyz` (503 during
  drain per I10 — implemented here if not earlier).
- Migrations: a Job running `/app/migrate up` with an advisory lock, completed
  before the Deployment rolls; `AUTO_MIGRATE` stays false in production.
- `DB_MAX_CONNS × replicas` budgeted against Postgres `max_connections`
  (config from Stage 8-prep below; a pooler is a separate decision then).
- Workers are already safe at N replicas (SKIP LOCKED outbox, polling
  revocation snapshot); Redis bus + shared rate limits switch on at replica 2
  behind existing interfaces (`REVOCATION_BUS=redis`).
- Secrets via the cluster's external-secrets mechanism; ingress serves the
  API same-site with the app so the `SameSite=Lax` cookie keeps working;
  `/metrics` stays off ingress (scraped in-cluster or via a private port).
- Observability: kube-prometheus-stack or a hosted free tier replaces the
  local Compose stack; the `rugo_user_*` metric names do not change.

Pre-work that belongs in Stage 5/6 territory, not Stage 8: `DB_MAX_CONNS`
env (I10) is a ~50-line config change and should land with Stage 1's config
commit if it fits the size budget, otherwise as its own small commit on the
same branch series. Readiness-on-drain likewise.

## Alternatives considered

- **Do nothing beyond the current state.** The happy path is genuinely good —
  but I1, I3, I5, and I8 are not risks, they are present-tense defects with
  concrete failure stories (a ban with no audit row; a database leak that
  hands out live reset links; a rate limiter that cannot tell users apart;
  an unrecoverable bad migration). "Later" does not shrink any of them.
- **Adopt a full managed observability stack now** (hosted logs + metrics +
  tracing). Rejected for now, not forever: on the free tier the constraint is
  money and RAM, and the stack's value arrives with the first real incident
  (Stage 7's checker + Stage 5's counters catch the incidents that matter
  this year). The extension points are already interfaces
  (`observability.Metrics`, `mailer.Mailer`, `revocation.Publisher`,
  `audit.Recorder`), so adopting later is a wiring change, not a rewrite.
- **Replace first-party auth with Cognito as the identity store.** Rejected
  in the user-service plan and reaffirmed in
  [`aws-services.md`](aws-services.md): Cognito proves identity; this service
  owns accounts, roles, and sessions. Nothing in this plan changes that.
- **Hash-chained audit ledger.** Rejected: no compliance requirement names
  tamper-evidence, the table already lives behind the operator's Postgres
  credentials, and I1 (the row cannot be silently absent) covers the failure
  that actually occurs in this codebase.
- **Encrypt the whole outbox payload.** Rejected in favour of encrypting only
  the `Token` field: the rest of the payload (recipient, subject, link path)
  is operationally useful in plaintext when debugging a missing email, and
  I3's proof (`raw token ∉ payload`) holds either way. If the threat model
  later includes recipient addresses, revisit then.
- **Self-host Prometheus/Loki on Railway free.** Rejected on arithmetic:
  each service is capped at 0.5 GB RAM on free, logs are retained ~3 days,
  and Promtail (the current collector) is end-of-life upstream. The local
  Compose stack remains the development tool — that is what it is for.

## Risks

| Risk | Handling |
| --- | --- |
| Audit-in-tx coupled to tx plumbing grows interfaces everywhere | Tx-scoped recorder lives in `postgres` package; service interfaces gain one parameter, not new concepts. Stage 2's acceptance is the integration test, not the diff size — if it balloons past ~600 lines it splits (2a: suspend/reset; 2b: roles/CLI). |
| `TRUST_PROXY=true` misconfigured → spoofable IPs | Startup refuses trust without named proxies; default is off; I5's table tests pin the walk order. Misconfiguration fails loud, never silent. |
| Encryption key loss = undeliverable queued mail | Rows expire in ≤24 h regardless; loss degrades to retired-with-error (I3), never to plaintext. Key custody is documented next to the JWT key (same secret store), and Stage 4's PR states the rotation procedure (new key + re-encrypt pending rows is unnecessary — they expire). |
| Legacy plaintext rows: a "deliver once" exception that never dies | It dies by token expiry: reset 30 min, verification 24 h, and both are also bounded by `RETENTION_OUTBOX_WINDOW`. The test asserts a legacy row delivers; no code path *creates* one after Stage 4. |
| Nightly backup job silently rots (bucket credentials expire) | Stage 6's restore drill runs inside the same workflow; a rotten credential turns the job red nightly — that is the design, not a flaw. |
| GitHub-scheduled checker is best-effort (delays, disabled on forks) | Accepted and stated in Stage 7: the drill proves alerting works; the runbook names the manual fallback. If/when a dedicated uptime service is adopted, only the checker implementation changes. |
| Every stage touches docs; docs drift from code between stages | Each stage's commit includes its doc updates (I12); a stage whose docs lag is not done. |
| Railway free sleep vs polling workers burns the $5 credit monthly | Acknowledged, not solved here: outbox (1 s) + revocation (5 s) + open DB connection keep the service awake. The graduation trigger is real spend beyond credit; Hobby ($5/mo) is the planned first paid step, and Stage 6/7 work identically there. Lengthening poll intervals trades email latency for sleep and is a config decision, not a code caveat. |

## Validation

Per stage: its acceptance list above, plus the standing gates from
[`../contributor-guides/ci-cd.md`](../contributor-guides/ci-cd.md) —
`go vet ./...`, `go test ./...` (service module), `go test -race ./...` in CI,
`npm run test:int:user` against PostgreSQL 18 for every stage that touches
`internal/storage/postgres` or HTTP behaviour, and the Docker image build job.
The plan as a whole is validated when I1–I12 each have a green proof:
run the stage acceptance tests in order on the merged result and record the
output in the closing PR.

Failure drills (staging, once Stages 5–7 land): kill Postgres (readyz alert),
stop the mail relay (outbox counter climbs, no request errors), suspend a user
while a second API replica polls (401 `token_revoked` within one refresh
interval), restore last night's dump and log in. Each drill's expected result
is already written in the *Failure modes* table — the drill checks the table,
not the other way round.

## Rollout and rollback

Order is fixed: 1 → 2 → 3 → 4 → 5 → 6 → 7 (Stage 8 when triggered). Each stage
merges independently; later stages do not depend on earlier ones being
*deployed*, only on their code being present — but deploying out of order is
still pointless, so we won't.

Rollback per stage is `git revert` of that stage's commit on its branch
before merge, or image rollback after merge (Railway Deployments tab /
`scripts/deploy.sh` last-good tag). Schema changes are forward-only by house
rule: this plan adds exactly one config-driven behaviour with no migration
(encryption is payload-level, retention is a delete), so no stage needs a
down-migration; if a future stage does, it follows expand/contract and its
plan amendment says so.

**Graduation triggers** (the only reasons to leave the free tier, in order):
1. Monthly usage exceeds the $5 free credit (sleep-defeating workers) →
   Hobby, always-on. Stages 6–7 unchanged.
2. A second API replica is needed for availability → Redis bus on
   (`REVOCATION_BUS=redis`), shared rate limiter becomes a scoped follow-up.
3. `audit_events` + database approaching the free 0.5 GB volume despite I2,
   or p95 latency climbing with the pool saturated at `DB_MAX_CONNS` →
   raise the volume/plan or add a pooler, in that order, measured first.
4. Kubernetes is wanted for cost/learning/control (not need) → Stage 8 plan.

## Open questions

- Which mail provider, and who owns the sending domain's SPF/DKIM records?
  (Stage 4 makes either choice a one-file change behind `mailer.Mailer`;
  the choice itself is the owner's, not this plan's.)
- How many proxy hops does Railway actually present, i.e. what goes in
  `TRUSTED_PROXIES` in production? (Stage 1 tests the mechanism; the value is
  read off the live deployment, then recorded in the runbook.)
- Object-storage target and credentials for Stage 6 backups (Railway bucket
  vs external provider), and who holds the `OUTBOX_ENCRYPTION_KEY` backup
  copy alongside the JWT key.
- Alert destination for Stage 7 (chat webhook, email, phone) — the checker
  is agnostic; the destination secret is the owner's to create.
- Audit retention window: 365 days is this plan's default, chosen to be
  generous against the 0.5 GB volume. If a legal/privacy review names a
  different window, it is one env var — but the review, not convenience,
  should name it.
