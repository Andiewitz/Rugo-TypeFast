package cockroach_test

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
)

func TestRejectedCompletionLeavesIDAvailable(t *testing.T) {
	store, _, pool := setup(t)
	ctx := t.Context()
	at := time.Date(2026, 12, 29, 23, 59, 59, 0, time.UTC)
	id := uuid.New()
	c := completion("c1l1")
	c.EditionID = "typing-draft"
	if _, err := store.RecordProgress(ctx, id, c, at); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("draft submission: %v", err)
	}
	c.EditionID = "typing-v4"
	saved, err := store.RecordProgress(ctx, id, c, at)
	if err != nil || saved.Level.Clears != 1 || saved.XPAwarded != progress.XPPerLevel || !saved.FirstClear {
		t.Fatalf("accepted: %+v, %v", saved, err)
	}
	// A delivery retry after the boundary must never create activity for
	// another day, even when the retried body carries better measurements.
	next := at.Add(time.Second)
	c.WPM, c.Seconds, c.Stars = 99, 99, 3
	replay, err := store.RecordProgress(ctx, id, c, next)
	if err != nil || replay.FirstClear || replay.XPAwarded != 0 || replay.Level != saved.Level {
		t.Fatalf("replay: %+v vs %+v, %v", replay, saved, err)
	}
	var attempts, days, activity int
	err = pool.QueryRow(ctx, `
        SELECT (SELECT count(*) FROM attempts WHERE user_id=$1),
               (SELECT count(*) FROM progress_daily WHERE user_id=$1),
               (SELECT count(*) FROM activity_days WHERE user_id=$1)
    `, id).Scan(&attempts, &days, &activity)
	if err != nil || attempts != 1 || days != 1 || activity != 1 {
		t.Fatalf("attempts=%d days=%d activity=%d err=%v", attempts, days, activity, err)
	}
}

func TestCompletionAfterImportedZeroClear(t *testing.T) {
	store, _, pool := setup(t)
	ctx := t.Context()
	at := time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC)
	id := uuid.New()
	// Historical imports can contain rows whose clear count is zero.
	// First-clear XP depends on existence, not whether clears becomes one.
	if _, err := pool.Exec(ctx, `
        INSERT INTO level_progress(user_id,edition_id,level_key,best_stars,clears,updated_at)
        VALUES ($1,'typing-v4','c1l1',3,0,$2)`, id, at); err != nil {
		t.Fatal(err)
	}
	saved, err := store.RecordProgress(ctx, id, completion("c1l1"), at)
	if err != nil || saved.FirstClear || saved.XPAwarded != 0 || saved.Level.Clears != 1 || saved.Level.Stars != 3 {
		t.Fatalf("import replay: %+v, %v", saved, err)
	}
	data, err := store.ReadSnapshot(ctx, id, at)
	if err != nil || data.Today.Lessons != 1 || data.Today.XP != 0 || len(data.ActivityDays) != 1 {
		t.Fatalf("incorrect day after import: %+v %v", data, err)
	}
}
