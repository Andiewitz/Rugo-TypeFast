package userint

import (
	"net/http"
	"testing"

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

func TestProgressRecording(t *testing.T) {
	h := newHarness(t)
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
	if first.status != http.StatusNoContent {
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
	if replay.status != http.StatusNoContent {
		t.Fatalf("replay status = %d: %s", replay.status, replay.body)
	}

	second := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "c1l1",
		"stars":         2,
		"wpm":           44,
		"seconds":       30,
		"completion_id": uuid.Must(uuid.NewV7()).String(),
	}, token.AccessToken)
	if second.status != http.StatusNoContent {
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
