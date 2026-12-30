package cockroach

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Follower staleness bound for course and public-profile reads (Stage 5).
// A read runs as of five seconds ago, so a write made just now may still be
// missing from the answer, and a write made more than five seconds ago is
// always in it. Course content never changes after publication. A follower
// miss on a new edition or lesson is confirmed with a strong read.
const followerStaleness = 5 * time.Second

// isFollowerTimestampError reports a stale-read rejection. CockroachDB
// rejects an AS OF SYSTEM TIME read whose timestamp is too old for the
// follower's garbage-collection window, or in the future. The caller
// retries once as a strong read, so the request still succeeds.
func isFollowerTimestampError(err error) bool {
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) {
		return false
	}
	return pgErr.Code == "XXUUU" || pgErr.Code == "22023"
}

// followerTx runs fn in a read-only transaction as of (now - staleness).
// The timestamp is a literal in the query text: CockroachDB rejects a
// bound parameter here (Stage 0 finding). It comes from time.Format,
// never from user input, so the quoting is safe.
func (s *Store) followerTx(ctx context.Context, fn func(pgx.Tx) error) error {
	asOf := time.Now().UTC().Add(-followerStaleness).Format(time.RFC3339Nano)
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{
		AccessMode: pgx.ReadOnly,
		IsoLevel:   pgx.RepeatableRead,
	})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, fmt.Sprintf("SET TRANSACTION AS OF SYSTEM TIME '%s'", asOf)); err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

var _ querier = (*pgxpool.Pool)(nil)
