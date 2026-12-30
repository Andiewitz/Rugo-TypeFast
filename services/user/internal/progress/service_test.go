package progress_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
)

type fakeStore struct {
	levels       []progress.Level
	completion   progress.Completion
	userID       uuid.UUID
	at           time.Time
	imported     []progress.ImportLevel
	importUser   uuid.UUID
	totals       progress.Totals
	importTotals progress.DeviceTotals
	activityDays []time.Time
	edition      string
	boardDay     time.Time
	boardLimit   int
	board        []progress.DailyBoardEntry
	scoreDay     time.Time
}

func (f *fakeStore) ReadCourseRecord(context.Context, uuid.UUID, time.Time, progress.RecordView) (progress.CourseRecord, error) {
	return progress.CourseRecord{LevelsCleared: len(f.levels)}, nil
}

func (f *fakeStore) ReadSnapshot(_ context.Context, _ uuid.UUID, day time.Time) (progress.SnapshotData, error) {
	f.scoreDay = day
	return progress.SnapshotData{Levels: f.levels, Carried: f.totals, ActivityDays: f.activityDays}, nil
}

func (f *fakeStore) RecordProgress(_ context.Context, userID uuid.UUID, completion progress.Completion, at time.Time) (progress.RecordResult, error) {
	f.userID, f.completion, f.at = userID, completion, at
	return progress.RecordResult{Level: progress.Level{Key: completion.LevelKey, Stars: completion.Stars, BestWPM: completion.WPM, Clears: 1, Seconds: completion.Seconds}, FirstClear: true, XPAwarded: progress.XPPerLevel}, nil
}

func (f *fakeStore) ProgressOnDay(_ context.Context, _ uuid.UUID, day time.Time) (progress.DailyTotals, error) {
	f.scoreDay = day
	return progress.DailyTotals{}, nil
}

func (f *fakeStore) DailyLeaderboard(_ context.Context, day time.Time, limit int, after *progress.DailyBoardEntry, beforeRead func()) ([]progress.DailyBoardEntry, error) {
	if beforeRead != nil {
		beforeRead()
	}
	f.boardDay, f.boardLimit = day, limit
	return f.board, nil
}

func (f *fakeStore) Edition() string { return f.edition }

func (f *fakeStore) ImportProgress(_ context.Context, userID uuid.UUID, levels []progress.ImportLevel, totals progress.DeviceTotals, at time.Time) error {
	f.importUser, f.imported, f.importTotals, f.at = userID, levels, totals, at
	return nil
}

func TestImportValidates(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := progress.NewService(store)

	tooMany := make([]progress.ImportLevel, progress.MaxImportLevels+1)
	for i := range tooMany {
		tooMany[i] = progress.ImportLevel{Key: "c1l1", Stars: 1}
	}

	cases := map[string][]progress.ImportLevel{
		"too many": tooMany,
		"key":      {{Key: "1-1", Stars: 1}},
		"stars":    {{Key: "c1l1", Stars: 4}},
		"wpm":      {{Key: "c1l1", Stars: 1, WPM: 401}},
	}
	for name, levels := range cases {
		if err := service.Import(context.Background(), uuid.Must(uuid.NewV7()), levels, progress.DeviceTotals{}); !apperr.IsKind(err, apperr.KindValidation) {
			t.Fatalf("%s: expected validation error, got %v", name, err)
		}
	}

	badTotals := map[string]progress.DeviceTotals{
		"lessons": {Lessons: -1},
		"seconds": {Seconds: -1},
		"best":    {BestWPM: 401},
	}
	for name, totals := range badTotals {
		if err := service.Import(context.Background(), uuid.Must(uuid.NewV7()), []progress.ImportLevel{{Key: "c1l1", Stars: 1}}, totals); !apperr.IsKind(err, apperr.KindValidation) {
			t.Fatalf("totals %s: expected validation error, got %v", name, err)
		}
	}
	if store.imported != nil {
		fatal(t, "invalid imports must not reach storage", store.imported)
	}
}

func TestImportDedupesByKey(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := progress.NewService(store)
	userID := uuid.Must(uuid.NewV7())

	err := service.Import(context.Background(), userID, []progress.ImportLevel{
		{Key: "c1l1", Stars: 1, WPM: 44},
		{Key: "c1l2", Stars: 2, WPM: 20},
		{Key: "c1l1", Stars: 3, WPM: 30},
		{Key: "c1l1", Stars: 2, WPM: 51},
		{Key: "c1l2", Stars: 2, WPM: 46},
	}, progress.DeviceTotals{Lessons: 9, Seconds: 400, BestWPM: 55})
	if err != nil {
		t.Fatal(err)
	}
	if store.importUser != userID || len(store.imported) != 2 {
		t.Fatalf("stored %+v for %s", store.imported, store.importUser)
	}
	if store.imported[0] != (progress.ImportLevel{Key: "c1l1", Stars: 3, WPM: 51}) ||
		store.imported[1] != (progress.ImportLevel{Key: "c1l2", Stars: 2, WPM: 46}) {
		t.Fatalf("expected independent stars and speed maxima, got %+v", store.imported)
	}
	if store.importTotals.Lessons != 9 || store.importTotals.Seconds != 400 || store.importTotals.BestWPM != 55 || len(store.importTotals.ActivityDates) != 0 {
		t.Fatalf("totals = %+v", store.importTotals)
	}
	if store.at.IsZero() {
		fatal(t, "import time was not set", nil)
	}
}

func fatal(t *testing.T, message string, value any) {
	t.Helper()
	t.Fatalf("%s: %+v", message, value)
}

func TestSummarize(t *testing.T) {
	t.Parallel()

	summary := progress.Summarize([]progress.Level{
		{Key: "c1l1", Stars: 3, BestWPM: 32, Clears: 2, Seconds: 120},
		{Key: "c1l2", Stars: 1, BestWPM: 41, Clears: 1, Seconds: 45},
	}, progress.Totals{})

	if summary.LevelsCleared != 2 || summary.Stars != 4 || summary.XP != 40 {
		t.Fatalf("summary = %+v", summary)
	}
	if summary.Lessons != 3 {
		t.Fatalf("lessons = %d, want replays counted (3)", summary.Lessons)
	}
	if summary.Seconds != 165 || summary.BestWPM != 41 {
		t.Fatalf("summary = %+v", summary)
	}

	if empty := progress.Summarize(nil, progress.Totals{}); empty != (progress.Summary{}) {
		t.Fatalf("empty summary = %+v", empty)
	}

	carried := progress.Summarize([]progress.Level{{Key: "c1l1", Stars: 3, BestWPM: 30, Clears: 1, Seconds: 30}}, progress.Totals{ExtraLessons: 4, ExtraSeconds: 90, BestWPM: 47})
	if carried.Lessons != 5 || carried.Seconds != 120 || carried.BestWPM != 47 {
		t.Fatalf("carried summary = %+v", carried)
	}
}

func TestRecordRejectsBadInput(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := progress.NewService(store)
	valid := progress.Completion{LevelKey: "c1l1", Stars: 2, WPM: 30, Seconds: 60, ID: uuid.Must(uuid.NewV7())}

	cases := map[string]progress.Completion{
		"key":     {LevelKey: "1-1", Stars: 2, WPM: 30, Seconds: 60, ID: valid.ID},
		"chapter": {LevelKey: "c0l1", Stars: 2, WPM: 30, Seconds: 60, ID: valid.ID},
		"level":   {LevelKey: "c1l21", Stars: 2, WPM: 30, Seconds: 60, ID: valid.ID},
		"stars":   {LevelKey: "c1l1", Stars: 4, WPM: 30, Seconds: 60, ID: valid.ID},
		"wpm":     {LevelKey: "c1l1", Stars: 2, WPM: 401, Seconds: 60, ID: valid.ID},
		"seconds": {LevelKey: "c1l1", Stars: 2, WPM: 30, Seconds: -1, ID: valid.ID},
		"id":      {LevelKey: "c1l1", Stars: 2, WPM: 30, Seconds: 60},
	}
	for name, completion := range cases {
		if _, err := service.Record(context.Background(), uuid.Must(uuid.NewV7()), completion); !apperr.IsKind(err, apperr.KindValidation) {
			t.Fatalf("%s: expected validation error, got %v", name, err)
		}
	}
	if store.completion.ID != uuid.Nil {
		t.Fatal("invalid completions must not reach storage")
	}
}

func TestRecordStoresCompletion(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := progress.NewService(store)
	userID := uuid.Must(uuid.NewV7())
	completion := progress.Completion{LevelKey: "c2l4", Stars: 3, WPM: 44, Seconds: 90, ID: uuid.Must(uuid.NewV7())}

	result, err := service.Record(context.Background(), userID, completion)
	if err != nil {
		t.Fatal(err)
	}
	if store.userID != userID || store.completion.ID != completion.ID || store.completion.LevelKey != "c2l4" {
		t.Fatalf("stored %+v for %s", store.completion, store.userID)
	}
	if store.at.IsZero() {
		t.Fatal("completion time was not set")
	}
	if result.Level.BestWPM != 44 || result.Level.Stars != 3 || !result.FirstClear || result.XPAwarded != progress.XPPerLevel {
		t.Fatalf("result = %+v", result)
	}
}

func TestDailyLeaderboardNormalizesDayAndDelegates(t *testing.T) {
	t.Parallel()

	store := &fakeStore{board: []progress.DailyBoardEntry{{UserID: uuid.New(), Lessons: 2, XP: 20, BestWPM: 40}}}
	service := progress.NewService(store)
	zone := time.FixedZone("UTC+3", 3*60*60)
	day := time.Date(2026, 12, 18, 1, 30, 0, 0, zone)

	entries, err := service.DailyLeaderboard(context.Background(), day, 50, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	wantDay := time.Date(2026, 12, 17, 0, 0, 0, 0, time.UTC)
	if !store.boardDay.Equal(wantDay) || store.boardLimit != 50 {
		t.Fatalf("store day=%v limit=%d, want %v/50", store.boardDay, store.boardLimit, wantDay)
	}
	if len(entries) != 1 || entries[0].Lessons != 2 {
		t.Fatalf("entries = %+v", entries)
	}

	empty, err := service.DailyLeaderboard(context.Background(), day, 0, nil, nil)
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("zero-limit entries = %#v, err = %v, want empty slice", empty, err)
	}

	if _, err := service.DailyTotalsForUser(context.Background(), uuid.New(), day); err != nil {
		t.Fatal(err)
	}
	if !store.scoreDay.Equal(wantDay) {
		t.Fatalf("score day = %v, want %v", store.scoreDay, wantDay)
	}
}

func TestDailyLeaderboardUnavailableWithoutStore(t *testing.T) {
	t.Parallel()

	service := progress.NewService(nil)
	if _, err := service.DailyLeaderboard(context.Background(), time.Now(), 20, nil, nil); !apperr.IsKind(err, apperr.KindUnavailable) {
		t.Fatalf("DailyLeaderboard error = %v, want unavailable", err)
	}
	if _, err := service.DailyTotalsForUser(context.Background(), uuid.New(), time.Now()); !apperr.IsKind(err, apperr.KindUnavailable) {
		t.Fatalf("DailyTotalsForUser error = %v, want unavailable", err)
	}
}

func TestSnapshot(t *testing.T) {
	t.Parallel()

	store := &fakeStore{
		levels: []progress.Level{{Key: "c1l1", Stars: 2, BestWPM: 28, Clears: 1, Seconds: 30}},
		totals: progress.Totals{ExtraLessons: 2, ExtraSeconds: 10, BestWPM: 33},
	}
	snapshot, err := progress.NewService(store).Snapshot(context.Background(), uuid.Must(uuid.NewV7()))
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshot.Levels) != 1 || snapshot.Summary.XP != 20 || snapshot.Summary.Stars != 2 {
		t.Fatalf("snapshot = %+v", snapshot)
	}
}

func TestSnapshotCarriesEditionAndActivity(t *testing.T) {
	t.Parallel()

	store := &fakeStore{
		levels:       []progress.Level{{Key: "c1l1", Stars: 2, BestWPM: 28, Clears: 1, Seconds: 30}},
		edition:      "typing-v4",
		activityDays: []time.Time{time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)},
	}
	snapshot, err := progress.NewService(store).Snapshot(context.Background(), uuid.Must(uuid.NewV7()))
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.EditionID != "typing-v4" {
		t.Fatalf("edition = %q, want typing-v4", snapshot.EditionID)
	}
	if len(snapshot.ActivityDays) != 1 || !snapshot.ActivityDays[0].Equal(time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("activity days = %v", snapshot.ActivityDays)
	}
	if snapshot.TodayDay.IsZero() {
		t.Fatal("today day was not set")
	}
}

func (f *fakeStore) DailyForMembers(context.Context, time.Time, []uuid.UUID) ([]progress.DailyBoardEntry, error) {
	panic("unexpected member lookup")
}
