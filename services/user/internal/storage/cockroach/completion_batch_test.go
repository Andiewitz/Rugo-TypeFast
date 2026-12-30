package cockroach_test

import (
	"os"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
	"typefast/services/user/internal/storage/cockroach"
)

// Force a failure after the level upsert has already returned a row.
// Neither the attempt claim nor that row may survive the failed batch.
func TestLateRollupFailureDoesNotConsumeCompletion(t *testing.T) {
	_, _, pool := setup(t)
	ctx := t.Context()
	store, err := cockroach.NewWithPool(ctx, os.Getenv("COCKROACH_URL"), "", 1)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	id := uuid.New()
	at := time.Date(2026, 12, 10, 23, 59, 59, 0, time.UTC)
	day := at.Format(time.DateOnly)
	attempt := completion("c1l1")
	_, err = pool.Exec(ctx, `INSERT INTO progress_daily(user_id,day,seconds)
		VALUES ($1,$2::date,9223372036854775807)`, id, day)
	if err != nil {
		t.Fatal(err)
	}
	result, err := store.RecordProgress(ctx, id, attempt, at)
	if err == nil || result.FirstClear || result.XPAwarded != 0 || result.Level.Key != "" {
		t.Fatalf("reported a partially saved result: %+v %v", result, err)
	}
	var claims, levels, activity int
	if err := pool.QueryRow(ctx, `
		SELECT (SELECT count(*) FROM attempts WHERE user_id=$1),
			(SELECT count(*) FROM level_progress WHERE user_id=$1),
			(SELECT count(*) FROM activity_days WHERE user_id=$1)
	`, id).Scan(&claims, &levels, &activity); err != nil {
		t.Fatal(err)
	}
	if claims != 0 || levels != 0 || activity != 0 {
		t.Fatalf("partial commit: claims=%d levels=%d days=%d", claims, levels, activity)
	}

	if _, err := pool.Exec(ctx, "DELETE FROM progress_daily WHERE user_id=$1", id); err != nil {
		t.Fatal(err)
	}
	saved, err := store.RecordProgress(ctx, id, attempt, at)
	if err != nil || !saved.FirstClear || saved.XPAwarded != progress.XPPerLevel {
		t.Fatalf("retry: %+v %v", saved, err)
	}
	replayed, err := store.RecordProgress(ctx, id, attempt, at.Add(time.Minute))
	if err != nil || replayed.Level.Clears != 1 || replayed.FirstClear || replayed.XPAwarded != 0 {
		t.Fatalf("replay after midnight: %+v %v", replayed, err)
	}
	next, err := store.ProgressOnDay(ctx, id, at.Add(time.Minute))
	if err != nil || next.Lessons != 0 || next.XP != 0 {
		t.Fatalf("unexpected rollover: %+v %v", next, err)
	}
}

func TestRejectedClaimReleasesSingleConnection(t *testing.T) {
	setup(t)
	ctx := t.Context()
	store, err := cockroach.NewWithPool(ctx, os.Getenv("COCKROACH_URL"), "", 1)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	id := uuid.New()
	attempt := completion("c9l9")
	at := time.Now().UTC()
	_, err = store.RecordProgress(ctx, id, attempt, at)
	if !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatal(err)
	}
	attempt.LevelKey = "c1l1"
	saved, err := store.RecordProgress(ctx, id, attempt, at)
	if err != nil || saved.XPAwarded != progress.XPPerLevel || saved.Level.Clears != 1 {
		t.Fatalf("claim retained after invalid level: %+v %v", saved, err)
	}
}
