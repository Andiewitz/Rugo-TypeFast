package cockroach

import (
	"context"
	"errors"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/progress"
)

func TestTotalsQueueBoundAndCancellation(t *testing.T) {
	var q totalsQueue
	id := uuid.New()
	ctx, cancel := context.WithCancel(t.Context())
	first, read := q.join(ctx, id, "2026-12-30")
	for i := 1; i < maxTotalsReaders; i++ {
		b, next := q.join(ctx, id, first.day)
		if b != first || next != nil {
			t.Fatal("duplicate started another lookup")
		}
	}
	cancel()
	if read.Err() != nil || len(first.ids) != 1 {
		t.Fatal("shared lookup lost")
	}
	next, fresh := q.join(t.Context(), id, first.day)
	if fresh == nil || next == first {
		t.Fatal("group exceeded its limit")
	}
	defer next.cancel()
	for range maxTotalsReaders - 1 {
		q.leave(first)
	}
	if read.Err() != nil {
		t.Fatal("last reader still waiting")
	}
	q.leave(first)
	if read.Err() != context.Canceled || q.waiting[first.day] != next {
		t.Fatal("cleanup removed successor or leaked canceled work")
	}
	q.detach(next)
	late, lateRead := q.join(t.Context(), id, first.day)
	defer late.cancel()
	if late == next || lateRead == nil {
		t.Fatal("late reader joined a dispatched query")
	}
	other, tomorrow := q.join(t.Context(), id, "2026-12-31")
	defer other.cancel()
	if tomorrow == nil || other == late {
		t.Fatal("mixed different UTC days")
	}
}

func TestTotalsCheckoutFailure(t *testing.T) {
	s, err := NewWithPool(t.Context(), "postgres://localhost/unused", "", 1)
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	for range 2 {
		_, err := s.ProgressOnDay(t.Context(), uuid.New(), time.Now())
		if err == nil {
			t.Fatal("closed pool returned empty score")
		}
		if len(s.totals.waiting) != 0 {
			t.Fatal("retained a failed lookup")
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := s.ProgressOnDay(ctx, uuid.New(), time.Now()); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestTotalsShareOnlyWhileWaitingForThePool(t *testing.T) {
	url := os.Getenv("COCKROACH_URL")
	if url == "" {
		t.Skip("requires disposable CockroachDB")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	if err := Up(ctx, url); err != nil {
		t.Fatal(err)
	}
	s, err := NewWithPool(ctx, url, "", 1)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	held, err := s.pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer held.Release()
	a, b, empty := uuid.New(), uuid.New(), uuid.New()
	day := time.Date(2026, 10, 1, 2, 0, 0, 0, time.FixedZone("east", 5*3600))
	const date = "2026-09-30"
	_, err = held.Exec(ctx, `INSERT INTO progress_daily (user_id,day,lessons,seconds,xp,best_wpm) VALUES
		($1,'2026-09-30',1,25,20,41), ($1,'2026-10-01',3,49,60,78), ($2,'2026-09-30',2,81,40,55)`, a, b)
	if err != nil {
		t.Fatal(err)
	}
	var leases atomic.Int32
	s.SetCheckoutRecorder(func(op, phase string) func(string) {
		if op == "league_totals" && phase == "hold" {
			leases.Add(1)
		}
		return func(string) {}
	})
	type reply struct {
		id    uuid.UUID
		score progress.DailyTotals
		err   error
	}
	results := make(chan reply, 5)
	get := func(c context.Context, id uuid.UUID) {
		score, err := s.ProgressOnDay(c, id, day)
		results <- reply{id, score, err}
	}
	wait := func(count int) {
		t.Helper()
		for {
			s.totals.mu.Lock()
			group := s.totals.waiting[date]
			ready := group != nil && group.readers == count
			s.totals.mu.Unlock()
			if ready {
				return
			}
			select {
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			case <-time.After(time.Millisecond):
			}
		}
	}
	first, stop := context.WithCancel(ctx)
	defer stop()
	go get(first, a)
	wait(1)
	for _, id := range []uuid.UUID{a, b, b, empty} {
		go get(ctx, id)
	}
	wait(5)
	stop()
	if got := <-results; got.err != context.Canceled {
		t.Fatal(got)
	}
	held.Release()
	want := map[uuid.UUID]progress.DailyTotals{
		a:     {Lessons: 1, Seconds: 25, XP: 20, BestWPM: 41},
		b:     {Lessons: 2, Seconds: 81, XP: 40, BestWPM: 55},
		empty: {},
	}
	for range 4 {
		got := <-results
		if got.err != nil || got.score != want[got.id] {
			t.Fatal(got)
		}
	}
	if leases.Load() != 1 {
		t.Fatalf("wanted one checkout, got %d", leases.Load())
	}
	if _, err := s.pool.Exec(ctx, "UPDATE progress_daily SET lessons=4 WHERE user_id=$1 AND day=$2::date", a, date); err != nil {
		t.Fatal(err)
	}
	next, err := s.ProgressOnDay(ctx, a, day)
	if err != nil || next.Lessons != 4 || leases.Load() != 2 {
		t.Fatalf("stale read %+v %v", next, err)
	}
}

func TestCanceledTotalsReadersCannotGrowTheIDList(t *testing.T) {
	var q totalsQueue
	b, _ := q.join(t.Context(), uuid.New(), "2026-12-30")
	defer b.cancel()
	// Keep the first reader active while every other caller leaves.
	for i := 1; i < maxTotalsReaders; i++ {
		reader, _ := q.join(t.Context(), uuid.New(), b.day)
		if reader != b {
			t.Fatal("detached early")
		}
		q.leave(reader)
	}
	next, read := q.join(t.Context(), uuid.New(), b.day)
	defer next.cancel()
	if read == nil || next == b || len(b.ids) != maxTotalsReaders || b.readers != 1 {
		t.Fatal("abandoned readers exceeded the per-query ID bound")
	}
}
