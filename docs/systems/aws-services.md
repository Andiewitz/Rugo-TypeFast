# AWS services

Every AWS service this repository depends on, where it is used, and what breaks without it.

## In use today

**None.** No AWS SDK is declared in any module, no AWS endpoint is called, and no AWS credential, region, or account id is configured anywhere in the repository.

| Concern | What it actually uses |
| --- | --- |
| Runtime | Railway, one container built from the root `Dockerfile` |
| Database | PostgreSQL 18 (Railway, or the Compose `db` service locally) |
| Email | An SMTP relay, or `MAILER=log` in development |
| Cache and ban bus | Redis, optional (`REVOCATION_BUS=redis`) |
| Metrics | Prometheus, Grafana, Loki, and Promtail in Docker Compose |
| Container images | GHCR (`ghcr.io/andiewitz/type-fast-user`) |
| CI | GitHub Actions |

Sign-in is entirely first-party: Argon2id password hashes, Ed25519 access tokens signed by the service itself, and refresh sessions stored in PostgreSQL. See [`user-service.md`](user-service.md).

### How to confirm

Run these from the repository root. All three should return nothing.

```bash
grep -rn -E 'aws-sdk|@aws-sdk|amazonaws' services/user/go.mod tests/go.mod package-lock.json
grep -rn -E 'COGNITO_|AWS_REGION|AWS_ACCESS|S3_BUCKET|SES_' --exclude-dir=node_modules .
find . \( -name '*.tf' -o -name 'cdk.json' -o -name 'template.yaml' \) -not -path '*/node_modules/*'
```

## Cognito: a seam, not an integration

`users.cognito_sub` and the queries around it exist. Nothing reads or writes them from an HTTP route, and nothing talks to AWS.

What is in the repository:

- Migration `services/user/internal/storage/migrations/0002_cognito_identity.sql` adds the nullable column and a partial unique index, so at most one account can hold a given subject while locally created accounts stay unlinked.
- `services/user/internal/storage/postgres/cognito.go` exposes `CreateUserFromCognito`, `GetUserByCognitoSub`, and `LinkCognitoSub`, with errors that distinguish `cognito_sub_taken`, `cognito_sub_already_linked`, and `cognito_identity_not_found`.
- `identity.PasswordHashExternal` marks an account whose credentials belong to an external provider, so local password login can never succeed for it.

What is absent:

- No AWS SDK in `services/user/go.mod` or `tests/go.mod`.
- No `COGNITO_*` settings in `internal/config`, so the service cannot be pointed at a user pool.
- No HTTP handler calls those three store methods. Their only callers are the integration tests in `tests/int/user/cognito_store_test.go`. Until an endpoint exists, no request can reach Cognito-backed identity.
- No `AdminDisableUser` or `AdminUserGlobalSignOut`, so suspending an account here does not end that account's Cognito sessions.

Treat the column as room reserved for migrating identities later. Pages that say "Cognito proves identity" describe that intent, not today's routing.

## Adding an AWS service

Do all six in the pull request that introduces it, so this page never lags the code:

1. Declare the SDK in the module that uses it (`services/user/go.mod`, or the relevant client workspace), never at the repository root.
2. Take credentials from the environment or the host's instance role. Name the variable in the owning system page's Configuration table; never commit a value.
3. Decide the failure behaviour before wiring it: fail startup, degrade like `MAILER=log`, or report through `/readyz`. Say which in the table below.
4. Add one row per service to the inventory.
5. Keep the call behind a small interface in the owning package, the way `mailer.Mailer` and the revocation bus do, so tests can run without AWS.
6. Update the system page that owns the feature and the affected contributor guide.

## Inventory

No rows yet. Add one per service in the pull request that adopts it.

| Service | Purpose | Used from | Configuration | If AWS is unreachable |
| --- | --- | --- | --- | --- |
| _none_ | | | | |
