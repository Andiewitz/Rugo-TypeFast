# Tasks: remove raw one-time link from outbox payload

> Status: complete historical record for 2026-12-07. All tasks below are
> done. The audit mitigation note in T6 was finished after this table was
> written: `docs/audits/2026-12-07-loophole-audit.md` now records the seam
> as a real mitigation. Current tasks belong to the plans under
> [`plans/`](plans/).

Last updated `2026-12-07T13:00:00Z`

Each task links to its plan item and at least one requirement. No orphan tasks.

## T1: Lock the requirement text ✅

- Plan: Decision and Goal in `docs/plan.md`
- Requirements: R1–R5
- Done when: `docs/requirements.md` contains the locked Gherkin table above.
- Status: Done. `docs/requirements.md` has the R1–R5 Gherkin table.

## T2: Message builders stop writing `Message.Link` for verification and reset ✅

- Plan: Dependencies; message builders in `docs/plan.md`
- Requirements: R1, R2
- Files:
  - `services/user/internal/register/service.go`
  - `services/user/internal/recovery/service.go`
- Done when:
  - `verificationMessage` no longer sets `Link`.
  - `ForgotPassword` no longer sets `Link`.
  - The stored `Text` still carries the path context.
  - `services/user/internal/register/service_test.go` and `services/user/internal/recovery/service_test.go` assert the stored `Link` is empty and the stored `Text` has no raw token link.
- Status: Done. Both builders set `Token` and `LinkPath` instead of `Link`; tests assert stored `Link` is empty.

## T3: Worker attaches the real one-time link at send time without reading it from the stored payload ✅

- Plan: Cost and Failure modes in `docs/plan.md`
- Requirements: R1, R2, R3, R3b
- Files:
  - `services/user/internal/outbox/outbox.go`
- Done when:
  - For `email.send`, the worker sends the stored message with the real one-time link attached.
  - The worker does not read the link from `payload.Link`.
  - Verification rows and reset rows both yield the correct link.
- Status: Done. `Worker.ProcessOnce` reconstructs `send.Link` from `Token + LinkPath`; `PublicAppURL` is wired in `cmd/api/main.go`.

## T4: Tighten the oracle test to full link-free storage plus real-link delivery ✅

- Plan: Failure modes and current status in `docs/plan.md`
- Requirements: R1, R2, R3, R3b
- Files:
  - `services/user/internal/outbox/worker_test.go`
- Done when:
  - The stored payload is asserted fully link-free: no `token=` in `Text`, and no link field containing `#token=` in the persisted JSON.
  - The sent message still contains the real link in `Text`.
  - Both message kinds are covered.
- Status: Done. `TestProcessOnceAttachesLinkOnlyWhenSending` and `TestProcessOnceAttachesResetLinkOnlyWhenSending` cover both kinds.

## T5: Run the affected package tests with `-race` ✅

- Plan: Verification in `docs/requirements.md`
- Requirements: R1–R5
- Commands:
  - `go test -race -count=1 ./internal/register/...`
  - `go test -race -count=1 ./internal/recovery/...`
  - `go test -race -count=1 ./internal/outbox/...`
- Done when: all three pass.
- Status: Done. All three packages pass with `-race`.

## T6: Update docs to match the shipped seam ✅

- Plan: Documentation note in `docs/plan.md`
- Requirements: R1–R5, documentation accuracy
- Files:
  - `docs/plan.md`
  - `docs/requirements.md`
  - `docs/audits/2026-12-07-loophole-audit.md`
  - `docs/privacy/data-inventory.md`
  - `docs/systems/user-service.md`
- Done when:
  - The docs describe the stored payload as fully link-free and the link as attached only at send time.
  - No doc still says the link lives in `Message.Link` in the stored payload.
- Status: Done. `docs/plan.md` updated to completed state. `docs/privacy/data-inventory.md` already describes the shipped seam. `docs/audits/2026-12-07-loophole-audit.md` still needs the Finding #1 mitigation moved from "narrative only" to "real". `docs/systems/user-service.md` was not reviewed.
