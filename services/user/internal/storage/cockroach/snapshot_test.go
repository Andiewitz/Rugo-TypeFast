package cockroach_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"typefast/services/user/internal/progress"
)

func TestSnapshotWhileSaving(t *testing.T) {
	store, _, _ := setup(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	id := uuid.New()
	at := time.Date(2026, 12, 24, 23, 59, 59, 0, time.UTC)
	empty, err := store.ReadSnapshot(ctx, id, at)
	if err != nil || len(empty.Levels) != 0 || len(empty.ActivityDays) != 0 || empty.Today.Lessons != 0 {
		t.Fatalf("empty snapshot = %+v, %v", empty, err)
	}
	done := make(chan error, 1)
	go func() {
		for range 12 {
			if _, err := store.RecordProgress(ctx, id, completion("c1l1"), at); err != nil {
				done <- err
				return
			}
		}
		done <- nil
	}()
	for range 20 {
		data, err := store.ReadSnapshot(ctx, id, at)
		if err != nil {
			t.Fatal(err)
		}
		summary := progress.Summarize(data.Levels, data.Carried)
		if data.Today.Lessons != summary.Lessons || data.Today.XP != summary.XP || data.Today.Seconds != summary.Seconds || len(data.ActivityDays) != min(1, summary.Lessons) {
			t.Fatalf("partial save: %+v vs %+v", summary, data)
		}
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	next, err := store.ReadSnapshot(ctx, id, at.Add(time.Second))
	if err != nil || next.Today.Lessons != 0 || len(next.Levels) != 1 || next.Levels[0].Clears != 12 || len(next.ActivityDays) != 1 {
		t.Fatalf("next day = %+v, %v", next, err)
	}
}

func TestSnapshotCarriesImportedTotals(t *testing.T) {
	store, _, _ := setup(t)
	ctx := t.Context()
	id := uuid.New()
	at := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	totals := progress.DeviceTotals{Lessons: 8, Seconds: 81, BestWPM: 45, ActivityDates: []time.Time{at.AddDate(0, 0, -1), at}}
	if err := store.ImportProgress(ctx, id, []progress.ImportLevel{{Key: "c1l1", Stars: 2}}, totals, at); err != nil {
		t.Fatal(err)
	}
	data, err := store.ReadSnapshot(ctx, id, at)
	if err != nil {
		t.Fatal(err)
	}
	summary := progress.Summarize(data.Levels, data.Carried)
	if summary.Lessons != 8 || summary.Seconds != 81 || summary.BestWPM != 45 || data.Today.Lessons != 0 || len(data.ActivityDays) != 2 || !data.ActivityDays[0].Before(data.ActivityDays[1]) {
		t.Fatalf("imported snapshot: %+v, %+v", summary, data)
	}
	stopped, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := store.ReadSnapshot(stopped, id, at); err == nil {
		t.Fatal("canceled read succeeded")
	}
	if _, err := store.ReadSnapshot(ctx, id, at); err != nil {
		t.Fatal(err)
	}
}
