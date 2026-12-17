# Plan: close the readiness gaps found on 2026-12-17

- Status: in progress — Stages 1 and 4 landed (2026-12-17); Stages 2, 3, 5, 6 and the owner checklist are open
- Owner: engineering
- Created: 2026-12-17
- Target: production on Railway; every readiness finding has a fix, a proof, or an owner decision

## Problem

The readiness review on 2026-12-17 found the code close to production-ready.
`npm test` passed (Go unit tests plus 66 course tests) and `npm run typecheck`
passed. The review did not run integration tests, the full build, or browser
flows. The remaining gaps are around the code, not in the core flows:

1. **Docs contradict the system that runs.**
   - `docs/plan.md`, `docs/requirements.md`, and `docs/tasks.md` still describe
     the 2026-12-07 outbox link-removal work as the current plan. They are
     finished. The outbox now encrypts the one-time token too (`enc:v1:`), so
     the old text is misleading.
   - `docs/plans/2026-12-13-ideal-state-hardening.md` was never committed
     (untracked on `main`). Its metrics names still say `kit_user_*`; the code
     uses `rugo_user_*`.
   - `docs/plans/2026-12-13-ideal-state-hardening.md` and
     `docs/plans/2026-12-15-cockroachdb-course-progress.md` still say
     `Status: draft`, although most stages have landed.
   - `docs/plans/README.md` lists only two of the five plan files.
   - The 2026-12-15 plan's backup answer still says `pg_dump`; the shipped
     script uses CockroachDB native `BACKUP` and `SHOW BACKUP`.
2. **Learning database backups are not proven (I8).**
   - `.github/workflows/backup-learning.yml` skips with a warning and stays
     green until `LEARNING_DATABASE_URL` is set. Once the learning database
     runs in production, a missing secret must fail the job, not skip it.
   - There is no restore drill for CockroachDB. PostgreSQL has one in
     `.github/workflows/backup.yml`; CockroachDB restore is a manual step in
     `docs/contributor-guides/ci-cd.md`.
   - `.github/workflows/railway-deploy.yml` takes a PostgreSQL dump before
     every deploy, but no CockroachDB backup. A bad deploy can lose progress
     changes that have no same-day backup.
3. **`attempts` grows without bound.** The CockroachDB `attempts` table keeps
   every completion forever. The 2026-12-15 plan proposed a 90-day retention
   sweep and left the window as an open question. No code exists for it.
4. **Alerts do not cover the failure counters (I7 second half).**
   - `.github/workflows/healthcheck.yml` probes `/healthz` and `/readyz` only.
     The counters `rugo_user_audit_write_failed_total`,
     `rugo_user_outbox_dead_total`, `rugo_user_email_delivery_failed_total`,
     `rugo_user_revocation_refresh_failed_total`, and
     `rugo_user_retention_deleted_total` have no threshold anywhere.
     `docs/systems/observability.md` states this as a known gap.
   - `ALERT_WEBHOOK_URL` is not set, so a confirmed outage only logs the alert.
     The run still turns red, but no human is paged.
5. **Owner decisions are still open.** These block no code change, but they
   block calling the system fully production-ready:
   - production `TRUSTED_PROXIES` value or `RAILWAY_REQUEST_IP=true`
     (docs describe both mechanisms; the live value is not recorded);
   - mail provider and sending-domain SPF/DKIM records, plus
     `SMTP_USERNAME`/`SMTP_PASSWORD`;
   - `OUTBOX_ENCRYPTION_KEY` custody (the backup copy belongs with the JWT
     signing key);
   - CockroachDB Cloud cluster, `LEARNING_DATABASE_URL`, and
     `LEARNING_BACKUP_DEST` secrets;
   - the `attempts` retention window;
   - the audit retention window is set to the default 365 days, not reviewed.
6. **Stale branches.** 23 merged `dev/*` branches exist locally and on
   `origin`, plus `template`. They make the branch list hard to read.

## Goals

- Every doc in `docs/` describes the current system, and the plans directory
  lists all plans with a true status.
- Every invariant I1–I12 in the 2026-12-13 plan is either proven by a named
  test, a named query, or a recorded drill, or has a named owner decision.
- The learning database has a nightly backup, a same-day pre-deploy backup,
  and a passing restore drill.
- Every failure counter has a named threshold and an alert route.
- Each open decision is recorded in a runbook with an owner and a value.

## Non-goals

- Distributed tracing. It is a non-goal in the 2026-12-13 plan: one service,
  one database, one mail hop, and `request_id` in logs is the trace.
- Kubernetes (Stage 8 of the 2026-12-13 plan). It stays gated on its triggers.
- Moving identity off PostgreSQL.
- New product features or client changes.

## Proposal

Six small stages plus one owner checklist. Each stage is one `dev/<topic>`
branch, 200–600 changed lines per `AGENTS.md`, with docs updated in the same
commit. Stage 1 lands first; Stages 2–5 are independent of each other.

### Stage 1 — Documentation truth-up (I12)

**Files:** `docs/plan.md`, `docs/requirements.md`, `docs/tasks.md`,
`docs/plans/README.md`, `docs/plans/2026-12-13-ideal-state-hardening.md`,
`docs/plans/2026-12-15-cockroachdb-course-progress.md`,
`docs/contributor-guides/ci-cd.md`, `docs/systems/observability.md`.

- Add a header line to `docs/plan.md`, `docs/requirements.md`, and
  `docs/tasks.md`: complete historical record for 2026-12-07, superseded by
  the 2026-12-13 and 2026-12-15 plans. Do not delete the files; they hold the
  requirement IDs and task history.
- Commit `2026-12-13-ideal-state-hardening.md` (this plan's PR does that).
  Replace `kit_user_*` with `rugo_user_*` throughout it, and mark it
  `Status: in progress` or `done` per invariant after the check below.
- Mark `2026-12-15-cockroachdb-course-progress.md` `Status: in progress` or
  `done`; fix its backup answer to name native `BACKUP` and `backup-learning.yml`
  as shipped.
- List all current plans in `docs/plans/README.md` with one-line summaries.
- Walk I1–I12 against the code and record the proof (test name, query, or
  drill) in the 2026-12-13 plan. In particular confirm I5 (proxy IP) and I10
  (`DB_MAX_CONNS`, readiness on drain) are implemented and named in
  `docs/systems/user-service.md`; if either is still open, move it to this
  plan's stages as a follow-up.

**Acceptance:** no plan whose stages landed has `Status: draft` (the template
and this plan's history text do not count); `docs/plans/README.md` links every file in
`docs/plans/`; no doc calls the outbox payload "link-free only" without
naming token encryption; `git status` shows no untracked plan file.

*Size: ~250 lines (mostly docs). Branch: `dev/readiness-docs`.*

*Stage 1 outcome (2026-12-17):*

- Old plan docs: `docs/plan.md`, `docs/requirements.md`, and `docs/tasks.md`
  now carry a "complete historical record for 2026-12-07" header pointing at
  the current plans and the token-encryption change. The T6 note about the
  audit doc is marked finished, since the audit doc already records the seam
  as a real mitigation.
- Plans: `docs/plans/README.md` lists all five plans; the 2026-12-13 plan
  moved from `draft` to `in progress` and uses `rugo_user_*` metric names;
  the 2026-12-15 plan moved from `draft` to `in progress` and its backup
  answer now names native `BACKUP` / `SHOW BACKUP`, not `pg_dump`.
- Invariant check result: I1, I2, I3, I4, I6, I9 (workflow), and I11 are done
  with named proofs; I5 is done with an open live value (owner checklist);
  I7 is partial (counters and health probe exist, thresholds and webhook do
  not → Stage 5); I8 is partial for CockroachDB (no restore drill, skip-green
  job → Stages 2 and 3); I12 is in progress until this plan's stages land.
- **I10 is still open**: the pool size is hardcoded (`config.MaxConns = 10`
  in both stores) and `/readyz` does not flip to 503 during shutdown drain.
  **I9 has one residual**: `config.Load` does not refuse `AUTO_MIGRATE=true`
  in production. Both moved to the new Stage 4 below.
- `kit_user_*` no longer appears in any plan doc.

### Stage 2 — Learning restore drill and fail-loud backups (I8)

**Files:** `.github/workflows/backup-learning.yml`,
`scripts/backup-learning.sh` (only if the restore command needs it),
`docs/contributor-guides/ci-cd.md`,
`docs/plans/2026-12-15-cockroachdb-course-progress.md` (Risks table).

- Add a restore drill job or step to `backup-learning.yml`, after the backup
  and only when the secrets are set: take the newest backup folder from
  `LEARNING_BACKUP_DEST`, run `RESTORE DATABASE ... WITH new_db_name =
  'rugo_restore_<run_id>'` into a scratch database on the same CockroachDB
  Cloud cluster, verify the course counts with a read query (13 chapters, 65
  levels, 650 examples) and confirm the progress tables exist, then drop the
  scratch database. The job is red or green; a failure never skips.
- Add a `BACKUP_REQUIRED=true` switch (workflow input or env on the production
  schedule) so that after production cutover a missing
  `LEARNING_DATABASE_URL` or `LEARNING_BACKUP_DEST` fails the job instead of
  skipping green. Before cutover the skip stays, with the warning.
- Update the CI/CD guide: the nightly job now proves the restore; manual
  restore stays as the runbook for a real loss.

**Acceptance:** one green run of `backup-learning.yml` with `workflow_dispatch`
recorded in the PR description, with the restored row counts printed; a run
with `BACKUP_REQUIRED=true` and no secret is red (test on dispatch only, not
in the PR gate); `docs/contributor-guides/ci-cd.md` names the drill and the
required secrets.

*Size: ~200 lines (mostly workflow). Branch: `dev/learning-restore-drill`.*

### Stage 3 — Pre-deploy learning backup and retention sweep

**Files:** `.github/workflows/railway-deploy.yml`,
`scripts/backup-learning.sh`, `services/user/internal/config/config.go`
(+test), `services/user/cmd/api/main.go`,
`services/user/internal/storage/cockroach/` (new `DeleteAttempts` and a
sweeper hook or `cmd/learning-setup` subcommand), tests,
`.env.example`, `docs/systems/user-service.md`,
`docs/plans/2026-12-15-cockroachdb-course-progress.md`.

- In the deploy workflow, run the learning backup before the migrate step
  (`BACKUP_LABEL=pre-deploy bash scripts/backup-learning.sh`) using the
  CockroachDB Cloud public connection string from the repository secret. A
  missing secret or failed backup stops the deploy before `railway up`, the
  same contract as the PostgreSQL pre-deploy dump. Do this only when
  production runs the learning database (the switch from Stage 2).
- Add `LEARNING_ATTEMPTS_RETENTION` (duration, default `2160h` = 90 days;
  `0` disables; negative fails startup). A sweep deletes `attempts` rows
  older than the cutoff in batches, on the same schedule as the existing
  retention sweeper, and counts deletions in the existing retention metric or
  a learning-specific counter. Update the retention section of
  `docs/systems/user-service.md`.
- Record the accepted window and the double-count tradeoff in the 2026-12-15
  plan's Open questions section once the owner confirms.

**Acceptance:** config tests for default, `0`, and negative value; sweep test
with a pinned clock deletes strictly older rows and keeps rows at the
cutoff; a second sweep deletes nothing; deploy workflow dry run shows the
backup step before migrate; docs list the new variable.

*Size: ~350 lines. Branch: `dev/learning-retention`.*

### Stage 4 — Scaling knobs and migration guard (I10, I9 residual)

**Files:** `services/user/internal/config/config.go` (+test),
`services/user/internal/storage/postgres/store.go`,
`services/user/internal/storage/cockroach/store.go`,
`services/user/internal/httpapi/server.go` (+test), `services/user/cmd/api/main.go`,
`.env.example`, `docs/systems/user-service.md`,
`docs/contributor-guides/ci-cd.md`.

- Add `DB_MAX_CONNS` (integer, default 10, bounds 1–200; an invalid or
  out-of-range value fails startup) and use it for both pgx pools instead of
  the hardcoded `config.MaxConns = 10`. If the learning pool needs its own
  budget, add `LEARNING_DB_MAX_CONNS` with the same default and bounds; do
  not add it unless a measured need exists.
- Readiness on drain: `main` sets a drain flag when shutdown starts
  (SIGINT/SIGTERM), and `handleReady` answers 503 at once while `/healthz`
  stays 200 until the process exits. Pass the flag as a small interface or
  atomic into `httpapi.Server` so the test does not start a real process.
- Refuse `AUTO_MIGRATE=true` when `APP_ENV=production` at startup. The
  deploy workflow owns migrations; a replica must not run them at boot.
- Record the pool budget rule `replicas × DB_MAX_CONNS ≤ max_connections −
  headroom` in the CI/CD guide and list the new variable in the config table.

**Acceptance:** config tests for default `10`, `1`, `200`, and rejected `0`,
`201`, `abc`; a test starts drain and asserts `/readyz` 503 while `/healthz`
200; config test asserts production + `AUTO_MIGRATE=true` fails startup;
`grep -rn "MaxConns = 10" services/user/internal/storage` returns nothing;
`.env.example` and `docs/systems/user-service.md` list `DB_MAX_CONNS`.

*Size: ~200 lines. Branch: `dev/scaling-knobs`.*

*Stage 4 outcome (2026-12-17, landed on the plan branch `dev/readiness-remediation-plan`):*

- `DB_MAX_CONNS` (default 10, bounds 1–200; `0`, `201`, `abc` rejected) is
  in `config.Load` and drives both pgx pools through `NewWithCipher` and
  `NewWithConfig`; `DefaultMaxConns = 10` replaces the hardcoded assignment.
- `httpapi.Server.SetDraining()` makes `/readyz` answer 503 with
  `{"status":"draining"}` while `/healthz` stays 200; `cmd/api` calls it when
  SIGINT or SIGTERM starts shutdown. `TestReadyzDrains` covers the routes.
- `config.Load` refuses `AUTO_MIGRATE=true` when `APP_ENV=production`
  (`TestLoadRejectsAutoMigrateInProduction`); development and test keep the
  switch.
- Docs: `.env.example`, `docs/systems/user-service.md` (config table and
  shutdown row), `docs/contributor-guides/ci-cd.md` (pool budget rule and
  drain note), and the 2026-12-13 invariant table (I9 and I10 moved to done).
- Checks: `go test ./...` and `go vet ./...` in `services/user` pass.

### Stage 5 — Threshold alerts for the failure counters (I7)

**Files:** `services/user/internal/httpapi/` (new read-only ops route),
`services/user/internal/httpapi/server.go`, tests,
`.github/workflows/healthcheck.yml`, `.env.example`,
`docs/systems/observability.md`, `docs/systems/user-service.md`.

- The metrics listener binds `127.0.0.1` and is not reachable from the
  checker. Add one read-only route on the API port, for example
  `GET /internal/ops/signals`, guarded by the existing internal token
  (`X-Internal-Token`; production already refuses the development default).
  It returns a small JSON body: the five failure counters, the current
  outbox oldest-pending age, and the build version. No secrets, no user
  data.
- Extend `healthcheck.yml` to call that route with a repository secret
  (for example `OPS_INTERNAL_TOKEN`) and alert when a counter crosses its
  threshold. Thresholds are named in a table in
  `docs/systems/observability.md` and become the workflow inputs:
  - `rugo_user_audit_write_failed_total` > 0 in the last run window,
  - `rugo_user_outbox_dead_total` > 0,
  - `rugo_user_email_delivery_failed_total` > 0,
  - `rugo_user_revocation_refresh_failed_total` > 0,
  - `rugo_user_retention_deleted_total` failure is covered by the existing
    database probe.
  If the ops route is unset or not deployed yet, the checker logs and does
  not fail the existing health probe.
- The alert destination stays `ALERT_WEBHOOK_URL` (owner checklist).

**Acceptance:** handler test for the ops route (401 without token, 200 with
token, body has every counter at zero after startup); workflow dry run on a
stub URL shows the alert payload includes the counter name and value; the
observability doc's thresholds table matches the workflow inputs.

*Size: ~300 lines. Branch: `dev/counter-alerts`.*

### Stage 6 — Branch cleanup

**Files:** none.

- Delete merged `dev/*` branches locally and on `origin` (23 exist), and
  `template` if it is not needed. Keep open PR branches until they merge.
- No force pushes. `main` is untouched.

**Acceptance:** `git branch --merged main` shows only `main` and the active
branch; the Actions/PR history keeps the record.

### Owner checklist (no code)

Record each value in the runbook (`docs/contributor-guides/ci-cd.md` or
`docs/systems/user-service.md` as fits), in the same PR that closes the item:

1. Set `ALERT_WEBHOOK_URL` to a real destination; run the healthcheck drill
   against a stopped URL and confirm the alert arrives.
2. Create the CockroachDB Cloud cluster and set `LEARNING_DATABASE_URL` and
   `LEARNING_BACKUP_DEST` secrets; run `cmd/learning-setup up`, run
   `cmd/progress-import`, then deploy.
3. Choose the mail provider, add SPF/DKIM records for the sending domain,
   and set `SMTP_USERNAME`/`SMTP_PASSWORD` on the Railway service.
4. Decide the client IP setting: either set `TRUST_PROXY=true` with the live
   `TRUSTED_PROXIES` value, or set `RAILWAY_REQUEST_IP=true` (edge-only
   deployments). Record which one and why.
5. Store the `OUTBOX_ENCRYPTION_KEY` backup copy with the JWT signing key;
   name the holder in the runbook.
6. Confirm the `attempts` retention window (default 90 days) and the audit
   retention window (default 365 days); record both.

## Alternatives considered

- **One large "fix everything" PR.** Rejected: the gaps touch workflows,
  config, storage, and docs; `AGENTS.md` asks for one topic per branch and
  reviewable commits.
- **Delete the old 2026-12-07 plan docs.** Rejected: they carry the
  requirement IDs and task history; a dated "complete, superseded" header
  keeps the record without misleading a reader.
- **Expose the metrics listener publicly for the checker.** Rejected:
  `/metrics` must stay off the API port and private. A small token-guarded
  ops route gives the checker the counters it needs and nothing more.
- **Skip the learning restore drill and rely on `SHOW BACKUP`.** Rejected:
  I8 says a backup that was never restored is not a backup.

## Risks

| Risk | Handling |
| --- | --- |
| CockroachDB Cloud free tier rejects `RESTORE` into a scratch database or limits it | Test on dispatch first; if the tier blocks it, the drill runs against a nightly restored database and drops it, or the plan records the limit as an accepted exception with the manual runbook named. |
| Deploy now fails without the learning secrets | The pre-deploy learning backup is gated on the same production switch as Stage 2; until cutover, the deploy keeps today's PostgreSQL-only backup. |
| `attempts` sweep too short double-counts an old pending completion | Stars and WPM stay max-only, so the harm is bounded to `clears`/`seconds`; the window is an owner decision recorded before the sweep ships. |
| Ops route leaks data | Token-guarded, read-only, fixed JSON shape with no user fields; production refuses the development default token; test asserts 401 without the token. |
| Docs drift again between stages | Each stage updates the docs it makes stale in the same commit, per I12. |

## Validation

Standing gates from `docs/contributor-guides/ci-cd.md`: `go vet ./...`,
`go test ./...` in `services/user`, race detector in CI, `npm run typecheck`,
`npm run lint`, `npm run test:lesson`, `go test ./...` for affected packages,
and the workflow dry runs named in Stages 2–5.

End state: every invariant I1–I12 in the 2026-12-13 plan names its proof; the
learning restore drill has one green recorded run; the deploy log shows a
learning backup and migration before release; the observability thresholds
table matches the workflow inputs; the owner checklist items each have a
recorded value.

## Rollout and rollback

Stage 1 first (docs only). Stages 2 and 3 are workflow and config changes
that stay dark until their secrets exist. Stage 4 changes config and
readiness only. Stage 5 adds one read-only route behind a token. Stage 6 is
branch deletion. Rollback per stage is `git
revert` before merge or image/workflow rollback after merge; no schema
migration is added by this plan (attempts retention is a delete only).

## Open questions

- Does CockroachDB Cloud free allow a scratch database for the nightly
  restore drill, and what is the cost of a daily restore at current data
  size?
- Which mail provider and sending domain, and who owns the DNS records?
- Which client IP mechanism does production use today: `TRUST_PROXY` +
  `TRUSTED_PROXIES`, or `RAILWAY_REQUEST_IP`? Record the live value.
- Who holds the `OUTBOX_ENCRYPTION_KEY` backup copy?
- What alert destinations are acceptable (chat webhook, email, phone)?
- Are 90 days (attempts) and 365 days (audit) the retention windows the
  owner wants?
