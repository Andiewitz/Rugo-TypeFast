# AWS services

Every AWS service this repository depends on, where it is used, and what breaks without it.

## In use today

One: **Cognito user pools**, and only to verify id tokens at sign-in. No AWS SDK is declared in any module — token verification is RS256 against the pool's published JWKS with the JWT library the service already used, so the image gains no dependency.

| Concern | What it actually uses |
| --- | --- |
| Sign-in through a user pool | Cognito user pools, optional and off unless configured |
| Runtime | Railway, one container built from the root `Dockerfile` |
| Database | PostgreSQL 18 (Railway, or the Compose `db` service locally) |
| Email | An SMTP relay, or `MAILER=log` in development |
| Cache and ban bus | Redis, optional (`REVOCATION_BUS=redis`) |
| Metrics | Prometheus, Grafana, Loki, and Promtail in Docker Compose |
| Container images | GHCR (`ghcr.io/andiewitz/type-fast-user`) |
| CI | GitHub Actions |

Passwords remain first-party: Argon2id hashes, Ed25519 access tokens signed by the service itself, and refresh sessions stored in PostgreSQL. Cognito is a second way to prove who someone is, not a replacement for the account. See [`user-service.md`](user-service.md).

### How to confirm

Run these from the repository root. The first two should return nothing; the third shows every place Cognito is wired.

```bash
grep -rn -E 'aws-sdk|@aws-sdk|amazonaws' services/user/go.mod tests/go.mod package-lock.json
find . \( -name '*.tf' -o -name 'cdk.json' -o -name 'template.yaml' \) -not -path '*/node_modules/*'
grep -rln -i 'cognito' services tests --include=*.go
```

## Cognito

Cognito proves identity; this service still owns the account. The canonical record is always a `users` row.

What is in the repository:

- Migration `0002_cognito_identity.sql` adds `users.cognito_sub` with a partial unique index, so at most one live account holds a subject and local accounts stay unlinked.
- `internal/cognito` verifies id tokens: signature with RS256 pinned, issuer, audience, expiry, `token_use=id`, and a verified email. Signing keys are fetched from `https://cognito-idp.<region>.amazonaws.com/<pool>/.well-known/jwks.json`, cached for an hour, and refetched when an unknown key id appears.
- `POST /v1/auth/cognito/session` exchanges a verified id token for this service's own access token and refresh cookie, creating the account with the default `user` role on first sign-in.
- `POST /v1/auth/cognito/link` attaches a subject to an account the caller already owns, and only when the identity's verified email matches.
- `internal/storage/postgres/cognito.go` holds the queries behind all of it.

What is deliberately absent:

- **No AWS SDK.** Nothing calls the Cognito API itself, so there is no `AdminDisableUser` or `AdminUserGlobalSignOut`. Suspending an account here stops it starting a *new* session through Cognito, because the status check runs after verification, but a Cognito session that already exists keeps its own tokens.
- **No hosted UI served by us.** The client app performs the authorization-code redirect with PKCE and posts the resulting id token; the API never redirects a browser.
- **No automatic email-based linking.** An email claim alone would let whoever controls that address at the provider take over a local account, so the link route exists and is explicit.

Configuration is three variables, all required together: `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, and `COGNITO_CLIENT_ID`. With none of them set, both routes answer `404 cognito_disabled` and everything else is unchanged.

## Adding an AWS service

Do all six in the pull request that introduces it, so this page never lags the code:

1. Declare the SDK in the module that uses it (`services/user/go.mod`, or the relevant client workspace), never at the repository root.
2. Take credentials from the environment or the host's instance role. Name the variable in the owning system page's Configuration table; never commit a value.
3. Decide the failure behaviour before wiring it: fail startup, degrade like `MAILER=log`, or report through `/readyz`. Say which in the table below.
4. Add one row per service to the inventory.
5. Keep the call behind a small interface in the owning package, the way `mailer.Mailer`, `cognito.IdentityVerifier`, and the revocation bus do, so tests can run without AWS.
6. Update the system page that owns the feature and the affected contributor guide.

## Inventory

| Service | Purpose | Used from | Configuration | If AWS is unreachable |
| --- | --- | --- | --- | --- |
| Cognito user pools | Verify id tokens at sign-in; no admin API calls | `services/user/internal/cognito` | `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` | The exchange answers `401 invalid_identity_token` once the cached key set expires (one hour). Password sign-in, existing sessions, and refresh keep working, because none of them consult AWS. |
