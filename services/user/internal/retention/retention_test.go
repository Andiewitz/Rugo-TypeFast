package retention_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"typefast/services/user/internal/observability"
	"typefast/services/user/internal/retention"
)

type fakeStore struct {
	mu sync.Mutex

	tokenCutoff   time.Time
	sessionCutoff time.Time
	outboxCutoff  time.Time
	auditCutoff   time.Time

	tokens       int64
	sessions     int64
	outboxEvents int64
	auditEvents  int64

	tokenErr   error
	sessionErr error
	outboxErr  error
	auditErr   error

	sweeps     int
	auditCalls int
}

func (f *fakeStore) DeleteExpiredOneTimeTokens(_ context.Context, before time.Time) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sweeps++
	f.tokenCutoff = before
	return f.tokens, f.tokenErr
}

func (f *fakeStore) DeleteExpiredSessions(_ context.Context, before time.Time) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sessionCutoff = before
	return f.sessions, f.sessionErr
}

func (f *fakeStore) DeleteProcessedOutboxEvents(_ context.Context, before time.Time) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.outboxCutoff = before
	return f.outboxEvents, f.outboxErr
}

func (f *fakeStore) DeleteAuditEvents(_ context.Context, before time.Time) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.auditCalls++
	f.auditCutoff = before
	return f.auditEvents, f.auditErr
}

func (f *fakeStore) calls() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.sweeps
}

func (f *fakeStore) auditCallCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.auditCalls
}

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

// Tokens and sessions are dead when they expire, so both are cut at now; sent
// outbox rows are only cut after the inspection window, and audit rows only
// after the audit window.
func TestSweepCutoffs(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)
	store := &fakeStore{}
	sweeper := &retention.Sweeper{
		Store:          store,
		Logger:         discardLogger(),
		OutboxWindow:   24 * time.Hour,
		AuditRetention: 720 * time.Hour,
		Now:            func() time.Time { return now },
	}

	if _, err := sweeper.Sweep(context.Background()); err != nil {
		t.Fatal(err)
	}

	if !store.tokenCutoff.Equal(now) {
		t.Fatalf("token cutoff = %s, want %s", store.tokenCutoff, now)
	}
	if !store.sessionCutoff.Equal(now) {
		t.Fatalf("session cutoff = %s, want %s", store.sessionCutoff, now)
	}
	if want := now.Add(-24 * time.Hour); !store.outboxCutoff.Equal(want) {
		t.Fatalf("outbox cutoff = %s, want %s", store.outboxCutoff, want)
	}
	if want := now.Add(-720 * time.Hour); !store.auditCutoff.Equal(want) {
		t.Fatalf("audit cutoff = %s, want %s", store.auditCutoff, want)
	}
}

// A zero audit window turns only the audit sweep off. The other tables still
// sweep, and no error comes back.
func TestSweepAuditDisabledAtZero(t *testing.T) {
	t.Parallel()

	store := &fakeStore{auditEvents: 9}
	sweeper := &retention.Sweeper{
		Store:          store,
		Logger:         discardLogger(),
		AuditRetention: 0,
	}

	result, err := sweeper.Sweep(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if result.AuditEvents != 0 {
		t.Fatalf("audit events = %d, want 0 when disabled", result.AuditEvents)
	}
	if got := store.auditCallCount(); got != 0 {
		t.Fatalf("audit deletes = %d, want 0 when disabled", got)
	}
}

func TestSweepReportsCounts(t *testing.T) {
	t.Parallel()

	store := &fakeStore{tokens: 3, sessions: 2, outboxEvents: 5, auditEvents: 7}
	sweeper := &retention.Sweeper{Store: store, Logger: discardLogger(), AuditRetention: time.Hour}

	result, err := sweeper.Sweep(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if result.OneTimeTokens != 3 || result.Sessions != 2 || result.OutboxEvents != 5 || result.AuditEvents != 7 {
		t.Fatalf("result = %+v", result)
	}
	if result.Total() != 17 {
		t.Fatalf("total = %d, want 17", result.Total())
	}
}

// A default window keeps delivered mail around for a week, and audit rows for
// a year.
func TestSweepDefaultsOutboxWindow(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)
	store := &fakeStore{}
	sweeper := &retention.Sweeper{
		Store:  store,
		Logger: discardLogger(),
		Now:    func() time.Time { return now },
	}

	if _, err := sweeper.Sweep(context.Background()); err != nil {
		t.Fatal(err)
	}
	if want := now.Add(-retention.DefaultOutboxWindow); !store.outboxCutoff.Equal(want) {
		t.Fatalf("outbox cutoff = %s, want %s", store.outboxCutoff, want)
	}
}

func TestSweepDefaultsAuditRetention(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)
	store := &fakeStore{}
	// A zero field means "not set" for the outbox window but "disabled" for the
	// audit window, so the default here is the exported constant the config
	// loader uses, not a fallback inside Sweep.
	sweeper := &retention.Sweeper{
		Store:          store,
		Logger:         discardLogger(),
		AuditRetention: retention.DefaultAuditRetention,
		Now:            func() time.Time { return now },
	}

	if _, err := sweeper.Sweep(context.Background()); err != nil {
		t.Fatal(err)
	}
	if want := now.Add(-retention.DefaultAuditRetention); !store.auditCutoff.Equal(want) {
		t.Fatalf("audit cutoff = %s, want %s", store.auditCutoff, want)
	}
}

// One broken delete must not stop the others, and the failure still surfaces.
func TestSweepContinuesAfterFailure(t *testing.T) {
	t.Parallel()

	store := &fakeStore{
		tokenErr:     errors.New("lock timeout"),
		sessions:     4,
		outboxEvents: 6,
		auditErr:     errors.New("audit table locked"),
		auditEvents:  2,
	}
	sweeper := &retention.Sweeper{Store: store, Logger: discardLogger(), AuditRetention: time.Hour}

	result, err := sweeper.Sweep(context.Background())
	if err == nil {
		t.Fatal("expected the token failure to surface")
	}
	if !strings.Contains(err.Error(), "one-time tokens") {
		t.Fatalf("error = %v", err)
	}
	if result.Sessions != 4 || result.OutboxEvents != 6 {
		t.Fatalf("other tables should still be swept, result = %+v", result)
	}
	if store.sessionCutoff.IsZero() || store.outboxCutoff.IsZero() {
		t.Fatal("sessions and outbox should still have been attempted")
	}
}

func TestRunSweepsImmediatelyAndThenOnTicks(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	sweeper := &retention.Sweeper{Store: store, Logger: discardLogger(), Interval: 5 * time.Millisecond}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		sweeper.Run(ctx)
	}()

	deadline := time.Now().Add(2 * time.Second)
	for store.calls() < 2 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}

	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Run did not return after cancellation")
	}

	if got := store.calls(); got < 2 {
		t.Fatalf("sweeps = %d, want the startup sweep plus at least one tick", got)
	}
}

func TestRunDoesNotSweepAfterCancel(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	sweeper := &retention.Sweeper{Store: store, Logger: discardLogger(), Interval: time.Millisecond}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	done := make(chan struct{})
	go func() {
		defer close(done)
		sweeper.Run(ctx)
	}()

	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Run did not return for an already-cancelled context")
	}
}

// The retention counter counts deletions only. A failed table sweep adds
// nothing for that table; its Warn stays the signal (the failure surfaces as
// the sweep error, and partial deletions from other tables still count).
func TestSweepFailedTableCountsNoDeletions(t *testing.T) {
	t.Parallel()
	metrics := observability.NewPrometheus()
	store := &fakeStore{
		tokenErr:     errors.New("lock timeout"),
		sessions:     4,
		outboxEvents: 6,
		auditErr:     errors.New("audit table locked"),
		auditEvents:  2,
	}
	sweeper := &retention.Sweeper{Store: store, Logger: discardLogger(), AuditRetention: time.Hour, Metrics: metrics}
	if _, err := sweeper.Sweep(context.Background()); err == nil {
		t.Fatal("expected the failures to surface")
	}
	body := scrape(t, metrics)
	for _, want := range []string{
		"rugo_user_retention_deleted_total{table=\"one_time_tokens\"} 0",
		"rugo_user_retention_deleted_total{table=\"sessions\"} 4",
		"rugo_user_retention_deleted_total{table=\"outbox_events\"} 6",
		"rugo_user_retention_deleted_total{table=\"audit_events\"} 0",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("metrics missing %q:\n%s", want, body)
		}
	}
}

func scrape(t *testing.T, metrics observability.Metrics) string {
	t.Helper()
	server := httptest.NewServer(metrics.Handler())
	defer server.Close()
	response, err := http.Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	return string(body)
}
