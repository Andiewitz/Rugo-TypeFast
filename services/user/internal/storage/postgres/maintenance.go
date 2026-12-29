package postgres

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"typefast/services/user/internal/retention"
)

type cleanupStore struct {
	db interface {
		Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
	}
}

// WithSweepLock keeps the session lock and the bounded deletes on the
// same connection. This also works with a one-connection pool.
func (s *Store) WithSweepLock(ctx context.Context, run func(retention.Store) error) error {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	const key int64 = 0x5255474f53574545
	var acquired bool
	if err := conn.QueryRow(ctx, "SELECT pg_try_advisory_lock($1)", key).Scan(&acquired); err != nil {
		// An interrupted reply can leave acquisition ambiguous.
		conn.Hijack().Close(context.Background())
		return err
	}
	if !acquired {
		return nil
	}
	defer func() {
		release, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		var released bool
		if err := conn.QueryRow(release, "SELECT pg_advisory_unlock($1)", key).Scan(&released); err != nil || !released {
			conn.Hijack().Close(release)
		}
	}()
	return run(cleanupStore{conn})
}

// A sweep deletes in bounded batches rather than one unbounded DELETE: a heavily
// neglected table would otherwise hold locks and grow WAL for a whole table at
// once. Each call stops after cleanupBatches passes and the next tick continues
// where this one stopped, so the backlog drains without a long stall.
const (
	cleanupBatchSize = 1000
	cleanupBatches   = 10
)

const (
	deleteExpiredTokens = `
		DELETE FROM one_time_tokens
		WHERE id IN (SELECT id FROM one_time_tokens WHERE expires_at < $1 LIMIT $2)
	`
	deleteExpiredSessions = `
		DELETE FROM sessions
		WHERE id IN (SELECT id FROM sessions WHERE expires_at < $1 LIMIT $2)
	`
	deleteProcessedOutbox = `
		DELETE FROM outbox_events
		WHERE id IN (
			SELECT id FROM outbox_events
			WHERE processed_at IS NOT NULL AND processed_at < $1
			LIMIT $2
		)
	`
	deleteAuditEvents = `
		DELETE FROM audit_events
		WHERE id IN (SELECT id FROM audit_events WHERE created_at < $1 LIMIT $2)
	`
)

// DeleteExpiredOneTimeTokens removes tokens that can no longer be redeemed and
// reports how many rows it deleted.
func (s cleanupStore) DeleteExpiredOneTimeTokens(ctx context.Context, before time.Time) (int64, error) {
	return s.deleteBatched(ctx, deleteExpiredTokens, before)
}

// DeleteExpiredSessions removes sessions whose refresh token has already
// expired. Revoked sessions are kept until then so a sign-out stays visible in
// the account's history.
func (s cleanupStore) DeleteExpiredSessions(ctx context.Context, before time.Time) (int64, error) {
	return s.deleteBatched(ctx, deleteExpiredSessions, before)
}

// DeleteProcessedOutboxEvents removes delivered outbox rows, keeping everything
// that is still pending or waiting on a retry.
func (s cleanupStore) DeleteProcessedOutboxEvents(ctx context.Context, before time.Time) (int64, error) {
	return s.deleteBatched(ctx, deleteProcessedOutbox, before)
}

// DeleteAuditEvents removes audit rows older than before. A row exactly at
// before survives this sweep and is removed by a later one.
func (s cleanupStore) DeleteAuditEvents(ctx context.Context, before time.Time) (int64, error) {
	return s.deleteBatched(ctx, deleteAuditEvents, before)
}

func (s cleanupStore) deleteBatched(ctx context.Context, statement string, before time.Time) (int64, error) {
	var deleted int64
	for batch := 0; batch < cleanupBatches; batch++ {
		if err := ctx.Err(); err != nil {
			return deleted, err
		}

		tag, err := s.db.Exec(ctx, statement, before, cleanupBatchSize)
		if err != nil {
			return deleted, err
		}

		affected := tag.RowsAffected()
		deleted += affected
		if affected < cleanupBatchSize {
			break
		}
	}
	return deleted, nil
}
