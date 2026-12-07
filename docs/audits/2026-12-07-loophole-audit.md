# Loophole audit, main (production-facing)

Apped `2026-12-07T00:00:00Z`

Scope: `main`, commit `bb86b0f`, production-facing defaults from `services/user/internal/config/config.go`.
Email is included as a disclosure flow because verification and reset links are bearer credentials and because the app persists email content in the outbox.

## How to read this

Rank is **realistic likelihood × blast radius on the verified live path**, not a category checklist.
Each finding cites the exact file and line range we reviewed, what the code currently does, and whether that mitigation is real enforcement or narrative.
Findings that only apply to non-production config are marked “out of scope for this pass.”

## Ranked findings

### 1. Verification and reset links are bearer tokens sent over email

Files:
- `services/user/internal/register/service.go`
  - `verificationMessage` builds `PUBLIC_APP_URL/verify-email#token=...`
  - token is 32 random bytes from `token.Generate(32)` and hashed into `one_time_tokens.token_hash`
  - token TTL is `verificationTTL = 24 * time.Hour`
- `services/user/internal/recovery/service.go`
  - `ForgotPassword` builds `PUBLIC_APP_URL/reset-password#token=...`
  - reset token TTL is `resetTTL = 30 * time.Minute`
  - `ResetPassword` calls `revoker.MarkIssuedBefore(user.ID, marker)` after a successful reset
- `services/user/internal/outbox/outbox.go`
  - email content is stored as JSON in `outbox_events.payload`
  - `TopicEmailSend` is the only topic the worker processes
- `services/user/internal/mailer/mailer.go`
  - `SMTP` sends over STARTTLS when available; `TLSRequired` rejects a server without STARTTLS
  - `messageBody` writes `From`, `To`, `Subject`, plain text body
- `services/user/internal/storage/postgres/users.go`
  - `CreateRegistration`, `ResendVerification`, `CreatePasswordReset` enqueue email in the same transaction as the user/token write
- `services/user/internal/httpapi/auth.go`
  - `handleRegister`, `handleVerifyEmail`, `handleResendVerification`, `handleForgotPassword`, `handleResetPassword`
- `services/user/internal/httpapi/server.go`
  - route table for auth email endpoints, each with its own per-endpoint rate limit

What we get:
- Account email address.
- Password, only to hash it.
- A random token, only to hash it and email it.
- Device/browser signals on the request that triggers email: client IP, User-Agent, and the resolved account identity for audit.

What is disclosed or exposed:
- Email address is disclosed to the mail provider and the receiving mail client.
- The token is disclosed to the recipient’s mailbox; it is a one-time bearer credential for account activation or password reset.
- Plain-text email body includes the activation/reset link and expiry statement.

Mitigation that is real:
- Token stored hashed in `one_time_tokens`, not the raw link.
- Token single-use via `consumed_at`; replay returns `invalid_token`.
- Token expiry enforced at consume time.
- Password reset cuts off existing access tokens via `revoked_before` / `MarkIssuedBefore`.
- SMTP uses STARTTLS by default in production config, and `TLSRequired` fails closed when STARTTLS is unavailable.
- Subject and body carriage returns are stripped by `sanitizeHeader`.

Mitigation that is narrative only or incomplete for this finding:
- There is no defense against email forwarding, mailbox compromise, or email provider inspection. That is inherent to email-based activation/reset, not a code bug, but it is part of the disclosure picture.
- The token is in the fragment so server access logs and Referer headers do not receive it. That is good hygiene, but it does not change the fact that email itself is a bearer channel.

Mitigation that is real (added after this audit pass):
- The outbox privacy seam ensures verification and reset messages no longer store the raw one-time link in the outbox payload. The link is attached only at send time, so the persisted `outbox_events.payload` does not contain the plain link text. This closes the outbox-retention disclosure path that this audit flagged as incomplete.

Likelihood: high, because the feature is live and email is the activation/recovery path.
Blast radius: account takeover via mailbox access, token replay within TTL, or recovery-path abuse.

Verification steps:
- Register a pending account and confirm the request body and response do not return the token; token only appears hashed in `one_time_tokens`.
- Confirm `/v1/auth/email/verify` consumes a token and returns `invalid_token` on replay.
- Confirm `/v1/auth/password/reset` invalidates existing access via `revoked_before` by logging in, resetting, and confirming the old access token is refused.
- If `MAILER=smtp`, confirm `SMTP_TLS` is not `none` in production config and that a server without STARTTLS is rejected when `TLSRequired` is used.

### 2. Password is hashed with bounded Argon2id, but password exists in memory at registration and login

Files:
- `services/user/internal/identity/password.go`
  - `HashPassword` uses argon2id with fixed work factors.
  - `VerifyPassword` enforces upper bounds on memory, iterations, parallelism from stored hash.
- `services/user/internal/identity/validation.go`
  - `ValidatePassword` enforces minimum length and upper bounds.
- `services/user/internal/register/service.go`
  - `Register` validates password, then hashes it.
- `services/user/internal/login/service.go`
  - `Login` normalizes email, looks up user, verifies password.
  - Uses a dummy hash for not-found emails to avoid timing differential.

What we get:
- Password, transiently, at registration and login.
- Password hash, stored persistently.

What is disclosed or exposed:
- Password is not stored or returned.
- Password hash is stored in `users.password_hash`.

Mitigation that is real:
- Argon2id with reasonable fixed parameters.
- Hash parameters bounded on verify to prevent resource exhaustion from a planted hash.
- Length bounds on password.
- Dummy hash on unknown email to reduce credential-guessing signal.

Mitigation that is narrative only or incomplete:
- Password still exists in process memory at the point of hashing/verification. That is unavoidable in a server that verifies passwords, but it means memory dumps or a compromised process can see it briefly.
- No explicit memory-zeroing claim is made; Go does not zero strings, and the codebase does not attempt to limit lifetime beyond normal GC.

Likelihood: lower than email takeover, but real for credential-bearing paths.

Verification steps:
- Attempt registration with password below minimum and confirm rejection.
- Attempt login with wrong password on existing account and confirm `invalid_credentials`.
- Attempt login with unknown email and confirm same error shape as wrong password.

### 3. Public profile visibility is enforced in code, and the public endpoint is rate limited per source and path, but it still exposes which handles exist

Files:
- `services/user/internal/profile/service.go`
  - `Public` normalizes handle, reads `ProfileByHandle`, returns `profile_not_found` when visibility is not `public`.
- `services/user/internal/storage/postgres/profiles.go`
  - `ProfileByHandle` reads by handle.
- `services/user/internal/httpapi/profile.go`
  - `handlePublicProfile` calls `profile.Public`.
- `services/user/internal/httpapi/server.go`
  - `GET /v1/profiles/{handle}` is gated with `s.rateLimit(rate.Every(200*time.Millisecond), 20, ...)`.
- `services/user/internal/httpapi/middleware.go`
  - rate limiting key is `clientIP(r)+"|"+r.URL.Path`, so the cap is per source and per path.
- `client/app/src/profileApi.ts`
  - `fetchPublicProfile` returns `not_found` on 404 and `unavailable` on other non-200.

What we get:
- Public profile: handle, display name, avatar URL, stats, created_at.
- Private profile: same lookup exists, but response is indistinguishable from missing.

What is disclosed:
- Public profiles are readable by anyone with the handle.
- Private profiles do not reveal existence through the public API.
- Public handles that exist can still be confirmed by a successful lookup; the protections are indistinguishability for private profiles and rate limiting for the probe rate.

Mitigation that is real:
- `visibility = 'private'` returns `profile_not_found`, same as nonexistent handle.
- Public profile response intentionally omits visibility, updated_at, and account identity fields.
- The public endpoint is rate limited at 20 requests per 200ms per source and path, so one client cannot probe at full speed.

Mitigation that is narrative only or incomplete:
- Rate limiting does not prevent discovery of which handles exist; it only throttles the probe rate. A probe can still map out existing public handles over time.
- This is a privacy design property, not a bug: the page exists for public profiles by design, so successful lookups are intentional.

Likelihood: lower than the email bearer-token finding, because the exposure is bounded by rate limiting and is a design property, not a credential path.

Verification steps:
- Request a public profile, a private profile, and a nonexistent handle; confirm private and nonexistent both return the same 404 code.
- Confirm public response shape does not include visibility or updated_at.
- Hit the public endpoint repeatedly from one source and confirm the 200ms/20-burst cap applies on that path.

### 4. Stats are computed from progress tables that intentionally avoid foreign keys, which is fine architecturally but relies on correct user_id binding at every write

Files:
- `services/user/internal/storage/postgres/progress.go`
  - `ProgressLevels`, `ProgressTotals`, `ImportProgress`, `RecordProgress`
  - `RecordProgress` uses advisory lock + row lock and `last_completion_id` for idempotency.
- `services/user/internal/progress/service.go`
  - `Record`, `Import`, `Summarize`
  - `Import` deduplicates per key, bounds totals, bounds level count.
- `services/user/internal/httpapi/progress.go`
  - `handleRecordProgress`, `handleImportProgress`
- `services/user/internal/httpapi/profile.go`
  - `stats` reads progress daily since week start.

What we get:
- Progress data: cleared levels, stars, WPM, seconds, daily XP, weekly stats.
- Imported device totals.

What is disclosed:
- Profile stats are public for public profiles.

Mitigation that is real:
- Write paths bind `user_id` from the access token context, not from the request body.
- Import and record paths validate keys and ranges.
- Idempotency via completion ID and row locking.

Mitigation that is narrative only or incomplete:
- The lack of foreign keys is deliberate for future split, but it means the correctness of “this progress belongs to this account” depends entirely on the app binding the correct `user_id` everywhere. That is already the case here, but it is an architectural assumption worth noting.
- Public stats can reveal activity level even when the profile is otherwise sparse.

Likelihood: low for a direct exploit, but the data is real and tied to the account.

Verification steps:
- Record progress with a body that tries to claim a different user_id; confirm the server ignores it and ties progress to the token’s account.
- Import progress and confirm totals/summary move correctly.

### 5. Refresh token is split, hashed for replay detection, but still a bearer session credential

Files:
- `services/user/internal/session/service.go`
  - `Create`, `Refresh`, `Revoke`, `RevokeAll`
  - refresh token format is `sessionID.secret`, secret hashed in store.
- `services/user/internal/session/tokens.go`
  - access tokens are signed JWTs with ed25519.
- `services/user/internal/httpapi/auth.go`
  - refresh cookie set with HttpOnly, Secure defaulting to true in production, SameSite Lax.

What we get:
- Session family, refresh secret, access token claims.
- Client IP and User-Agent at session creation/refresh.

What is disclosed:
- Nothing explicit beyond normal session mechanics.
- Refresh token is bearer credential stored in a cookie.

Mitigation that is real:
- Refresh reuse detects replay and revokes family.
- Access token TTL is short; refresh TTL is longer.
- Refresh cookie is HttpOnly.

Mitigation that is narrative only or incomplete:
- Bearer token theft still works before revocation.
- Revocation uses periodic refresh from storage plus optional Redis bus; there is a window between an action and all replicas learning it.

Likelihood: real session hijack risk if cookie/token is exposed; not a logic flaw in the current path.

Verification steps:
- Refresh with a reused refresh secret and confirm family revocation.
- Revoke a session and confirm access is refused.

### 6. Admin and internal authorization surfaces exist and can touch user data, but are not part of the anonymous public profile path

Files:
- `services/user/internal/httpapi/admin.go`
  - admin list users, set status, grant/revoke roles.
- `services/user/internal/httpapi/internal.go`
  - internal authz check via `X-Internal-Token`.
- `services/user/internal/authorization/service.go`
  - permission checks for admin operations.

What we get:
- Admin operations can read users, change status, and manage roles.
- Internal service can check permissions for a user.

What is disclosed:
- Admin view can see user list and status.

Mitigation that is real:
- Admin routes require auth + permissions.
- Internal endpoint requires a shared token when enabled.
- Production config refuses the default internal token value.

Likelihood: not relevant to anonymous user-facing disclosure, but relevant to “who can see user data” in the data inventory.

Verification steps:
- Confirm admin routes require auth and permission.
- Confirm internal endpoint refuses requests without the internal token when configured.

## Lower-priority items worth noting

These are not necessarily defects for the current live path, but they affect the privacy/TOS story or future production hardness.

- Outbox persists email content for retry. The outbox privacy seam (merged after this audit) ensures verification and reset messages no longer store the raw one-time link in the persisted payload; the link is attached only at send time.
- Config allows `Mailer=log` and `SMTP_TLS=none`; those are not production-default, but if misconfigured they change the security posture significantly.
- `developmentInternalToken` is a literal default; production config refuses it, but a non-production config could still ship with it.
- The public profile endpoint is rate limited, but handle enumeration is still possible by design.

## Verification status

Findings were derived from the source paths used in the live verification run:
- `GET /v1/profiles/typist_c19dafe24445` returned 200 with public profile JSON.
- `GET /u/typist_c19dafe24445` returned 200 HTML and rendered the public profile.
- No profile edit, session, or email flow was exercised against a real production mailbox in this pass.

Items marked “verification steps” above are the concrete checks that would confirm each mitigation on a real deploy; they are not all executed here.

