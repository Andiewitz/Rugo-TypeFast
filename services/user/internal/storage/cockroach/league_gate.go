package cockroach

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"typefast/services/user/internal/apperr"
)

// Score pages compete with each other before joining the learning pool.
// A one-connection core can bound its queue but cannot reserve capacity.
type leagueGate struct {
	active  chan struct{}
	waiting chan struct{}
}

func newLeagueGate(maxConns int32) leagueGate {
	slots := max(1, int(maxConns)-1)
	return leagueGate{active: make(chan struct{}, slots), waiting: make(chan struct{}, 16*slots)}
}

func leagueBusy() error {
	return apperr.New(apperr.KindRateLimited, "league_busy", "Standings are busy. Please retry shortly.")
}

func (g leagueGate) enter(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	select {
	case g.waiting <- struct{}{}:
		defer func() { <-g.waiting }()
	default:
		return leagueBusy()
	}
	select {
	case g.active <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (g leagueGate) leave() { <-g.active }

// The wait budget covers both queues. The query runs on the caller's
// context. A timed-out checkout cannot turn a known score into a zero.
func (s *Store) leaguePageCheckout(ctx context.Context) (*pgxpool.Conn, func(), error) {
	const operation = "league_page"
	wait, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	finish := s.measure(operation, "admission")
	if err := s.league.enter(wait); err != nil {
		switch {
		case ctx.Err() != nil:
			finish("canceled")
			return nil, nil, ctx.Err()
		case wait.Err() != nil:
			finish("timeout")
			return nil, nil, leagueBusy()
		default:
			finish("full")
			return nil, nil, err
		}
	}
	finish("admitted")
	conn, release, err := s.acquire(ctx, wait, operation)
	if err != nil {
		s.league.leave()
		if ctx.Err() != nil {
			return nil, nil, ctx.Err()
		}
		if wait.Err() != nil {
			return nil, nil, leagueBusy()
		}
		return nil, nil, err
	}
	return conn, func() {
		release()
		s.league.leave()
	}, nil
}
