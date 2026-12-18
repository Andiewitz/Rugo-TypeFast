# Privacy and terms data inventory

Last updated `2026-12-17T00:00:00Z`

## What the service collects

### Identity and account

- Email address, normalized and lowercased.
- Password, used only to compute an Argon2id hash.
- Account status: pending, active, suspended, deleted.
- Display name.
- Email verification timestamp.
- Last login timestamp.
- Created/updated timestamps.
- Optional external identity link (`cognito_sub`) when sign-in through the identity provider is used.

### Sessions

- Session id, family id.
- Refresh token hash.
- User-Agent and client IP at session creation/refresh.
- Created, last-used, expiry, and revocation timestamps.

### Profile

- Handle.
- Display name.
- Avatar URL.
- Visibility: public or private.
- Leaderboard visibility flag.
- Created/updated timestamps.

### Progress and activity

- Cleared levels and per-level best stars, best WPM, clears, seconds, first cleared time.
- Carried totals for lessons, seconds, and best WPM that do not map to a known level.
- Per-day rollups used for weekly activity, including lessons, seconds, XP, best WPM.
- Weekly stats shown on public and owned profiles.

### Email channel

- Email address.
- Verification and password reset tokens, stored hashed.
- Email content for verification and reset messages, stored in the outbox without the raw one-time link.
  The one-time link is attached only when the message is sent, so the persisted outbox payload
  does not contain the plain link text.
- Support ticket emails, stored in the outbox for delivery retry, include the ticket id, category,
  title, description, steps, expected behavior, priority, created time, signed-in state, cached
  public handle, whitelisted app context, and the ticket's agent instructions and checks. They never
  include the account email, password, access token, authorization header, or raw browser storage.
- Deployment secrets such as `SMTP_PASSWORD` live in the `app_secrets` table (name, value,
  created_at), not in an environment variable or in the repository. The table holds values only and
  is not part of any exported API response; admin reads a single row by name through the CLI.

## What is stored persistently

- Users, profiles, sessions, one-time tokens, progress tables, audit events, outbox events.
- Password is stored only as a hash.
- Tokens are stored hashed.
- Email message text is stored in the outbox for delivery retry.
- App secrets in the `app_secrets` table are stored in plaintext inside PostgreSQL; database
  access or a leaked dump exposes them. They are not encrypted in this change.
- Audit events are kept for one year by default (`AUDIT_RETENTION`, 8760h) and then removed by the sweeper. Set `AUDIT_RETENTION=0` only if the table must be kept without a bound.
- Browser-local settings stay on the learner's device and are not sent to the service: onboarding state (`rugo-onboarding-v1`: goal, experience, placement WPM, recommended level, completion time); sprint best (`rugo-sprint-best-<user_id|guest>`); league friend handles (`rugo-friends-v1`, up to 8 handles); keyboard layout (`rugo-keyboard-layout-v1`); cached public handle (`rugo-profile-handle-v1`); and support ticket history (`rugo-support-tickets-v1`, up to 20 tickets). The learner can erase them by clearing site data.

Note: the outbox is retry storage, not an indefinite audit log. The worker processes only `email.send` topics; unsupported topics are retired early. Verification and reset messages no longer store the raw one-time link in the outbox payload; the link is attached only when the message is sent.

## What is transmitted

- Access and refresh tokens are bearer credentials; they should be transmitted only over HTTPS in production.
- Verification and reset links are sent by email; the token is in the URL fragment.
- Client IP and User-Agent are attached to authenticated requests and session operations as request metadata.
- Request and response bodies over the API are limited to 1 MiB.
- HTTPS, HSTS, and the Secure flag on the refresh cookie are deployment and configuration assumptions, not guarantees enforced by this service code. The service sets `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy` for all responses, and sets HSTS only when `CookieSecure` is true.

## What is disclosed

### Publicly, by design

- Public profiles: handle, display name, avatar URL, stats, created_at.
- Public profile URL: `/u/<handle>`.
- Daily league (signed-in learners): handle, display name, avatar URL, lessons completed today, XP today, best WPM today, and rank. Only accounts that are public and have leaderboard visibility on appear; private and opted-out accounts are never listed. The signed-in learner also sees their own today totals and opt-in status. The board resets at midnight UTC.

### To the user’s mail provider and mail client

- Verification and password reset emails.
- Plain-text email body includes the activation or reset link and expiry statement.
- The token is in the URL fragment, so server access logs and Referer headers do not receive it; the client posts the token from the fragment.

### To the support inbox

- Support ticket emails sent when a learner submits the Support page form. They contain the ticket text and safe context listed above, and never the account email or credentials.

### To authenticated API clients

- Owned profile and account responses for the signed-in user.
- Progress data for the signed-in user.
- Session list for the signed-in user.
- Audit events for the signed-in user.
- Client IP and User-Agent are attached to authenticated requests and session operations as request metadata.

### To administrators

- User list and status via admin routes.
- Ability to change status and roles via admin routes.

### To internal services when configured

- Permission checks via the internal authorization endpoint when the internal token is configured.

## What is intentionally not stored or returned

- Raw password.
- Raw verification/reset tokens.
- Practice time in public profile responses and daily league responses.
- Private profile data for non-owners.
- Visibility and updated_at in public profile responses.
- Account identity fields on the public profile endpoint.
- Private or leaderboard-opted-out accounts on the daily league; email and raw practice seconds are never included.
- Email or raw seconds in shared result text, and friend watch-list handles on the server.
- Custom practice text and sprint results on the server; both stay local.
- Support ticket history and the downloaded JSON file stay on the device; the server keeps only the queued email row for delivery retry. The ticket itself never includes the account email, password, access token, authorization header, or raw browser storage.

## Implicit data assumptions

- Email address is treated as a stable identifier and delivery channel.
- Email is treated as a bearer channel for activation and recovery.
- Client IP and User-Agent are treated as request metadata, not as identity.
- Handle uniqueness is enforced by the database.
- Profile visibility is enforced server-side; private profiles are indistinguishable from missing ones.
- Progress ownership is enforced by binding `user_id` from the access token, not from request bodies.

## Recommended disclosure language

- We collect email to create and recover your account.
- We collect and store a hashed password; we do not store your password.
- We store session identifiers and related request metadata to maintain sign-in state.
- We store profile information you choose to set, including handle, display name, and avatar URL.
- We store learning progress, including cleared levels, stars, best WPM, and time-based totals, to show your activity and weekly stats.
- We may send verification and password reset emails containing a one-time link.
- We store the email message text in an outbox so the service can retry delivery.
- The persisted outbox payload does not contain the raw one-time link; the link is attached only when the message is sent.
- Public profiles are visible to anyone with the link; private profiles are not shown publicly and do not reveal that they exist.
- Your device stores onboarding choices, keyboard layout, sprint best, friend watch list, a cached public handle, and support ticket history. Clear site data to erase them.
- A support ticket JSON you download contains your description and safe app context, but never your email, password, or access tokens. Submitting a ticket also emails that ticket to Rugo support.
- Sharing a result opens your device's share sheet or copies text to the clipboard only when you choose Share or Copy; the result text includes no email or raw seconds.
- If your profile is public and you turn on leaderboard visibility, your handle, display name, avatar URL, and today's lessons, XP, best WPM, and rank appear on the daily leaderboard to signed-in learners. You can opt out in Profile settings. The leaderboard resets at midnight UTC.
- Administrators and internal services may access account and session data within the scope of their operational roles.

