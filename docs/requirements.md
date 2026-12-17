# Outbox link-removal requirement

> Status: complete historical record for 2026-12-07. These requirements are
> locked and met. The outbox now also encrypts the one-time token in the
> stored payload, so the current description is in
> [`systems/user-service.md`](systems/user-service.md). New requirements go
> with their own plan under [`plans/`](plans/).

Last updated `2026-12-07T13:00:00Z`

## Background

The outbox persists the email message that the worker retries and eventually sends.
Verification and reset messages are bearer-credential emails, so the stored outbox payload
must not carry the raw one-time link at all. The delivered email is unchanged: the recipient
still receives the real link in the URL fragment.

## Requirements

1. The stored outbox payload for verification and reset emails must not contain the raw one-time link anywhere.
2. The email the user receives must still contain the real one-time link in the URL fragment.
3. Token storage, single-use, and expiry behavior must not change.
4. Password reset must still cut off existing access tokens via `revoked_before`.
5. The change must be the smallest one that satisfies 1 and 2.

## Acceptance criteria

| Id | Requirement | Given | When | Then |
| -- | ----------- | ---- | ---- | ---- |
| R1 | Stored outbox payload has no raw one-time link for verification | A new pending account is registered | The registration transaction writes the outbox row for the verification email | The persisted `outbox_events.payload` does not contain the raw verification link in `text`, in `link`, or anywhere in the serialized JSON |
| R2 | Stored outbox payload has no raw one-time link for password reset | A password reset is requested for an active account | The reset transaction writes the outbox row for the reset email | The persisted `outbox_events.payload` does not contain the raw reset link in `text`, in `link`, or anywhere in the serialized JSON |
| R3 | Delivered verification email still contains the real link | The outbox worker processes the verification row | The worker sends the email | The message the mailer receives contains the real verification link with the token in the `#token=` fragment |
| R3b | Delivered reset email still contains the real link | The outbox worker processes the reset row | The worker sends the email | The message the mailer receives contains the real reset link with the token in the `#token=` fragment |
| R4 | Token storage and single-use behavior are unchanged | A verification or reset token is created and stored | Normal registration or reset flow runs | The token is stored only as a hash in `one_time_tokens`, is single-use, and expires as before |
| R5 | Password reset still revokes preceding access tokens | An access token exists before a password reset | The reset completes | Access tokens issued before the reset are refused, via `revoked_before` |

## Verification

- Unit tests for `internal/register`, `internal/recovery`, and `internal/outbox` pass with `-race`.
- The outbox worker test asserts the stored payload is fully link-free and the sent message still contains the real link.
- Package tests assert the stored message no longer carries `Message.Link` at all.
- Integration tests require a PostgreSQL `_test` database, which is not available in this environment.

## Non-goals

- Redesigning token storage.
- Rewriting the outbox schema or retry semantics.
- Removing the email body entirely.
- Changing behavior for non-verification/reset outbox messages.
