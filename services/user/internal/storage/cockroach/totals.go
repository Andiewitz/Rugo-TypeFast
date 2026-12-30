package cockroach

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"typefast/services/user/internal/progress"
)

// Only join a checkout that has yet to issue SQL. Each waiting request
// reads its own entry, never the map or another learner's result.
const maxTotalsReaders = 64

type totalsQueue struct {
	mu      sync.Mutex
	waiting map[string]*totalsBatch
}

type totalsBatch struct {
	day     string
	cancel  context.CancelFunc
	ready   chan struct{}
	readers int
	ids     map[uuid.UUID]struct{}
	result  map[uuid.UUID]progress.DailyTotals
	err     error
}

// ProgressOnDay keeps the point lookup on a quiet pool. Contention
// creates the grouping window without adding a timer to every request.
func (s *Store) ProgressOnDay(ctx context.Context, id uuid.UUID, day time.Time) (progress.DailyTotals, error) {
	if err := ctx.Err(); err != nil {
		return progress.DailyTotals{}, err
	}
	date := day.UTC().Format(time.DateOnly)
	if s.pool.Stat().IdleConns() > 0 {
		conn, release, err := s.checkout(ctx, "league_totals")
		if err != nil {
			return progress.DailyTotals{}, err
		}
		defer release()
		return readDaily(conn.QueryRow(ctx, dailySQL, id, date))
	}

	q := &s.totals
	batch, read := q.join(ctx, id, date)
	if read != nil {
		go s.readTotals(read, batch)
	}
	select {
	case <-ctx.Done():
		q.leave(batch)
		return progress.DailyTotals{}, ctx.Err()
	case <-batch.ready:
		if batch.err != nil {
			return progress.DailyTotals{}, batch.err
		}
		return batch.result[id], nil
	}
}

func (q *totalsQueue) join(ctx context.Context, id uuid.UUID, day string) (*totalsBatch, context.Context) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.waiting == nil {
		q.waiting = make(map[string]*totalsBatch)
	}
	var read context.Context
	b := q.waiting[day]
	if b == nil {
		b = &totalsBatch{day: day, ready: make(chan struct{}), ids: make(map[uuid.UUID]struct{})}
		read, b.cancel = context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		q.waiting[day] = b
	}
	b.ids[id] = struct{}{}
	b.readers++
	// A canceled reader frees a waiting slot, but its ID stays in this query.
	if b.readers == maxTotalsReaders || len(b.ids) == maxTotalsReaders {
		delete(q.waiting, day)
	}
	return b, read
}

func (q *totalsQueue) leave(b *totalsBatch) {
	q.mu.Lock()
	defer q.mu.Unlock()
	b.readers--
	if b.readers == 0 {
		q.detach(b)
		b.cancel()
	}
}

// Caller holds the mutex. A full or abandoned batch may already have a
// successor for the same date. Never detach that newer set of readers.
func (q *totalsQueue) detach(b *totalsBatch) {
	if q.waiting[b.day] == b {
		delete(q.waiting, b.day)
	}
}

func (s *Store) readTotals(ctx context.Context, b *totalsBatch) {
	defer close(b.ready)
	defer b.cancel()
	conn, release, err := s.checkout(ctx, "league_totals")
	s.totals.mu.Lock()
	s.totals.detach(b)
	s.totals.mu.Unlock()
	if err == nil {
		defer release()
		b.result, err = b.query(ctx, conn)
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) && err != nil {
		err = leagueBusy()
	}
	b.err = err
}

func (b *totalsBatch) query(ctx context.Context, conn *pgxpool.Conn) (map[uuid.UUID]progress.DailyTotals, error) {
	results := make(map[uuid.UUID]progress.DailyTotals, len(b.ids))
	keys := make([]pgtype.UUID, 0, len(b.ids))
	for id := range b.ids {
		if len(b.ids) == 1 {
			score, err := readDaily(conn.QueryRow(ctx, dailySQL, id, b.day))
			results[id] = score
			return results, err
		}
		keys = append(keys, pgtype.UUID{Bytes: id, Valid: true})
	}
	rows, err := conn.Query(ctx, `
		SELECT user_id, lessons, seconds, xp, best_wpm FROM progress_daily
		WHERE day=$1::date AND user_id=ANY($2::uuid[])`, b.day, keys)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id pgtype.UUID
		var score progress.DailyTotals
		if err := rows.Scan(&id, &score.Lessons, &score.Seconds, &score.XP, &score.BestWPM); err != nil {
			return nil, err
		}
		results[id.Bytes] = score
	}
	return results, rows.Err()
}
