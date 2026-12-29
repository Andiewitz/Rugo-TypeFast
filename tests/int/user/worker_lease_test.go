package userint

import (
	"errors"
	"testing"

	"github.com/google/uuid"
	"typefast/services/user/internal/outbox"
	"typefast/services/user/internal/retention"
)

func TestExpiredLeaseCannotAcknowledgeNewClaim(t *testing.T) {
	h := newHarness(t)
	ctx := t.Context()
	id := uuid.New()
	if _, err := h.pool.Exec(ctx, `INSERT INTO outbox_events(id,topic,payload) VALUES ($1,'email.send','{}')`, id); err != nil {
		t.Fatal(err)
	}
	first, ok, err := h.store.ClaimOutbox(ctx)
	if err != nil || !ok {
		t.Fatal(ok, err)
	}
	if _, ok, err := h.store.ClaimOutbox(ctx); ok || err != nil {
		t.Fatal("leased twice", err)
	}
	if _, err := h.pool.Exec(ctx, `UPDATE outbox_events SET available_at=now()-interval '1 second' WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	next, ok, err := h.store.ClaimOutbox(ctx)
	if !ok || err != nil || next.ClaimID == first.ClaimID {
		t.Fatal("expected new ownership", err)
	}
	if err := h.store.FinishOutbox(ctx, first, "", 0); !errors.Is(err, outbox.ErrLeaseLost) {
		t.Fatal("stale acknowledgment", err)
	}
	if err := h.store.FinishOutbox(ctx, next, "", 0); err != nil {
		t.Fatal(err)
	}
}

func TestRetentionLockReleasedAfterFailure(t *testing.T) {
	h := newHarness(t)
	ctx := t.Context()
	sentinel := errors.New("failed sweep")
	calls := 0
	run := func(retention.Store) error { calls++; return nil }
	err := h.store.WithSweepLock(ctx, func(retention.Store) error {
		if err := h.store.WithSweepLock(ctx, run); err != nil {
			return err
		}
		return sentinel
	})
	if !errors.Is(err, sentinel) || calls != 0 {
		t.Fatal(err, calls)
	}
	if err := h.store.WithSweepLock(ctx, run); err != nil || calls != 1 {
		t.Fatal(err, calls)
	}
}
