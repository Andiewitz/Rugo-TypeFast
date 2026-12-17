# Plan: remove raw one-time link from outbox payload

> Status: complete historical record for 2026-12-07. This work shipped. A
> later change also encrypts the one-time token in the outbox payload
> (`enc:v1:`), so the current description of the seam is in
> [`systems/user-service.md`](systems/user-service.md). Current work is in
> [`plans/2026-12-13-ideal-state-hardening.md`](plans/2026-12-13-ideal-state-hardening.md),
> [`plans/2026-12-15-cockroachdb-course-progress.md`](plans/2026-12-15-cockroachdb-course-progress.md),
> and [`plans/2026-12-17-readiness-remediation.md`](plans/2026-12-17-readiness-remediation.md).

Last updated `2026-12-07T13:00:00Z`

## Goal

- Requirement: R1, R2, R3, R3b, R4, R5.
- R1 and R2 are the privacy seam. R3 and R3b are the delivery invariant. R4 and R5 are non-regression guards.

## Decision

Chosen option: **store a fully link-free message in the outbox, reconstruct and attach the real one-time link at send time.**

Current state: the code already moved the link out of `Message.Text`, but it still persists it in `Message.Link`, and the outbox worker reattaches that persisted link. That improves `Text` but does not meet R1 or R2, because the raw link is still present in the stored `outbox_events.payload`.

Assumption I am making on your behalf because you did not answer the tradeoff question:
- The worker will reconstruct the send-time link from the stored message itself for `email.send`, using only the path context and the fact that this is a verification or reset mail. I am choosing the explicit per-message-kind version because it is the smallest version that is easy to read and test, with no new schema, no new persisted field, and no transient channel.

Rejected alternatives:
- Stripping the link from `Text` only: fails R1/R2 because the raw link remains in `Message.Link` inside the stored payload.
- Keeping `Message.Link` in the payload and moving it around: same failure; the raw link is still in the persisted row.
- Adding a separate transient channel for the link: larger than needed for this seam.
- Template/reference payload the worker resolves later: larger than needed.

Why this one:
- It keeps the user-facing email identical.
- It removes the raw one-time link from the persisted outbox payload entirely, which is the artifact most likely to be read by operators or retained after delivery.
- It keeps the change narrow: message builders, the worker send path, and the assertions.
- It avoids touching token storage, retry shape, or the outbox schema.

Cost:
- Message builders no longer write `Message.Link` at all.
- The worker must know what link to attach for `email.send` messages; right now it reads `payload.Link`, so that read path must change.
- Tests must assert both the stored row is fully link-free and the sent message still contains the real link.

Dependencies:
- `internal/register.verificationMessage`
- `internal/recovery.ForgotPassword`
- `internal/outbox.Worker.ProcessOnce`
- `internal/outbox/worker_test`
- `internal/register/service_test`
- `internal/recovery/service_test`

Failure modes handled:
- If send time fails to attach the real link, the recipient gets a link-free email. This is a visible regression, so the send path must ensure the real link is present when it sends.
- If the stored link-free body is used somewhere that expects the link, that is a new consumer and must be reviewed separately.
- If the worker reconstruction logic is wrong for one message kind, that email still sends the wrong link; the test must cover both kinds.

Current status:

Complete. The stored outbox payload for verification and reset emails no longer contains the raw one-time link. The worker reconstructs the full link at send time from `Token + LinkPath`. Both message kinds are covered by oracle tests.

Work completed on this branch:

1. Locked requirements in `docs/requirements.md` as Gherkin acceptance criteria (R1–R5).
2. Wrote tradeoff analysis and decision in `docs/plan.md`.
3. Created `docs/tasks.md` with tasks linked to plan items and requirements.
4. Removed `Message.Link` from verification and reset message builders.
5. Wired `PublicAppURL` into the outbox worker in `cmd/api/main.go`.
6. Reconstructed the send-time link in `Worker.ProcessOnce` from `Token + LinkPath`.
7. Tightened oracle tests in `worker_test.go` to assert full link-free storage plus real-link delivery.
8. Updated package tests in `register` and `recovery` to assert stored `Link` is empty and `Token + LinkPath` are present.
9. Updated integration test harness to read the token from the stored payload.
10. Ran `go test -race` on `internal/outbox`, `internal/register`, and `internal/recovery` — all pass.

Post-merge updates still needed:

- `docs/audits/2026-12-07-loophole-audit.md` should move the outbox finding from "narrative only or incomplete" to "mitigation that is real".
- `docs/privacy/data-inventory.md` already describes the shipped seam correctly.
- `docs/systems/user-service.md` was not reviewed in this pass.
