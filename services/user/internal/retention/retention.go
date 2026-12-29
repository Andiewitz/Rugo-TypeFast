// Package retention deletes rows that can no longer be used: expired one-time
// tokens, expired sessions, delivered outbox events, and audit events past
// their retention window.
//
// Nothing ever reads those rows again, but each one was written by ordinary
// traffic — a token per registration or password reset, a session per sign-in,
// an outbox row per email, an audit row per account event — so left alone they
// grow without bound. The sweeper runs on a timer inside the API process, like
// the revocation refresher and the outbox worker, so a deployment needs no
// external scheduler.
package retention

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"typefast/services/user/internal/observability"
)

const (
	// DefaultInterval keeps the sweep off the request path while staying far
	// ahead of real growth.
	DefaultInterval = time.Hour

	// DefaultOutboxWindow keeps delivered messages around long enough to
	// investigate a missing email.
	DefaultOutboxWindow = 7 * 24 * time.Hour

	// DefaultAuditRetention keeps audit history for a year. It is far longer
	// than the other windows because the table is the record of who did what;
	// it only needs a bound, not a short one.
	DefaultAuditRetention = 365 * 24 * time.Hour
)

// Store deletes rows older than the given moment and reports how many it
// removed.
type Store interface {
	DeleteExpiredOneTimeTokens(ctx context.Context, before time.Time) (int64, error)
	DeleteExpiredSessions(ctx context.Context, before time.Time) (int64, error)
	DeleteProcessedOutboxEvents(ctx context.Context, before time.Time) (int64, error)
	DeleteAuditEvents(ctx context.Context, before time.Time) (int64, error)
}

// Result reports how many rows one sweep removed.
type Result struct {
	OneTimeTokens int64
	Sessions      int64
	OutboxEvents  int64
	AuditEvents   int64
}

// Total is the number of rows the sweep deleted.
func (r Result) Total() int64 {
	return r.OneTimeTokens + r.Sessions + r.OutboxEvents + r.AuditEvents
}

// Sweeper deletes dead rows on a timer.
//
// Tokens and sessions are removed the moment they expire: by then a token can
// no longer be redeemed and a session's refresh token can no longer be rotated.
// Delivered outbox rows are kept for OutboxWindow because operators inspect
// recent sends when an email does not arrive. Audit rows are kept for
// AuditRetention because they are the account's history; a zero window turns
// that table's sweep off entirely.
type Sweeper struct {
	// Coordinate binds a scheduled sweep to one database session.
	Coordinate     func(context.Context, func(Store) error) error
	Store          Store
	Logger         *slog.Logger
	Interval       time.Duration
	OutboxWindow   time.Duration
	AuditRetention time.Duration
	// Metrics counts deleted rows per table. Nil records nothing; a failed
	// table sweep adds nothing, because the counter counts deletions only.
	Metrics observability.Metrics

	// Now is replaceable so tests can pin the clock; nil means time.Now.
	Now func() time.Time
}

// Run sweeps once immediately, then on every interval until ctx is cancelled.
// Sweeping at startup lets a replica that was down for a while catch up at once
// instead of waiting a whole interval.
func (s *Sweeper) Run(ctx context.Context) {
	interval := s.Interval
	if interval <= 0 {
		interval = DefaultInterval
	}

	s.sweepLogged(ctx)

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.sweepLogged(ctx)
		}
	}
}

// Sweep deletes everything that is dead as of now. Every table is attempted even
// when an earlier delete fails, because one broken statement must not stop the
// rest of the cleanup; the failures are returned together.
func (s *Sweeper) Sweep(ctx context.Context) (Result, error) {
	now := s.now()

	window := s.OutboxWindow
	if window <= 0 {
		window = DefaultOutboxWindow
	}

	var result Result
	var failures []error

	deleted, err := s.Store.DeleteExpiredOneTimeTokens(ctx, now)
	if err != nil {
		failures = append(failures, fmt.Errorf("delete expired one-time tokens: %w", err))
	} else {
		result.OneTimeTokens = deleted
		s.addDeleted("one_time_tokens", deleted)
	}

	deleted, err = s.Store.DeleteExpiredSessions(ctx, now)
	if err != nil {
		failures = append(failures, fmt.Errorf("delete expired sessions: %w", err))
	} else {
		result.Sessions = deleted
		s.addDeleted("sessions", deleted)
	}

	deleted, err = s.Store.DeleteProcessedOutboxEvents(ctx, now.Add(-window))
	if err != nil {
		failures = append(failures, fmt.Errorf("delete delivered outbox events: %w", err))
	} else {
		result.OutboxEvents = deleted
		s.addDeleted("outbox_events", deleted)
	}

	// The audit sweep is separate from the rest: AUDIT_RETENTION=0 disables
	// only this table, never the whole sweep.
	if s.AuditRetention > 0 {
		deleted, err = s.Store.DeleteAuditEvents(ctx, now.Add(-s.AuditRetention))
		if err != nil {
			failures = append(failures, fmt.Errorf("delete old audit events: %w", err))
		} else {
			result.AuditEvents = deleted
			s.addDeleted("audit_events", deleted)
		}
	}

	if len(failures) > 0 {
		return result, errors.Join(failures...)
	}

	if result.Total() > 0 {
		s.logger().Info("retention sweep removed dead rows",
			"one_time_tokens", result.OneTimeTokens,
			"sessions", result.Sessions,
			"outbox_events", result.OutboxEvents,
			"audit_events", result.AuditEvents,
		)
	}
	return result, nil
}

func (s *Sweeper) sweepLogged(ctx context.Context) {
	run := func(store Store) error {
		scoped := *s
		scoped.Store = store
		_, err := scoped.Sweep(ctx)
		return err
	}
	var err error
	if s.Coordinate != nil {
		err = s.Coordinate(ctx, run)
	} else {
		err = run(s.Store)
	}
	if err != nil {
		// Partial deletions stay deleted, so this warns rather than fails the
		// process; the next tick retries the table that broke.
		s.logger().Warn("retention sweep failed", "error", err)
	}
}

func (s *Sweeper) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Sweeper) logger() *slog.Logger {
	if s.Logger != nil {
		return s.Logger
	}
	return slog.Default()
}

// addDeleted counts one table's deletions. A failed delete never reaches here,
// so the counter stays a count of rows actually removed.
func (s *Sweeper) addDeleted(table string, n int64) {
	if s.Metrics != nil {
		s.Metrics.AddRetentionDeleted(table, n)
	}
}
