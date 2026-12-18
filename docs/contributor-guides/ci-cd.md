# CI/CD

How code gets checked, released, and deployed.

Four workflows handle checks, deploys, releases, and the optional self-hosted path: `ci.yml` for pull requests and pushes to main, `railway-deploy.yml` to release the API with `railway up` once `ci.yml` passes on main, `release.yml` for tags, and `deploy.yml` for a server. Production runs on Railway; see [Deploying](#deploying). The API deploy needs one repository secret, `RAILWAY_TOKEN`; see [Set up the deploy token](#set-up-the-deploy-token).

## On every pull request

Five jobs run in parallel. Roughly four minutes cold, under two with warm caches.

| Job | Runs | Catches |
| --- | --- | --- |
| Client | typecheck, lint, course tests, build | Type errors, lint, course-rule regressions, broken builds |
| Go | gofmt, vet, tests with `-race`, build | Formatting drift, vet findings, data races, compile breaks |
| Integration | HTTP and database tests against PostgreSQL 18 | Behavior that only appears with a real database |
| Security | `npm audit`, `govulncheck`, secret scan | Known vulnerable dependencies, committed secrets |
| Image | Docker build, no push | A Dockerfile that no longer builds |

Run the same things locally before pushing:

```bash
npm run typecheck
npm run lint
npm run test
npm run test:ci
npm run db:up && npm run test:int:user
```

### Make the checks mandatory

GitHub does not force them by default. In **Settings → Branches → Add rule** for `main`:

1. Require a pull request before merging.
2. Require status checks, and pick `Client`, `Go`, `Integration`, `Security`, `Image`.
3. Require branches to be up to date before merging.
4. Leave "Do not allow bypassing" unchecked on a one-person repository, or you will block yourself.

## Releasing

The version in `package.json` and the tag must match; the workflow refuses otherwise.

```bash
npm version minor --no-git-tag-version
git commit -am "Update version to 1.1.0"
git tag v1.1.0
git push origin main v1.1.0
```

That publishes `ghcr.io/andiewitz/type-fast-user:v1.1.0` and a `sha-<commit>` tag of the same image.

Publishing an image is not deploying it. The deploy job it calls is for the self-hosted server and still waits for `DEPLOY_ENABLED`; it does not deploy Railway.

## Deploying

Production currently runs on Railway. `rugo-web` has no GitHub source, so it is always released manually with the Railway CLI. `Rugo-TypeFast` is released by `railway-deploy.yml`, which runs `railway up` once `ci.yml` passes on `main`. The service also has a Railway GitHub trigger for `main` with **Wait for CI**, but Railway receives no push events for this repository, so that trigger never fires; see [Deploy path status](#deploy-path-status).

The Compose path at the end of this section is a self-hosted alternative. It is not the current production deployment.

### Railway production

| Service | Role | Public URL | Source |
| --- | --- | --- | --- |
| `rugo-web` | nginx-served Vite frontend | https://rugo-web-production.up.railway.app | Local uploads; no GitHub repo |
| `Rugo-TypeFast` | Go API | https://rugo-typefast-production.up.railway.app | `Andiewitz/Rugo-TypeFast`, released by `railway-deploy.yml` after CI on `main` |
| `Postgres` | PostgreSQL database | Private only | Railway Postgres |

All three are in project `overflowing-eagerness` (`54dd584a-bbb6-42b6-bae1-82e650915680`), environment `production`. The frontend and API are separate services; redeploying one does not rebuild the other.

#### API service

`Rugo-TypeFast` builds the Go API from the repository root [`Dockerfile`](../../Dockerfile). The current deployment manifest uses `DOCKERFILE` at `/Dockerfile`. The image contains `api`, `migrate`, `admin`, and `keygen`, follows Railway's `PORT`, and exposes `/healthz` for liveness and `/readyz` for readiness. The root Dockerfile copies only `services/user`, not the frontend.

The service has a GitHub deployment trigger for `main` with **Wait for CI** on, but that trigger cannot fire while the Railway GitHub App is not installed; see [Deploy path status](#deploy-path-status). Releases come from a GitHub Actions workflow instead.

**Deploy from GitHub Actions (current path).** [`railway-deploy.yml`](../../.github/workflows/railway-deploy.yml) runs `railway up` after `ci.yml` passes on `main`. It is triggered by `workflow_run` on the CI workflow, not by `push`, so it starts only once all five CI jobs are green, and it checks out `workflow_run.head_sha`, the exact commit CI tested. Deploys are serialized (group `railway-production`, no cancellation), so a push during a deploy waits instead of cancelling a half-uploaded build. The Railway CLI is pinned (`@railway/cli@5.78.0`) so a CLI release cannot change what a deploy does, and the job ends by polling `/healthz` for up to three minutes.

If you later install the Railway GitHub App and want Railway's own trigger back, remove or disable this workflow first; otherwise the same push deploys twice.

#### API service configuration

Production runs with `AUTO_MIGRATE=false`. The deploy workflow applies migrations itself, as a one-off step, before it releases the new version (I9). Setting `AUTO_MIGRATE=true` on the service would make every replica migrate at startup, which races at more than one replica and hides a failing migration behind a boot that looks like an app crash. Keep it false, and let the workflow own the step. The self-hosted Compose path in [Self-hosted server (alternative)](#self-hosted-server-alternative) already runs `migrate` as its own container before the API starts, so it follows the same contract.

#### Backups and restore

Two jobs make dumps. Both call [`scripts/backup.sh`](../../scripts/backup.sh), so the format, the check file and the prune rules are the same everywhere.

| Job | When | What it does |
| --- | --- | --- |
| Nightly | `backup.yml`, cron `17 3 * * *` UTC, plus manual dispatch | Dumps the source database, uploads dump and check file, prunes dumps older than `BACKUP_RETENTION_DAYS` (default 14), restores the newest dump into a throwaway database, compares row counts, boots the API on the restored data and signs in. The run is green or red; there is no third state. |
| Pre-deploy | `railway-deploy.yml`, before migrations | Dumps with `BACKUP_LABEL=pre-deploy`, so a bad migration has a same-day dump taken minutes before it ran. Stops the deploy if the dump or the upload fails. |

The script needs `DATABASE_URL`, a destination, and the tools `pg_dump`, `rclone` and `sha256sum`:

```bash
DATABASE_URL=postgres://... BACKUP_DEST=r2:my-backups/rugo bash scripts/backup.sh
```

Production runs PostgreSQL 18. The backup tools must match the server: `pg_dump` 17 refuses to dump an 18 server. Both workflows therefore run `pg_dump`, `pg_restore`, and `psql` from the `postgres:18-alpine` image through Docker wrappers. The pre-deploy dump in `railway-deploy.yml` also reads the public Postgres address from the Postgres service variables plus its live TCP proxy; the API service `DATABASE_URL` points at `postgres.railway.internal`, which a GitHub runner cannot reach. The migrations step reads the same address, builds `./services/user/cmd/migrate` on the runner, and runs `migrate up` from there. `railway run` executes its command on the runner with the service variables, so `/app/migrate` does not exist there; the binary from the Docker image is not runnable in that path.

`BACKUP_DEST` is an `rclone` destination such as `r2:my-backups/rugo`. The script exits non-zero when the dump is empty, the check file fails, the upload fails, or the prune fails, and it re-reads the uploaded check file from storage to confirm it matches the local one. `BACKUP_DIR` picks the local work folder (default `./backups`).

Set these repository secrets before the first nightly run or the first deploy that uses them:

| Secret | Value |
| --- | --- | --- |
| `BACKUP_DEST` | rclone destination, for example `r2:my-backups/rugo` |
| `RCLONE_CONFIG_RUGO_BACKUPS_TYPE` | `s3` for S3-compatible storage |
| `RCLONE_CONFIG_RUGO_BACKUPS_PROVIDER` | provider name, for example `R2` |
| `RCLONE_CONFIG_RUGO_BACKUPS_ACCESS_KEY_ID` | storage access key |
| `RCLONE_CONFIG_RUGO_BACKUPS_SECRET_ACCESS_KEY` | storage secret key |
| `RCLONE_CONFIG_RUGO_BACKUPS_REGION` | bucket region |
| `RCLONE_CONFIG_RUGO_BACKUPS_ENDPOINT` | provider endpoint |

Without `BACKUP_DEST` the nightly job fails at the upload step and the deploy stops before migrations. That is on purpose: no version ships without a same-day dump. There is no skip switch.

Keep the `OUTBOX_ENCRYPTION_KEY` backup copy with the JWT signing key in the same secret store. A restore without that key can sign users in, but queued verification and reset mail encrypted under the old key is retired unsent (Stage 4), so the two keys belong together.

**Restore by hand.** Download a dump and its check file, verify, restore, and boot:

```bash
rclone copyto "$BACKUP_DEST/rugo-nightly-<stamp>.dump" ./rugo-nightly-<stamp>.dump
rclone copyto "$BACKUP_DEST/rugo-nightly-<stamp>.dump.sha256" ./rugo-nightly-<stamp>.dump.sha256
sha256sum -c "rugo-nightly-<stamp>.dump.sha256"
pg_restore --dbname="$DATABASE_URL" --no-owner --no-privileges --clean --if-exists ./rugo-nightly-<stamp>.dump
```

Rollback of the API image never undoes a schema change (see [Roll back a Railway deploy](#roll-back-a-railway-deploy)). If a migration is the cause, restore the matching dump, then redeploy the previous image.

**CockroachDB learning backups.** [`scripts/backup-learning.sh`](../../scripts/backup-learning.sh) backs up the CockroachDB learning database (course tables plus progress tables) to the same bucket with the native `BACKUP` statement, verifies the stored backup with `SHOW BACKUP` (the course and progress tables must be listed), then prunes backups older than `BACKUP_RETENTION_DAYS` (default 14). The backup is a timestamped folder of SST files plus a manifest, not a `.sql.gz` dump: `pg_dump` catalog queries are rejected by CockroachDB Cloud v26.2 (pg_dump compatibility landed in v26.3) and the `cockroach dump` command no longer exists, so the native statement is the supported path. The nightly job is [`backup-learning.yml`](../../.github/workflows/backup-learning.yml) (cron `17 3 * * *` UTC, plus manual dispatch). It needs two repository secrets: `LEARNING_DATABASE_URL` (the CockroachDB Cloud connection string) and `LEARNING_BACKUP_DEST` (the rclone folder, for example `rugo_backups:rugo-backups-pvhlpkltaps3/rugo-learning`); the bucket key secrets from the PostgreSQL backup table above complete the storage URI. Until `LEARNING_DATABASE_URL` exists, the job skips with a warning and stays green: there is no learning database to protect yet. Once it is set, a failed backup turns the job red. **Not production-safe until the first green run after the secret is set.** Restore by hand: run `RESTORE DATABASE <db> FROM LATEST IN '<s3 uri of the backup folder>' WITH new_db_name = '<scratch database>'` against the cluster (the `s3://` URI needs the bucket keys, endpoint, and region as query parameters — the script builds exactly that URI from `BACKUP_DEST` and the bucket secrets), then check counts with `LEARNING_DATABASE_URL=... go run ./services/user/cmd/learning-setup status` (want 13 chapters, 65 levels, 650 examples). See `docs/systems/user-service.md` and the Risks table in `docs/plans/2026-12-15-cockroachdb-course-progress.md`.

**What was proven.** A real production dump was taken through the public TCP proxy with `pg_dump` 18.7, verified with SHA-256, and restored into a fresh database. The counts matched exactly (`users=5`, `audit_events=12`). The API started on the restored data and `/healthz` and `/readyz` returned 200. The nightly job runs the same dump → check → upload → prune → restore → sign-in drill and goes red if any step fails.

#### Set up the deploy token

The workflow needs one secret and nothing else.

1. In Railway, open project `overflowing-eagerness` → **Settings** → **Tokens** and create a project token for the `production` environment. A project token is scoped to that project and environment and can only deploy: `railway up`, `railway redeploy`, and log reads. It cannot read service variables or change project settings.
2. Add the token to the repository as the secret `RAILWAY_TOKEN`:

   ```bash
   gh secret set RAILWAY_TOKEN --repo Andiewitz/Rugo-TypeFast
   ```

   Or use **Settings → Secrets and variables → Actions → New repository secret** in GitHub.
3. Set the secret before merging to `main`. Without it the deploy job stops at its first step with a message saying so; add the secret and re-run the workflow from the **Actions** tab.

No project ID, environment ID, or `railway link` is needed in the workflow: the token is already scoped, and the command names the service with `--service Rugo-TypeFast`.

**Deploy by hand (fallback).** Use this when the workflow is unavailable. Run both commands from the repository root; the build context must be the root because the Dockerfile copies `services/user` from there.

```bash
commit=$(git rev-parse --short HEAD)
railway link --project 54dd584a-bbb6-42b6-bae1-82e650915680 \
  --environment production --service Rugo-TypeFast
railway up --service Rugo-TypeFast --environment production --ci \
  --message "Deploy API $commit"
```

Keep the builder on `DOCKERFILE`. Railpack cannot build this workspace: `go.work` lists the `tests` module, which `.dockerignore` keeps out of the build context, so `go mod download` fails before anything compiles.

Apply migrations before the first boot, either as a one-off `/app/migrate up` or by setting `AUTO_MIGRATE=true` on the service. Production keeps `AUTO_MIGRATE=false` and the deploy workflow runs the one-off step itself; see [Backups and restore](#backups-and-restore).

Variables go on the service, under **Variables**, not in the repository. The database comes from the Postgres service on the same project: add a variable with **Add Reference** → the Postgres service → `DATABASE_URL`, so Railway fills in its private host, port, and password instead of a public URL. Then set `APP_ENV=production`, `AUTO_MIGRATE=false` (the deploy workflow migrates; see [API service configuration](#api-service-configuration)), `JWT_PRIVATE_KEY` from `go run ./services/user/cmd/keygen`, `APP_ORIGIN` and `PUBLIC_APP_URL` to the client's public origin, `COOKIE_SECURE=true`, `MAILER=smtp` with `SMTP_ADDR`, `MAIL_FROM`, and `SMTP_TLS`, `SUPPORT_EMAIL=galletoandre94@gmail.com`, plus a unique `INTERNAL_SERVICE_TOKEN`. `SMTP_PASSWORD` is not set here as an environment variable: it lives in the
`app_secrets` table, so run `/app/admin set-secret SMTP_PASSWORD '<16-character
Google App Password, no spaces>'` once against the production database after
the first deploy (the password comes from `https://myaccount.google.com/apppasswords`,
and it is not the normal account password). With `MAILER=smtp`, a username, and
no row, the API stops at startup with a message that names `admin set-secret`. Leave `PORT` alone — Railway injects it, and the container and its healthcheck both follow it. Add `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, and `COGNITO_CLIENT_ID` together only if sign-in through a user pool is wanted; two of the three stop startup on purpose.

#### Frontend service

`rugo-web` is a static Vite bundle served by nginx. It has no GitHub source and auto-deploy is unavailable (`NO_REPO` in Railway), so merging to `main` does not update production. Every release is a fresh upload of `client/app/dist`.

The production build uses the API URL compiled into `client/app/src/auth/config.ts` unless `VITE_API_URL` is set at build time. That default is `https://rugo-typefast-production.up.railway.app`; leave it unset for the normal production build.

#### Redeploy the frontend

Run the build from the repository root, then upload a minimal context containing the built `dist` plus the Dockerfile and nginx template. Do not upload the repository root: its [`Dockerfile`](../../Dockerfile) builds the Go API, not the frontend.

```bash
npm run build --workspace @rugo/app
commit=$(git rev-parse --short HEAD)

ctx=$(mktemp -d)
mkdir "$ctx/dist"
cp -r client/app/dist/. "$ctx/dist/"

cat > "$ctx/nginx.conf.template" <<'EOF'
server {
  listen ${PORT};
  server_name _;
  root /usr/share/nginx/html;
  index index.html;

  location /assets/ {
    try_files $uri =404;
    expires 1y;
    add_header Cache-Control "public, immutable";
  }

  location / {
    try_files $uri $uri/ /index.html;
  }
}
EOF

cat > "$ctx/Dockerfile" <<'EOF'
FROM nginx:alpine
RUN rm -f /etc/nginx/conf.d/default.conf
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY dist /usr/share/nginx/html
EOF

cd "$ctx"
railway link --project 54dd584a-bbb6-42b6-bae1-82e650915680 \
  --environment production --service rugo-web
railway up --service rugo-web --environment production --ci \
  --message "Deploy web $commit"
cd - >/dev/null
```

The temporary context can be removed after the upload. The nginx template listens on Railway's `PORT` and falls back to `index.html`, so client-side routes such as `/u/<handle>` resolve on a hard refresh. Only `COPY dist` is published; copying the whole context would expose the Dockerfile and nginx template as files.

`railway up` prints a deployment URL and build logs, then exits after `Deploy complete` in CI mode. Wait for the service's deployment status to become `SUCCESS` before checking the site.

#### Verify a Railway deploy

```bash
curl -sS https://rugo-web-production.up.railway.app/ | grep -o 'assets/index-[^"]*'
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' \
  https://rugo-web-production.up.railway.app/u/<handle>
curl -sS -o /dev/null -w '%{http_code}\n' \
  https://rugo-typefast-production.up.railway.app/healthz
```

The first command should show a new asset hash. The public-profile route returns `200 text/html`; a private or missing handle still returns the page with its unavailable state. The API health check should return `200`.

#### Roll back a Railway deploy

Open the service's **Deployments** tab and redeploy the last known-good deployment. That reuses its image; it does not rebuild from Git. For the frontend, re-upload the previous `dist` if the old deployment is no longer available.

Migrations are forward-only. Rolling the API image back does not undo a schema change.

### Self-hosted server (alternative)

The self-hosted path runs `db`, a one-shot `migrate`, and `user` from [`compose.prod.yaml`](../../compose.prod.yaml), with `redis` alongside the API when enabled. Images come from GHCR; the server never builds anything. This path is not used by the current production deployment.

#### One-time server setup

1. Create a small Linux VM with Docker and the Compose plugin (2 vCPU / 4 GB is plenty).
2. Create a deploy user and directory:

```bash
sudo adduser --disabled-password --gecos "" deploy
sudo usermod -aG docker deploy
sudo mkdir -p /srv/type-fast && sudo chown deploy:deploy /srv/type-fast
```

3. Copy `compose.prod.yaml`, `scripts/deploy.sh`, and your `.env.production` into `/srv/type-fast`.
4. Fill `.env.production` with production values. At minimum:

```bash
POSTGRES_USER=rugo
POSTGRES_PASSWORD=<generated>
POSTGRES_DB=rugo
DATABASE_URL=postgres://rugo:<generated>@db:5432/rugo?sslmode=disable
JWT_PRIVATE_KEY=<from cmd/keygen>
COOKIE_SECURE=true
APP_ORIGIN=https://app.example.com
PUBLIC_APP_URL=https://app.example.com
MAILER=smtp
SMTP_ADDR=smtp.example.com:587
SMTP_TLS=starttls
# SMTP_PASSWORD stays out of this file. Put it in the app_secrets table:
#   /app/admin set-secret SMTP_PASSWORD '<app password>'
# In the same command set SUPPORT_EMAIL=galletoandre94@gmail.com and leave
# MAIL_FROM=galletoandre94@gmail.com if the provider sends from that address.
SUPPORT_EMAIL=galletoandre94@gmail.com
INTERNAL_SERVICE_TOKEN=<generated>
```

5. Let the server pull the image: make the GHCR package public, or run `docker login ghcr.io` once with a token that has `read:packages`.
6. Put TLS in front. The API listens on `127.0.0.1:3001` only, so a reverse proxy terminates HTTPS. With Caddy that is one block:

```
app.example.com {
    reverse_proxy 127.0.0.1:3001
}
```

#### Connect GitHub to the server

There is no key yet, so create one:

```bash
ssh-keygen -t ed25519 -C "rugo-deploy" -f ~/.ssh/rugo-deploy -N ""
ssh-copy-id -i ~/.ssh/rugo-deploy.pub deploy@<host>
```

Then in **Settings → Secrets and variables → Actions**:

| Type | Name | Value |
| --- | --- | --- |
| Secret | `SSH_KEY` | the private key file you just made |
| Secret | `SSH_HOST` | server hostname or IP |
| Secret | `SSH_USER` | `deploy` |
| Variable | `DEPLOY_PATH` | `/srv/type-fast` |
| Variable | `DEPLOY_ENABLED` | `true` when the server is ready |

Create an environment named `production` under **Settings → Environments** and add yourself as a required reviewer. That turns a tag into a deploy you approve, not one that happens.

#### What a deploy does

Run **Deploy** from the Actions tab with an `image_tag`, or push a tag and approve it. On the server, the script:

1. dumps the database to `backups/` (skip with `SKIP_BACKUP=1`),
2. pulls the image,
3. runs `migrate up` in its own container, so a bad migration stops before the API is replaced,
4. starts the API,
5. polls `http://127.0.0.1:3001/readyz` for 60 seconds,
6. records the tag in `.last-good-tag` — or rolls back to the previous tag and exits non-zero.

#### Turning on the revocation bus

One API instance is enough until you run a second one. A single instance polls the database for bans, which costs nothing extra. With two or more, Redis carries each ban to the other instances immediately instead of leaving them to their next poll.

`compose.prod.yaml` already includes the `redis` container: internal only, no published port, persistence off. It carries news, never truth, so losing its contents only means an instance falls back to polling.

To switch the bus on, add these to `.env.production` and deploy again:

```bash
REVOCATION_BUS=redis
REDIS_URL=redis://redis:6379/0
REVOCATION_CHANNEL=rugo:revocations
```

`scripts/deploy.sh` starts `redis` with the API, so there is no separate step. If the bus is set to `redis` without `REDIS_URL`, the API refuses to start and says so.

Confirmation is in the logs: startup prints `revocation bus enabled` with the channel, a publish that cannot reach Redis prints `revocation broadcast failed` and still commits the ban, and a dropped subscription prints `revocation bus interrupted`. All three keep polling in place, so a broken bus slows propagation and nothing else.

The `admin` CLI uses the same variables. When you run `set-status` on the host with `REVOCATION_BUS=redis` and `REDIS_URL` set, other instances hear it immediately; without them the change reaches them on the next poll. `docker compose exec` passes the container's environment, so `docker compose -p type-fast -f compose.prod.yaml exec user /app/admin set-status …` broadcasts, while a bare shell on the host does not.

#### Rolling back

Dispatch **Deploy** with the tag you want. The image is still in GHCR and the script rewrites `.last-good-tag` after a healthy start.

Migrations are forward-only. Rolling the API back does not undo a schema change; if a migration is the cause, restore the matching `backups/*.sql`.

#### Backups

`backups/rugo-<timestamp>.sql` is written before each deploy. Copy it off the machine on a schedule — a backup on the same disk dies with the disk:

```bash
rsync -av deploy@<host>:/srv/type-fast/backups/ ./type-fast-backups/
```

## Not automated

- Production deploys for the frontend (`rugo-web`) are manual: it has no GitHub source in Railway and every release is a fresh upload of `client/app/dist`.
- Browser end-to-end tests: no runner is configured.
- Load tests: `tests/k6` is opt-in and needs a running API.
- Backups: `scripts/backup.sh` dumps the database in PostgreSQL custom format, writes a SHA-256 check file, uploads both outside the host with `rclone`, and deletes dumps older than `BACKUP_RETENTION_DAYS` (default 14). The nightly `backup.yml` workflow runs the same script and then restores the newest dump into a throwaway database, compares `users` and `audit_events` row counts, and signs in against an API booted on the restored data. A dump that has never been restored is not a backup, so the restore is part of the job, not a separate chore. See [Backups and restore](#backups-and-restore).
- Alerting: Prometheus and Grafana run locally, not on the Railway services.

The API deploy is a workflow again (`railway-deploy.yml`), because Railway's own trigger cannot receive push events without the GitHub App. It deploys only after `ci.yml` passes on `main` and needs the single `RAILWAY_TOKEN` secret.

### Deploy path status

Verified on 2026-12-07 against project `overflowing-eagerness` (`54dd584a-bbb6-42b6-bae1-82e650915680`), environment `production`.

On 2026-12-08 the push path was replaced with `railway-deploy.yml`, a `workflow_run` job that runs `railway up` after `ci.yml` succeeds on `main` (see [Set up the deploy token](#set-up-the-deploy-token)). It requires `RAILWAY_TOKEN` in the repository secrets and had not run when this was written, so its first run after that secret exists is the verification.

- `ci.yml` runs on push to `main` and passed on both the `09fdca2` and `59efe76` pushes (all five jobs green), so the CI gate itself works.
- No Railway deployment was created for either push. The trigger exists and is correct (provider `GitHub`, repository `Andiewitz/Rugo-TypeFast`, branch `main`, `checkSuites: true`, `validCheckSuites: 1`), but Railway received no push event to act on.
- The repository is public, and Railway's API answers `gitHubRepoAccessAvailable` with `Not Authorized`. That is what an installation which cannot see the repository reports, and a trigger can be created for a public repository without that installation — which is why the settings can look right while no deploy starts.
- The API was released manually with `railway up --service Rugo-TypeFast --environment production --ci --message "Deploy API 59efe76"`. Deployment `bcd306d9-8a06-403f-b0df-f891801aeb1b` reached `SUCCESS`, `/healthz` returned `200` on all 224 probes taken every two seconds across the cutover, and the previous deployment was removed only after the new one was healthy.

Installing the Railway GitHub App on `Andiewitz/Rugo-TypeFast` (or connecting the repository under the service's **Settings → Source**) would make Railway's own trigger work. Do that only after removing or disabling `railway-deploy.yml`, or the same push will deploy twice. Until then, `railway-deploy.yml` is the deploy path: a merge to `main` is not a deploy until the workflow's `Deploy API` job succeeds.
