package league

import (
	"context"
	"testing"
	"time"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
)

// Pause both before a query can read and after it has taken its snapshot.
type checkoutScores struct {
	*fakeProgress
	pending chan chan error
	started chan chan struct{}
}

func (s checkoutScores) DailyLeaderboard(ctx context.Context, _ time.Time, _ int, _ *progress.DailyBoardEntry, beforeRead func()) ([]progress.DailyBoardEntry, error) {
	admit := make(chan error, 1)
	s.pending <- admit
	select {
	case err := <-admit:
		if err != nil {
			return nil, err
		}
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	beforeRead()
	resume := make(chan struct{})
	s.started <- resume
	select {
	case <-resume:
		return nil, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func TestOnlyReadersArrivingBeforeSQLShareTheCheckout(t *testing.T) {
	scores := checkoutScores{&fakeProgress{}, make(chan chan error, 3), make(chan chan struct{}, 3)}
	s := NewService(&fakeProfiles{}, scores)
	day := time.Now().UTC()
	joined := make(chan bool, 3)
	s.SetPageRecorder(func(shared bool) { joined <- shared })
	s.pages.schedule = func(_ time.Duration, read func()) { go read() }
	type outcome struct {
		page *page
		err  error
	}
	request := func(wantJoin bool) <-chan outcome {
		t.Helper()
		result := make(chan outcome, 1)
		go func() {
			page, err := s.readPage(t.Context(), day, nil, false)
			result <- outcome{page, err}
		}()
		if got := <-joined; got != wantJoin {
			t.Fatalf("joined=%t, want %t", got, wantJoin)
		}
		return result
	}
	first := request(false)
	admit := <-scores.pending
	second := request(true)
	admit <- nil
	finish := <-scores.started

	// A save committed after the SQL started. Its new reader must get
	// a new query, even while the first query is still blocked.
	fresh := request(false)
	next := <-scores.pending
	close(finish)
	a, b := <-first, <-second
	if a.err != nil || b.err != nil || a.page != b.page {
		t.Fatalf("expected a shared page: %+v, %+v", a, b)
	}
	next <- nil
	close(<-scores.started)
	c := <-fresh
	if c.err != nil || c.page == a.page {
		t.Fatalf("reused an old snapshot: %+v", c)
	}
}

func TestCheckoutRefusalDoesNotPoisonNextPage(t *testing.T) {
	scores := checkoutScores{&fakeProgress{}, make(chan chan error, 2), make(chan chan struct{}, 2)}
	s := NewService(&fakeProfiles{}, scores)
	day := time.Now().UTC()
	read := func() <-chan error {
		done := make(chan error, 1)
		go func() {
			_, err := s.readPage(t.Context(), day, nil, false)
			done <- err
		}()
		return done
	}
	first := read()
	(<-scores.pending) <- apperr.New(apperr.KindRateLimited, "league_busy", "busy")
	if err := <-first; apperr.Code(err) != "league_busy" {
		t.Fatalf("unexpected checkout failure: %v", err)
	}
	next := read()
	select {
	case permit := <-scores.pending:
		permit <- nil
	case err := <-next:
		t.Fatalf("served a cached error: %v", err)
	}
	close(<-scores.started)
	if err := <-next; err != nil {
		t.Fatal(err)
	}
}
