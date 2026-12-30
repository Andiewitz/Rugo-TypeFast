package cockroach_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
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
	if _, err := store.ProgressOnDay(ctx, id, day); err != nil {
		t.Fatal(err)
	}
	if _, err := store.DailyLeaderboard(ctx, day, 5, nil); err != nil {
		t.Fatal(err)
	}
	stopped, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := store.ReadSnapshot(stopped, id, day); err == nil {
		t.Fatal("expected canceled read")
	}
	for _, operation := range []string{"probe", "save", "snapshot", "league_totals", "league_page"} {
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
