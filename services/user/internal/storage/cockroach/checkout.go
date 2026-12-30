package cockroach

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

// SetCheckoutRecorder attaches per-operation timing before the API starts.
// Only fixed operation and phase names are passed to the recorder.
func (s *Store) SetCheckoutRecorder(start func(operation, phase string) func(result string)) {
	s.startPhase = start
}

func (s *Store) measure(operation, phase string) func(string) {
	if s.startPhase == nil {
		return func(string) {}
	}
	return s.startPhase(operation, phase)
}

// checkout measures a single lease, including transaction cleanup. Each retry
// starts a new measurement so backoff is never billed as connection time.
func (s *Store) checkout(ctx context.Context, operation string) (*pgxpool.Conn, func(), error) {
	return s.acquire(ctx, ctx, operation)
}

func (s *Store) acquire(ctx, wait context.Context, operation string) (*pgxpool.Conn, func(), error) {
	acquired := s.measure(operation, "acquire")
	conn, err := s.pool.Acquire(wait)
	if err != nil {
		if ctx.Err() != nil {
			acquired("canceled")
		} else if wait.Err() != nil {
			acquired("timeout")
		} else {
			acquired("failed")
		}
		return nil, nil, err
	}
	acquired("acquired")
	held := s.measure(operation, "hold")
	return conn, func() {
		conn.Release()
		if ctx.Err() != nil {
			held("canceled")
		} else {
			held("released")
		}
	}, nil
}
