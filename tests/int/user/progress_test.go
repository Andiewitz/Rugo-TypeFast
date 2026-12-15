package userint

import (
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
)

type progressPayload struct {
	Summary struct {
		LevelsCleared int `json:"levels_cleared"`
		Stars         int `json:"stars"`
		XP            int `json:"xp"`
		BestWPM       int `json:"best_wpm"`
		Lessons       int `json:"lessons"`
		Seconds       int `json:"seconds"`
	} `json:"summary"`
	Levels []struct {
		Key     string `json:"key"`
		Stars   int    `json:"stars"`
		BestWPM int    `json:"best_wpm"`
		Clears  int    `json:"clears"`
		Seconds int    `json:"seconds"`
	} `json:"levels"`
}

func TestProgressImport(t *testing.T) {
	h := newHarness(t)
	h.requireLearning(t)
	seedCourse(t, h)
	password := "correct horse battery staple"
	user := h.registerAndVerify(t, "backfill@example.com", password)
	token := h.login(t, user.Email, password)

	// The device cleared two levels but played seven lessons and spent five
	// minutes; the difference is carried, not invented on a level.
	imported := h.request(t, http.MethodPut, "/v1/progress", map[string]any{
		"levels": []map[string]any{
			{"key": "c1l1", "stars": 2, "best_wpm": 0},
			{"key": "c1l2", "stars": 1, "best_wpm": 0},
			{"key": "c1l1", "stars": 3, "best_wpm": 0},
		},
		"totals": map[string]any{"lessons": 7, "seconds": 300, "best_wpm": 50},
	}, token.AccessToken)
	if imported.status != http.StatusNoContent {
		t.Fatalf("import status = %d: %s", imported.status, imported.body)
	}

	get := h.request(t, http.MethodGet, "/v1/progress", nil, token.AccessToken)
	if get.status != http.StatusOK {
		t.Fatalf("progress status = %d: %s", get.status, get.body)
	}
	var body progressPayload
	decode(t, get.body, &body)
	if len(body.Levels) != 2 {
		t.Fatalf("levels = %+v", body.Levels)
	}
	if body.Levels[0].Key != "c1l1" || body.Levels[0].Stars != 3 || body.Levels[0].Clears != 1 || body.Levels[0].Seconds != 0 {
		t.Fatalf("first level = %+v", body.Levels[0])
	}
	if body.Summary.XP != 40 || body.Summary.Lessons != 7 || body.Summary.Seconds != 300 || body.Summary.BestWPM != 50 {
		t.Fatalf("summary = %+v", body.Summary)
	}

	// Importing again must not count the levels a second time.
	again := h.request(t, http.MethodPut, "/v1/progress", map[string]any{
		"levels": []map[string]any{
			{"key": "c1l1", "stars": 1, "best_wpm": 0},
			{"key": "c1l2", "stars": 1, "best_wpm": 0},
		},
		"totals": map[string]any{"lessons": 6, "seconds": 200, "best_wpm": 40},
	}, token.AccessToken)
	if again.status != http.StatusNoContent {
		t.Fatalf("second import status = %d: %s", again.status, again.body)
	}
	get = h.request(t, http.MethodGet, "/v1/progress", nil, token.AccessToken)
	decode(t, get.body, &body)
	if body.Levels[0].Clears != 1 || body.Levels[0].Stars != 3 || body.Summary.Lessons != 7 || body.Summary.Seconds != 300 || body.Summary.BestWPM != 50 {
		t.Fatalf("re-import changed totals: %+v / %+v", body.Levels[0], body.Summary)
	}

	// A real completion after the backfill adds to the carried totals.
	record := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "c1l1",
		"stars":         3,
		"wpm":           40,
		"seconds":       45,
		"completion_id": uuid.Must(uuid.NewV7()).String(),
	}, token.AccessToken)
	if record.status != http.StatusOK {
		t.Fatalf("record status = %d: %s", record.status, record.body)
	}
	var recordResult struct {
		Level struct {
			Key   string `json:"key"`
			Stars int    `json:"stars"`
		} `json:"level"`
		FirstClear bool `json:"first_clear"`
		XPAwarded  int  `json:"xp_awarded"`
	}
	decode(t, record.body, &recordResult)
	// The level was imported, so this completion is not the account's first
	// clear of it and pays no XP; the summary still counts the level once.
	if recordResult.FirstClear || recordResult.XPAwarded != 0 || recordResult.Level.Key != "c1l1" {
		t.Fatalf("completion result = %+v, want no first clear after import", recordResult)
	}
	get = h.request(t, http.MethodGet, "/v1/progress", nil, token.AccessToken)
	decode(t, get.body, &body)
	if body.Levels[0].Clears != 2 || body.Levels[0].Seconds != 45 || body.Summary.Lessons != 8 || body.Summary.Seconds != 345 {
		t.Fatalf("after completion: %+v / %+v", body.Levels[0], body.Summary)
	}

	// Totals alone are valid: a device with no new levels can still raise them.
	totalsOnly := h.request(t, http.MethodPut, "/v1/progress", map[string]any{
		"levels": []any{},
		"totals": map[string]any{"lessons": 12, "seconds": 500, "best_wpm": 60},
	}, token.AccessToken)
	if totalsOnly.status != http.StatusNoContent {
		t.Fatalf("totals-only status = %d: %s", totalsOnly.status, totalsOnly.body)
	}
	get = h.request(t, http.MethodGet, "/v1/progress", nil, token.AccessToken)
	decode(t, get.body, &body)
	if body.Summary.Lessons != 12 || body.Summary.Seconds != 500 || body.Summary.BestWPM != 60 {
		t.Fatalf("totals-only summary = %+v", body.Summary)
	}

	badStars := h.request(t, http.MethodPut, "/v1/progress", map[string]any{
		"levels": []map[string]any{{"key": "c1l1", "stars": 9, "best_wpm": 0}},
	}, token.AccessToken)
	if badStars.status != http.StatusBadRequest {
		t.Fatalf("bad stars status = %d: %s", badStars.status, badStars.body)
	}

	signedOut := h.request(t, http.MethodPut, "/v1/progress", map[string]any{
		"levels": []map[string]any{{"key": "c1l1", "stars": 1, "best_wpm": 0}},
	}, "")
	if signedOut.status != http.StatusUnauthorized {
		t.Fatalf("signed-out import status = %d: %s", signedOut.status, signedOut.body)
	}
}

func TestProgressDailyRollup(t *testing.T) {
	h := newHarness(t)
	h.requireLearning(t)
	seedCourse(t, h)
	password := "correct horse battery staple"
	user := h.registerAndVerify(t, "rollup@example.com", password)
	token := h.login(t, user.Email, password)

	completionID := uuid.Must(uuid.NewV7()).String()
	first := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "c1l1",
		"stars":         3,
		"wpm":           31,
		"seconds":       60,
		"completion_id": completionID,
	}, token.AccessToken)
	if first.status != http.StatusOK {
		t.Fatalf("first completion = %d: %s", first.status, first.body)
	}

	// A replay keeps the stars and WPM maxima but must not add a second lesson,
	// second of practice, or first-clear XP to the day.
	replay := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "c1l1",
		"stars":         1,
		"wpm":           99,
		"seconds":       60,
		"completion_id": completionID,
	}, token.AccessToken)
	if replay.status != http.StatusOK {
		t.Fatalf("replay completion = %d: %s", replay.status, replay.body)
	}
	var replayResult struct {
		FirstClear bool `json:"first_clear"`
		XPAwarded  int  `json:"xp_awarded"`
	}
	decode(t, replay.body, &replayResult)
	if replayResult.FirstClear || replayResult.XPAwarded != 0 {
		t.Fatalf("replay result = %+v, want no first clear and no XP", replayResult)
	}

	second := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "c1l1",
		"stars":         2,
		"wpm":           44,
		"seconds":       30,
		"completion_id": uuid.Must(uuid.NewV7()).String(),
	}, token.AccessToken)
	if second.status != http.StatusOK {
		t.Fatalf("second completion = %d: %s", second.status, second.body)
	}

	var day time.Time
	var lessons, seconds, xp, bestWPM int
	if err := h.lpool.QueryRow(t.Context(), `
		SELECT day, lessons, seconds, xp, best_wpm
		FROM progress_daily
		WHERE user_id = $1
	`, uuid.MustParse(user.ID)).Scan(&day, &lessons, &seconds, &xp, &bestWPM); err != nil {
		t.Fatalf("read daily rollup: %v", err)
	}

	today := time.Now().UTC().Format(time.DateOnly)
	yesterday := time.Now().UTC().Add(-24 * time.Hour).Format(time.DateOnly)
	if got := day.Format(time.DateOnly); got != today && got != yesterday {
		t.Fatalf("day = %s, want %s or %s", got, today, yesterday)
	}
	if lessons != 2 || seconds != 90 || xp != 20 || bestWPM != 44 {
		t.Fatalf("daily rollup = lessons %d, seconds %d, xp %d, best %d", lessons, seconds, xp, bestWPM)
	}

	// A row from an earlier UTC day is its own bucket; today's write must add
	// to today instead of replacing or merging into yesterday.
	previousDay := time.Now().UTC().AddDate(0, 0, -1)
	if _, err := h.lpool.Exec(t.Context(), `
		INSERT INTO progress_daily (user_id, day, lessons, seconds, xp, best_wpm)
		VALUES ($1, $2, 7, 400, 140, 55)
	`, uuid.MustParse(user.ID), previousDay.Format(time.DateOnly)); err != nil {
		t.Fatalf("seed previous day: %v", err)
	}

	newLevel := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "c1l2",
		"stars":         3,
		"wpm":           50,
		"seconds":       20,
		"completion_id": uuid.Must(uuid.NewV7()).String(),
	}, token.AccessToken)
	if newLevel.status != http.StatusOK {
		t.Fatalf("new level completion = %d: %s", newLevel.status, newLevel.body)
	}

	if err := h.lpool.QueryRow(t.Context(), `
		SELECT lessons, seconds, xp, best_wpm
		FROM progress_daily
		WHERE user_id = $1 AND day = $2::date
	`, uuid.MustParse(user.ID), previousDay.Format(time.DateOnly)).Scan(&lessons, &seconds, &xp, &bestWPM); err != nil {
		t.Fatalf("read previous day: %v", err)
	}
	if lessons != 7 || seconds != 400 || xp != 140 || bestWPM != 55 {
		t.Fatalf("previous day changed to lessons %d, seconds %d, xp %d, best %d", lessons, seconds, xp, bestWPM)
	}

	if err := h.lpool.QueryRow(t.Context(), `
		SELECT lessons, seconds, xp, best_wpm
		FROM progress_daily
		WHERE user_id = $1 AND day = $2::date
	`, uuid.MustParse(user.ID), today).Scan(&lessons, &seconds, &xp, &bestWPM); err != nil {
		t.Fatalf("read today: %v", err)
	}
	if lessons != 3 || seconds != 110 || xp != 40 || bestWPM != 50 {
		t.Fatalf("today's rollup = lessons %d, seconds %d, xp %d, best %d", lessons, seconds, xp, bestWPM)
	}

	// Backfill is history, not activity: importing levels and totals must not
	// put anything on today's board.
	other := h.registerAndVerify(t, "rollup-import@example.com", password)
	otherToken := h.login(t, other.Email, password)
	imported := h.request(t, http.MethodPut, "/v1/progress", map[string]any{
		"levels": []map[string]any{
			{"key": "c1l1", "stars": 2, "best_wpm": 0},
			{"key": "c1l2", "stars": 1, "best_wpm": 0},
		},
		"totals": map[string]any{"lessons": 5, "seconds": 200, "best_wpm": 45},
	}, otherToken.AccessToken)
	if imported.status != http.StatusNoContent {
		t.Fatalf("import = %d: %s", imported.status, imported.body)
	}
	var rows int
	if err := h.lpool.QueryRow(t.Context(), `SELECT count(*) FROM progress_daily WHERE user_id = $1`, uuid.MustParse(other.ID)).Scan(&rows); err != nil {
		t.Fatalf("count imported daily rows: %v", err)
	}
	if rows != 0 {
		t.Fatalf("import wrote %d daily rows", rows)
	}
}

func TestProgressRecording(t *testing.T) {
	h := newHarness(t)
	h.requireLearning(t)
	seedCourse(t, h)
	password := "correct horse battery staple"
	user := h.registerAndVerify(t, "progress@example.com", password)
	token := h.login(t, user.Email, password)

	empty := h.request(t, http.MethodGet, "/v1/progress", nil, token.AccessToken)
	if empty.status != http.StatusOK {
		t.Fatalf("empty progress status = %d: %s", empty.status, empty.body)
	}
	var emptyBody progressPayload
	decode(t, empty.body, &emptyBody)
	if len(emptyBody.Levels) != 0 || emptyBody.Summary.XP != 0 {
		t.Fatalf("empty progress = %+v", emptyBody)
	}

	completionID := uuid.Must(uuid.NewV7()).String()
	first := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "c1l1",
		"stars":         3,
		"wpm":           31,
		"seconds":       60,
		"completion_id": completionID,
	}, token.AccessToken)
	if first.status != http.StatusOK {
		t.Fatalf("record status = %d: %s", first.status, first.body)
	}

	// A retried request must not count the lesson twice.
	replay := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "c1l1",
		"stars":         1,
		"wpm":           20,
		"seconds":       60,
		"completion_id": completionID,
	}, token.AccessToken)
	if replay.status != http.StatusOK {
		t.Fatalf("replay status = %d: %s", replay.status, replay.body)
	}

	second := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "c1l1",
		"stars":         2,
		"wpm":           44,
		"seconds":       30,
		"completion_id": uuid.Must(uuid.NewV7()).String(),
	}, token.AccessToken)
	if second.status != http.StatusOK {
		t.Fatalf("second record status = %d: %s", second.status, second.body)
	}

	get := h.request(t, http.MethodGet, "/v1/progress", nil, token.AccessToken)
	if get.status != http.StatusOK {
		t.Fatalf("progress status = %d: %s", get.status, get.body)
	}
	var body progressPayload
	decode(t, get.body, &body)
	if len(body.Levels) != 1 {
		t.Fatalf("levels = %+v", body.Levels)
	}
	level := body.Levels[0]
	if level.Key != "c1l1" || level.Clears != 2 || level.Stars != 3 || level.BestWPM != 44 || level.Seconds != 90 {
		t.Fatalf("level = %+v", level)
	}
	if body.Summary.XP != 20 || body.Summary.Lessons != 2 || body.Summary.Stars != 3 || body.Summary.BestWPM != 44 {
		t.Fatalf("summary = %+v", body.Summary)
	}

	invalid := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "nope",
		"stars":         3,
		"wpm":           31,
		"seconds":       60,
		"completion_id": uuid.Must(uuid.NewV7()).String(),
	}, token.AccessToken)
	if invalid.status != http.StatusBadRequest {
		t.Fatalf("invalid key status = %d: %s", invalid.status, invalid.body)
	}

	signedOut := h.request(t, http.MethodGet, "/v1/progress", nil, "")
	if signedOut.status != http.StatusUnauthorized {
		t.Fatalf("signed-out status = %d: %s", signedOut.status, signedOut.body)
	}

	// One account's rows are invisible to another account.
	other := h.registerAndVerify(t, "other@example.com", password)
	otherToken := h.login(t, other.Email, password)
	isolated := h.request(t, http.MethodGet, "/v1/progress", nil, otherToken.AccessToken)
	var isolatedBody progressPayload
	decode(t, isolated.body, &isolatedBody)
	if len(isolatedBody.Levels) != 0 {
		t.Fatalf("other account saw %+v", isolatedBody.Levels)
	}
}

// seedCourse installs the published typing-v4 course the CockroachDB store
// validates completions and imports against. The harness truncates progress
// tables per test; the course rows are idempotent fixtures.
func seedCourse(t *testing.T, h *harness) {
	t.Helper()
	if _, err := h.lpool.Exec(t.Context(), `
		INSERT INTO course_editions (edition_id, course_version, title, status)
		VALUES ('typing-v4', 4, 'Fixture course', 'published')
		ON CONFLICT (edition_id) DO NOTHING;

		INSERT INTO chapters (edition_id, position, title, difficulty, case_sensitive, focus, tips)
		VALUES ('typing-v4', 1, 'Home row', 1, false, 'index fingers', '[]'::jsonb)
		ON CONFLICT (edition_id, position) DO NOTHING;

		INSERT INTO levels (edition_id, chapter_position, level_position, level_key, name, min_wpm, max_mistakes)
		VALUES ('typing-v4', 1, 1, 'c1l1', 'First keys', 14, 5),
		       ('typing-v4', 1, 2, 'c1l2', 'Next keys', 15, 5)
		ON CONFLICT (edition_id, level_key) DO NOTHING
	`); err != nil {
		t.Fatalf("seed course: %v", err)
	}
}
