package cockroach_test

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
	"typefast/services/user/internal/storage/cockroach"
)

func TestLearningCheckoutLifecycle(t *testing.T) {
	store, _, _ := setup(t)
	active := map[string]int{}
	observed := map[string]int{}
	store.SetCheckoutRecorder(func(op, phase string) func(string) {
		key := op + "/" + phase
		active[key]++
		return func(result string) {
			active[key]--
			observed[key+"/"+result]++
		}
	})
	ctx := t.Context()
	id := uuid.New()
	day := time.Date(2026, 12, 12, 1, 0, 0, 0, time.UTC)
	if err := store.Ping(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := store.RecordProgress(ctx, id, completion("c1l1"), day); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReadSnapshot(ctx, id, day); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReadCourseRecord(ctx, id, day, progress.OwnerView); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ProgressOnDay(ctx, id, day); err != nil {
		t.Fatal(err)
	}
	if _, err := store.DailyLeaderboard(ctx, day, 5, nil, nil); err != nil {
		t.Fatal(err)
	}
	stopped, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := store.ReadSnapshot(stopped, id, day); err == nil {
		t.Fatal("expected canceled read")
	}
	for _, operation := range []string{"probe", "save", "snapshot", "profile", "league_totals", "league_page"} {
		n := observed[operation+"/acquire/acquired"]
		if n == 0 || observed[operation+"/hold/released"] != n {
			t.Errorf("unbalanced %s: %v", operation, observed)
		}
	}
	if observed["snapshot/acquire/canceled"] != 1 || observed["snapshot/hold/released"] != 1 {
		t.Errorf("canceled checkout should not hold a connection: %v", observed)
	}
	for phase, n := range active {
		if n != 0 {
			t.Errorf("leaked %s gauge: %d", phase, n)
		}
	}
}

func TestLeagueSaturationLeavesRoomForProbeAndSave(t *testing.T) {
	setup(t)
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	store, err := cockroach.NewWithPool(ctx, os.Getenv("COCKROACH_URL"), "", 2)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	held, resume := make(chan struct{}), make(chan struct{})
	release := sync.OnceFunc(func() { close(resume) })
	defer release()
	store.SetCheckoutRecorder(func(op, phase string) func(string) {
		if op == "league_page" && phase == "hold" {
			close(held)
			select {
			case <-resume:
			case <-ctx.Done():
			}
		}
		return func(string) {}
	})
	day := time.Now().UTC()
	id := uuid.New()
	done := make(chan error, 1)
	go func() {
		_, err := store.DailyLeaderboard(ctx, day, 1, nil, nil)
		done <- err
	}()
	select {
	case <-held:
	case err := <-done:
		t.Fatalf("no lease: %v", err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if _, err := store.ProgressOnDay(ctx, id, day); err != nil {
		t.Fatalf("point lookup queued behind a page: %v", err)
	}
	if _, err := store.DailyLeaderboard(ctx, day, 1, nil, nil); apperr.Code(err) != "league_busy" {
		t.Fatalf("expected busy, got %v", err)
	}
	if err := store.Ping(ctx); err != nil {
		t.Fatal(err)
	}
	attempt := completion("c1l1")
	for range 2 {
		if _, err := store.RecordProgress(ctx, id, attempt, day); err != nil {
			t.Fatal(err)
		}
	}
	release()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	totals, err := store.ProgressOnDay(ctx, id, day)
	if err != nil || totals.Lessons != 1 {
		t.Fatalf("after recovery: %+v, %v", totals, err)
	}
}
