package cockroach_test

// Integration tests for the CockroachDB progress store. They run only when
// COCKROACH_URL points at a throwaway CockroachDB (no data to keep):
//
//	COCKROACH_URL='postgres://root@127.0.0.1:26257/defaultdb?sslmode=disable' \
//	  go test ./internal/storage/cockroach -v -count=1
//
// Every test uses a fresh user UUID, so the shared database needs no
// per-test cleanup beyond the fixture editions.

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
	"typefast/services/user/internal/storage/cockroach"
)

func setup(t *testing.T) (*cockroach.Store, *progress.Service, *pgxpool.Pool) {
	t.Helper()
	url := os.Getenv("COCKROACH_URL")
	if url == "" {
		t.Skip("COCKROACH_URL not set; skipping CockroachDB integration test")
	}
	ctx := context.Background()
	if err := cockroach.Up(ctx, url); err != nil {
		t.Fatalf("apply migrations: %v", err)
	}
	store, err := cockroach.New(ctx, url)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(store.Close)

	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatalf("open pool: %v", err)
	}
	t.Cleanup(pool.Close)

	fixture := `
		INSERT INTO course_editions (edition_id, course_version, title, status)
		VALUES ('typing-v4', 4, 'Fixture course', 'published')
		ON CONFLICT (edition_id) DO NOTHING;

		INSERT INTO course_editions (edition_id, course_version, title, status)
		VALUES ('typing-draft', 5, 'Draft course', 'draft')
		ON CONFLICT (edition_id) DO NOTHING;

		INSERT INTO chapters (edition_id, position, title, difficulty, case_sensitive, focus, tips)
		VALUES ('typing-v4', 1, 'Home row', 1, false, 'index fingers', '[]'::jsonb)
		ON CONFLICT (edition_id, position) DO NOTHING;

		INSERT INTO chapters (edition_id, position, title, difficulty, case_sensitive, focus, tips)
		VALUES ('typing-draft', 1, 'Draft chapter', 1, false, 'index fingers', '[]'::jsonb)
		ON CONFLICT (edition_id, position) DO NOTHING;

		INSERT INTO levels (edition_id, chapter_position, level_position, level_key, name, min_wpm, max_mistakes)
		VALUES ('typing-v4', 1, 1, 'c1l1', 'First keys', 14, 5),
		       ('typing-v4', 1, 2, 'c1l2', 'Next keys', 15, 5)
		ON CONFLICT (edition_id, level_key) DO NOTHING;

		INSERT INTO levels (edition_id, chapter_position, level_position, level_key, name, min_wpm, max_mistakes)
		VALUES ('typing-draft', 1, 1, 'c1l1', 'Draft level', 14, 5)
		ON CONFLICT (edition_id, level_key) DO NOTHING;
	`
	if _, err := pool.Exec(ctx, fixture); err != nil {
		t.Fatalf("insert fixture: %v", err)
	}
	return store, progress.NewService(store), pool
}

func completion(levelKey string) progress.Completion {
	return progress.Completion{
		LevelKey: levelKey,
		Stars:    2,
		WPM:      30,
		Seconds:  45,
		ID:       uuid.New(),
	}
}

func TestDedupedUnderConcurrency(t *testing.T) {
	_, service, pool := setup(t)
	ctx := context.Background()
	userID := uuid.New()
	sent := completion("c1l1")

	const sends = 20
	results := make([]progress.RecordResult, sends)
	errs := make([]error, sends)
	var wg sync.WaitGroup
	for i := 0; i < sends; i++ {
		wg.Add(1)
		go func(slot int) {
			defer wg.Done()
			results[slot], errs[slot] = service.Record(ctx, userID, sent)
		}(i)
	}
	wg.Wait()

	firstClears := 0
	for i, err := range errs {
		if err != nil {
			t.Fatalf("send %d: %v", i, err)
		}
		if results[i].FirstClear {
			firstClears++
		}
		if results[i].Level.Key != "c1l1" {
			t.Fatalf("send %d reported level %+v, want the stored c1l1 row", i, results[i].Level)
		}
	}
	if firstClears != 1 {
		t.Fatalf("first clears reported = %d, want exactly 1", firstClears)
	}

	var attempts, dailyLessons, dailyXP int
	if err := pool.QueryRow(ctx, `
		SELECT (SELECT count(*) FROM attempts WHERE user_id = $1),
		       (SELECT COALESCE(SUM(lessons), 0) FROM progress_daily WHERE user_id = $1),
		       (SELECT COALESCE(SUM(xp), 0) FROM progress_daily WHERE user_id = $1)
	`, userID).Scan(&attempts, &dailyLessons, &dailyXP); err != nil {
		t.Fatal(err)
	}
	if attempts != 1 || dailyLessons != 1 || dailyXP != progress.XPPerLevel {
		t.Fatalf("attempts=%d dailyLessons=%d dailyXP=%d, want 1/1/%d", attempts, dailyLessons, dailyXP, progress.XPPerLevel)
	}
}

func TestFirstClearXPOnceAcrossRacingCompletions(t *testing.T) {
	_, service, _ := setup(t)
	ctx := context.Background()
	userID := uuid.New()

	const sends = 10
	results := make([]progress.RecordResult, sends)
	errs := make([]error, sends)
	var wg sync.WaitGroup
	for i := 0; i < sends; i++ {
		wg.Add(1)
		go func(slot int) {
			defer wg.Done()
			results[slot], errs[slot] = service.Record(ctx, userID, completion("c1l1"))
		}(i)
	}
	wg.Wait()

	firstClears, xpAwarded := 0, 0
	for i, err := range errs {
		if err != nil {
			t.Fatalf("send %d: %v", i, err)
		}
		if results[i].FirstClear {
			firstClears++
		}
		xpAwarded += results[i].XPAwarded
	}
	if firstClears != 1 || xpAwarded != progress.XPPerLevel {
		t.Fatalf("firstClears=%d xpAwarded=%d, want 1/%d", firstClears, xpAwarded, progress.XPPerLevel)
	}

	snapshot, err := service.Snapshot(ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshot.Levels) != 1 || snapshot.Levels[0].Clears != sends {
		t.Fatalf("levels = %+v, want one level with %d clears", snapshot.Levels, sends)
	}
	if snapshot.Summary.Lessons != sends || snapshot.Summary.XP != progress.XPPerLevel {
		t.Fatalf("summary = %+v, want %d lessons and %d XP", snapshot.Summary, sends, progress.XPPerLevel)
	}
}

func TestUnknownLevelAndNonPublishedEditionRejected(t *testing.T) {
	_, service, _ := setup(t)
	ctx := context.Background()
	userID := uuid.New()

	cases := []struct {
		name       string
		completion progress.Completion
	}{
		{"level not in the course", completion("c9l9")},
		{"draft edition", func() progress.Completion {
			c := completion("c1l1")
			c.EditionID = "typing-draft"
			return c
		}()},
		{"unknown edition", func() progress.Completion {
			c := completion("c1l1")
			c.EditionID = "no-such-edition"
			return c
		}()},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := service.Record(ctx, userID, tc.completion); !apperr.IsKind(err, apperr.KindValidation) {
				t.Fatalf("err = %v, want a validation error", err)
			}
		})
	}

	snapshot, err := service.Snapshot(ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshot.Levels) != 0 {
		t.Fatalf("rejected writes stored levels: %+v", snapshot.Levels)
	}
}

func TestImportSemantics(t *testing.T) {
	store, service, _ := setup(t)
	ctx := context.Background()
	userID := uuid.New()
	levels := []progress.ImportLevel{
		{Key: "c1l1", Stars: 1, WPM: 20},
		{Key: "c1l2", Stars: 2, WPM: 25},
	}
	totals := progress.DeviceTotals{
		Lessons: 10,
		Seconds: 900,
		BestWPM: 30,
		ActivityDates: []time.Time{
			time.Date(2026, 12, 13, 15, 30, 0, 0, time.UTC),
			time.Date(2026, 12, 14, 8, 0, 0, 0, time.UTC),
		},
	}
	if err := service.Import(ctx, userID, levels, totals); err != nil {
		t.Fatalf("import: %v", err)
	}

	imported, err := store.ProgressLevels(ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	if len(imported) != 2 {
		t.Fatalf("imported levels = %+v, want 2", imported)
	}
	for _, level := range imported {
		if level.Clears != 1 || level.Seconds != 0 {
			t.Fatalf("imported level = %+v, want clears=1 seconds=0", level)
		}
	}

	carried, err := store.ProgressTotals(ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	if carried.ExtraLessons != 8 || carried.ExtraSeconds != 900 || carried.BestWPM != 30 {
		t.Fatalf("carried = %+v, want 8 extra lessons, 900 extra seconds, best 30", carried)
	}

	days, err := store.ActivityDays(ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 2 || !days[0].Equal(time.Date(2026, 12, 13, 0, 0, 0, 0, time.UTC)) || !days[1].Equal(time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("activity days = %v, want 2026-12-13 and 2026-12-14 at UTC midnight", days)
	}

	// Activity dates feed the streak only; the daily rollup is not
	// fabricated from them.
	daily, err := store.ProgressOnDay(ctx, userID, time.Date(2026, 12, 13, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if daily.Lessons != 0 || daily.XP != 0 || daily.Seconds != 0 {
		t.Fatalf("daily = %+v, want zeros after an import", daily)
	}

	// Re-importing the same batch changes nothing.
	if err := service.Import(ctx, userID, levels, totals); err != nil {
		t.Fatalf("re-import: %v", err)
	}
	carried, err = store.ProgressTotals(ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	if carried.ExtraLessons != 8 || carried.ExtraSeconds != 900 {
		t.Fatalf("carried after re-import = %+v, want unchanged 8/900", carried)
	}

	// A stronger import raises stars and WPM but never clears or seconds.
	stronger := []progress.ImportLevel{{Key: "c1l1", Stars: 3, WPM: 40}}
	if err := service.Import(ctx, userID, stronger, totals); err != nil {
		t.Fatalf("stronger import: %v", err)
	}
	after, err := store.ProgressLevels(ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	for _, level := range after {
		if level.Key == "c1l1" && (level.Stars != 3 || level.BestWPM != 40 || level.Clears != 1) {
			t.Fatalf("c1l1 after stronger import = %+v, want 3 stars, 40 WPM, 1 clear", level)
		}
	}
}

func TestCourseRecordSeparatesCarriedTotalsAndWeek(t *testing.T) {
	store, service, _ := setup(t)
	ctx := context.Background()
	id := uuid.New()
	monday := time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)
	levels := []progress.ImportLevel{{Key: "c1l1", Stars: 2, WPM: 51}}
	if err := service.Import(ctx, id, levels, progress.DeviceTotals{Lessons: 8, BestWPM: 81}); err != nil {
		t.Fatal(err)
	}
	for _, at := range []time.Time{monday, monday.AddDate(0, 0, 7)} {
		if _, err := store.RecordProgress(ctx, id, completion("c1l2"), at); err != nil {
			t.Fatal(err)
		}
	}
	got, err := service.CourseRecord(ctx, id, monday, progress.OwnerView)
	want := progress.CourseRecord{
		LevelsCleared: 2, Stars: 4, Lessons: 10, XP: 2 * progress.XPPerLevel, BestWPM: 81,
		Week: progress.WeekStats{Lessons: 1, XP: progress.XPPerLevel, BestWPM: 30},
	}
	if err != nil || got != want {
		t.Fatalf("course record = %+v, %v, want %+v", got, err, want)
	}
}

func TestDailyRollupAndActivityDays(t *testing.T) {
	store, _, _ := setup(t)
	ctx := context.Background()
	userID := uuid.New()
	at := time.Date(2026, 12, 14, 10, 30, 0, 0, time.UTC)

	result, err := store.RecordProgress(ctx, userID, completion("c1l2"), at)
	if err != nil {
		t.Fatalf("record: %v", err)
	}
	if !result.FirstClear || result.XPAwarded != progress.XPPerLevel {
		t.Fatalf("result = %+v, want first clear with %d XP", result, progress.XPPerLevel)
	}

	daily, err := store.ProgressOnDay(ctx, userID, time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if daily.Lessons != 1 || daily.Seconds != 45 || daily.XP != progress.XPPerLevel || daily.BestWPM != 30 {
		t.Fatalf("daily = %+v, want 1 lesson, 45s, %d XP, best 30", daily, progress.XPPerLevel)
	}

	days, err := store.ActivityDays(ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 1 || !days[0].Equal(time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("activity days = %v, want [2026-12-14]", days)
	}
}

func TestDailyLeaderboardOrderingAndDay(t *testing.T) {
	store, _, pool := setup(t)
	ctx := context.Background()
	day := time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC)
	previous := day.AddDate(0, 0, -1)

	first := uuid.MustParse("00000000-0000-0000-0000-000000000001")
	second := uuid.MustParse("00000000-0000-0000-0000-000000000002")
	third := uuid.MustParse("00000000-0000-0000-0000-000000000003")
	fourth := uuid.MustParse("00000000-0000-0000-0000-000000000004")

	seed := []struct {
		user    uuid.UUID
		day     time.Time
		lessons int
		xp      int
		wpm     int
	}{
		{first, day, 2, 40, 50},
		{second, day, 3, 20, 40},
		{third, day, 2, 20, 60},
		{fourth, day, 2, 40, 50},
		{first, previous, 99, 999, 99},
	}
	for _, row := range seed {
		if _, err := pool.Exec(ctx, `
			UPSERT INTO progress_daily (user_id, day, lessons, seconds, xp, best_wpm)
			VALUES ($1, $2::date, $3, 0, $4, $5)
		`, row.user, row.day.Format(time.DateOnly), row.lessons, row.xp, row.wpm); err != nil {
			t.Fatalf("seed %v: %v", row.user, err)
		}
	}

	entries, err := store.DailyLeaderboard(ctx, day, 10, nil, nil)
	if err != nil {
		t.Fatalf("DailyLeaderboard: %v", err)
	}
	if len(entries) != 4 {
		t.Fatalf("entries = %+v, want 4 for the requested day only", entries)
	}
	want := []uuid.UUID{second, third, first, fourth}
	for i, row := range entries {
		if row.UserID != want[i] {
			t.Fatalf("entries[%d] = %+v, want user %v", i, row, want[i])
		}
	}
	if entries[0].Lessons != 3 || entries[1].BestWPM != 60 || entries[2].XP != 40 || entries[3].BestWPM != 50 {
		t.Fatalf("entries scores = %+v", entries)
	}

	limited, err := store.DailyLeaderboard(ctx, day, 2, nil, nil)
	if err != nil {
		t.Fatalf("limited DailyLeaderboard: %v", err)
	}
	if len(limited) != 2 || limited[0].UserID != second || limited[1].UserID != third {
		t.Fatalf("limited entries = %+v, want second and third", limited)
	}

	for i := range entries {
		page, err := store.DailyLeaderboard(ctx, day, 1, &entries[i], nil)
		if err != nil {
			t.Fatal(err)
		}
		if i+1 == len(entries) {
			if len(page) != 0 {
				t.Fatalf("past final cursor: %+v", page)
			}
		} else if len(page) != 1 || page[0] != entries[i+1] {
			t.Fatalf("cursor after %d: %+v", i, page)
		}
	}
	empty, err := store.DailyLeaderboard(ctx, day, 0, nil, nil)
	if err != nil || len(empty) != 0 {
		t.Fatalf("zero-limit entries = %+v, err = %v", empty, err)
	}
}

func TestCourseReads(t *testing.T) {
	store, _, _ := setup(t)
	ctx := context.Background()

	edition, err := store.CurrentEdition(ctx)
	if err != nil {
		t.Fatalf("current edition: %v", err)
	}
	if edition.ID != "typing-v4" || len(edition.Chapters) != 1 || len(edition.Chapters[0].Levels) != 2 {
		t.Fatalf("edition = %+v, want typing-v4 with one chapter of two levels", edition)
	}
	if edition.Chapters[0].Levels[0].Key != "c1l1" || edition.Chapters[0].Levels[0].MinWPM != 14 {
		t.Fatalf("first level = %+v, want c1l1 at 14 WPM", edition.Chapters[0].Levels[0])
	}

	detail, err := store.Lesson(ctx, "", "c1l2")
	if err != nil {
		t.Fatalf("lesson: %v", err)
	}
	if detail.ChapterIndex != 0 || detail.LevelIndex != 1 || detail.MinWPM != 15 || detail.CaseSensitive {
		t.Fatalf("lesson = %+v, want chapter 0 level 1 at 15 WPM case-insensitive", detail)
	}

	if _, err := store.Lesson(ctx, "", "c9l9"); !apperr.IsKind(err, apperr.KindNotFound) {
		t.Fatalf("unknown level err = %v, want not found", err)
	}
	if _, err := store.Lesson(ctx, "typing-draft", "c1l1"); !apperr.IsKind(err, apperr.KindNotFound) {
		t.Fatalf("draft lesson err = %v, want not found", err)
	}
}

func TestAccountCopyRoundTrip(t *testing.T) {
	store, _, _ := setup(t)
	ctx := context.Background()
	userID := uuid.New()
	at := time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC)
	account := progress.StoredAccount{
		Levels: []progress.Level{
			{Key: "c1l1", Stars: 3, BestWPM: 41, Clears: 4, Seconds: 180,
				FirstClearedAt: time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC),
				UpdatedAt:      time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC)},
			{Key: "c1l2", Stars: 1, BestWPM: 22, Clears: 1, Seconds: 95,
				FirstClearedAt: time.Date(2026, 12, 11, 9, 0, 0, 0, time.UTC),
				UpdatedAt:      time.Date(2026, 12, 11, 9, 0, 0, 0, time.UTC)},
		},
		Totals: progress.Totals{ExtraLessons: 2, ExtraSeconds: 300, BestWPM: 55},
		Daily: []progress.StoredDaily{
			{Day: time.Date(2026, 12, 10, 0, 0, 0, 0, time.UTC), Lessons: 3, Seconds: 200, XP: 40, BestWPM: 41},
			{Day: time.Date(2026, 12, 11, 0, 0, 0, 0, time.UTC), Lessons: 2, Seconds: 150, XP: 20, BestWPM: 30},
		},
	}

	if err := store.StoreAccountCopy(ctx, userID, account, at); err != nil {
		t.Fatalf("copy: %v", err)
	}
	// A second run writes the same values and must not add to any counter.
	later := at.Add(time.Hour)
	if err := store.StoreAccountCopy(ctx, userID, account, later); err != nil {
		t.Fatalf("copy again: %v", err)
	}

	copied, err := store.StoredAccount(ctx, userID)
	if err != nil {
		t.Fatalf("read back: %v", err)
	}
	want := progress.Summarize(account.Levels, account.Totals)
	got := progress.Summarize(copied.Levels, copied.Totals)
	if !progress.SummariesEqual(want, got) {
		t.Fatalf("summaries differ: want %+v, got %+v", want, got)
	}
	if len(copied.Levels) != 2 || len(copied.Daily) != 2 {
		t.Fatalf("copied = %+v, want 2 levels and 2 daily rows", copied)
	}
	level := copied.Levels[0]
	if level.Key != "c1l1" || level.Clears != 4 || level.Seconds != 180 || level.Stars != 3 || level.BestWPM != 41 {
		t.Fatalf("c1l1 copied as %+v, want exact values", level)
	}
	if !level.FirstClearedAt.Equal(time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)) {
		t.Fatalf("first cleared = %v, want the source timestamp", level.FirstClearedAt)
	}
	if copied.Totals != account.Totals {
		t.Fatalf("carried totals = %+v, want %+v", copied.Totals, account.Totals)
	}
	if copied.Daily[0].Lessons != 3 || copied.Daily[1].XP != 20 {
		t.Fatalf("daily copied as %+v, want exact slices", copied.Daily)
	}
	days, err := store.ActivityDays(ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 2 {
		t.Fatalf("activity days = %v, want the two copied days", days)
	}

	// An unknown level fails the whole copy and writes nothing.
	other := uuid.New()
	bad := progress.StoredAccount{Levels: []progress.Level{{Key: "c9l9", Stars: 3, BestWPM: 40, Clears: 1}}}
	if err := store.StoreAccountCopy(ctx, other, bad, at); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("unknown level copy err = %v, want a validation error", err)
	}
	stored, err := store.StoredAccount(ctx, other)
	if err != nil {
		t.Fatal(err)
	}
	if len(stored.Levels) != 0 {
		t.Fatalf("failed copy stored levels: %+v", stored.Levels)
	}
}

// TestFollowerReadDrill is the Stage 5 acceptance drill on a single node:
// after a completion commits, the strong read sees it at once, and the
// bounded-stale public read sees it no later than the bound. On one node
// both read the leaseholder, so immediate equality is expected; the
// staleness window itself needs a multi-node cluster (Stage 0 note).
func TestFollowerReadDrill(t *testing.T) {
	store, service, _ := setup(t)
	ctx := context.Background()
	userID := uuid.New()

	if _, err := service.Record(ctx, userID, completion("c1l1")); err != nil {
		t.Fatalf("record completion: %v", err)
	}

	strong, err := store.ProgressLevels(ctx, userID)
	if err != nil {
		t.Fatalf("strong read: %v", err)
	}
	if len(strong) != 1 || strong[0].Key != "c1l1" {
		t.Fatalf("strong read = %+v, want the new c1l1 row at once", strong)
	}

	// Within the bound the public read may lag: it runs as of five seconds
	// ago, so a row committed just now is absent. That is the documented
	// behaviour, not an error. After the bound it must show the row.
	now := time.Now().UTC()
	monday := now.AddDate(0, 0, -(int(now.Weekday())+6)%7)
	own, err := service.CourseRecord(ctx, userID, monday, progress.OwnerView)
	if err != nil || own.LevelsCleared != 1 || own.XP != progress.XPPerLevel || own.Week.Lessons != 1 {
		t.Fatalf("owner record = %+v, %v", own, err)
	}
	public, err := service.CourseRecord(ctx, userID, monday, progress.PublicView)
	if err != nil || (public != (progress.CourseRecord{}) && public != own) {
		t.Fatalf("mixed or invalid public record = %+v, %v", public, err)
	}

	time.Sleep(6 * time.Second)
	public, err = service.CourseRecord(ctx, userID, monday, progress.PublicView)
	if err != nil || public != own {
		t.Fatalf("public record after follower bound = %+v, %v, want %+v", public, err, own)
	}

	if _, err := store.CurrentEdition(ctx); err != nil {
		t.Fatalf("course follower read: %v", err)
	}
	if _, err := store.Lesson(ctx, "", "c1l1"); err != nil {
		t.Fatalf("lesson follower read: %v", err)
	}
}

func TestDailyScoreDoesNotIncludeLaterDays(t *testing.T) {
	store, service, _ := setup(t)
	ctx := context.Background()
	id := uuid.New()
	day := time.Date(2026, 12, 31, 23, 59, 59, 0, time.UTC)
	if _, err := store.RecordProgress(ctx, id, completion("c1l1"), day); err != nil {
		t.Fatal(err)
	}
	second := completion("c1l2")
	second.WPM = 81
	if _, err := store.RecordProgress(ctx, id, second, day.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	got, err := service.DailyTotalsForUser(ctx, id, day)
	if err != nil {
		t.Fatal(err)
	}
	if got != (progress.DailyTotals{Lessons: 1, XP: 20, BestWPM: 30, Seconds: 45}) {
		t.Fatalf("score before midnight includes the next day: %+v", got)
	}
	empty, err := service.DailyTotalsForUser(ctx, id, day.AddDate(0, 0, -1))
	if err != nil || empty != (progress.DailyTotals{}) {
		t.Fatalf("inactive day: %+v, %v", empty, err)
	}
}
