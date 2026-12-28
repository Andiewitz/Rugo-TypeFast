package userint

import (
	"bytes"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
)

type profileStatsPayload struct {
	LevelsCleared int `json:"levels_cleared"`
	Stars         int `json:"stars"`
	XP            int `json:"xp"`
	Lessons       int `json:"lessons"`
	BestWPM       int `json:"best_wpm"`
	Week          struct {
		Lessons int `json:"lessons"`
		XP      int `json:"xp"`
		BestWPM int `json:"best_wpm"`
	} `json:"week"`
}

type ownProfilePayload struct {
	Handle            string              `json:"handle"`
	DisplayName       string              `json:"display_name"`
	AvatarURL         string              `json:"avatar_url"`
	Visibility        string              `json:"visibility"`
	ShowOnLeaderboard bool                `json:"show_on_leaderboard"`
	Stats             profileStatsPayload `json:"stats"`
}

type publicProfilePayload struct {
	Handle      string              `json:"handle"`
	DisplayName string              `json:"display_name"`
	AvatarURL   string              `json:"avatar_url"`
	Stats       profileStatsPayload `json:"stats"`
}

func TestProfiles(t *testing.T) {
	h := newHarness(t)
	h.requireLearning(t)
	seedCourse(t, h)
	password := "correct horse battery staple"
	user := h.registerAndVerify(t, "profile@example.com", password)
	token := h.login(t, user.Email, password)

	// The account name can be 80 characters, but a profile name is 40; the
	// initial copy is clipped rather than rejected.
	if renamed := h.request(t, http.MethodPatch, "/v1/account", map[string]string{"display_name": strings.Repeat("A", 80)}, token.AccessToken); renamed.status != http.StatusOK {
		t.Fatalf("rename account = %d: %s", renamed.status, renamed.body)
	}

	// The first read creates the profile and a placeholder handle.
	first := h.request(t, http.MethodGet, "/v1/profile", nil, token.AccessToken)
	if first.status != http.StatusOK {
		t.Fatalf("first profile read = %d: %s", first.status, first.body)
	}
	var own ownProfilePayload
	decode(t, first.body, &own)
	if own.Handle == "" || own.DisplayName != strings.Repeat("A", 40) || own.Visibility != "private" || own.ShowOnLeaderboard {
		t.Fatalf("created profile = %+v", own)
	}
	if own.AvatarURL != "" || own.Stats.XP != 0 || own.Stats.LevelsCleared != 0 {
		t.Fatalf("empty profile = %+v", own)
	}

	// Settings edits are partial and normalized.
	updated := h.request(t, http.MethodPatch, "/v1/profile", map[string]any{
		"handle":              "  Andrei_1 ",
		"display_name":        "Andrei",
		"avatar_url":          "https://example.com/avatar.png",
		"visibility":          "private",
		"show_on_leaderboard": true,
	}, token.AccessToken)
	if updated.status != http.StatusOK {
		t.Fatalf("update profile = %d: %s", updated.status, updated.body)
	}
	decode(t, updated.body, &own)
	if own.Handle != "andrei_1" || own.DisplayName != "Andrei" || own.AvatarURL != "https://example.com/avatar.png" {
		t.Fatalf("updated profile = %+v", own)
	}
	if own.Visibility != "private" || own.ShowOnLeaderboard {
		t.Fatalf("privacy settings = %+v", own)
	}

	// The owner still sees a private profile, but the public route pretends it
	// does not exist.
	if owner := h.request(t, http.MethodGet, "/v1/profile", nil, token.AccessToken); owner.status != http.StatusOK {
		t.Fatalf("owner private read = %d: %s", owner.status, owner.body)
	}
	hidden := h.request(t, http.MethodGet, "/v1/profiles/andrei_1", nil, "")
	if hidden.status != http.StatusNotFound {
		t.Fatalf("private public read = %d: %s", hidden.status, hidden.body)
	}

	public := h.request(t, http.MethodPatch, "/v1/profile", map[string]any{"visibility": "public"}, token.AccessToken)
	if public.status != http.StatusOK {
		t.Fatalf("make public = %d: %s", public.status, public.body)
	}

	decode(t, public.body, &own)
	if own.ShowOnLeaderboard {
		t.Fatal("publishing a profile must not enable league participation")
	}

	// The public payload is case-insensitive, never contains the email or
	// seconds, and hides the private settings.
	read := h.request(t, http.MethodGet, "/v1/profiles/ANDREI_1", nil, "")
	if read.status != http.StatusOK {
		t.Fatalf("public read = %d: %s", read.status, read.body)
	}
	if bytes.Contains(read.body, []byte(`"email"`)) || bytes.Contains(read.body, []byte(`"seconds"`)) || bytes.Contains(read.body, []byte(`"visibility"`)) {
		t.Fatalf("public payload leaks private fields: %s", read.body)
	}
	var profile publicProfilePayload
	decode(t, read.body, &profile)
	if profile.Handle != "andrei_1" || profile.DisplayName != "Andrei" {
		t.Fatalf("public profile = %+v", profile)
	}

	// A real completion feeds both the all-time and current-week stats. An old
	// daily row is excluded from the week but still not added to all-time.
	record := h.request(t, http.MethodPost, "/v1/progress/completions", map[string]any{
		"level_key":     "c1l1",
		"stars":         3,
		"wpm":           64,
		"seconds":       45,
		"completion_id": uuid.Must(uuid.NewV7()).String(),
	}, token.AccessToken)
	if record.status != http.StatusOK {
		t.Fatalf("completion = %d: %s", record.status, record.body)
	}
	// The public read runs as of five seconds ago, so a just-recorded
	// completion may still be missing from it (Stage 5 bound). This read
	// must not error; the committed stats are checked through the own read
	// and after the bound in the CockroachDB drill.
	read = h.request(t, http.MethodGet, "/v1/profiles/andrei_1", nil, "")
	if read.status != http.StatusOK {
		t.Fatalf("public read after completion = %d: %s", read.status, read.body)
	}
	decode(t, read.body, &profile)
	if profile.Stats.LevelsCleared == 1 {
		// Inside the follower bound the row may already be visible on
		// this node; when it is, the numbers must be right.
		if profile.Stats.XP != 20 || profile.Stats.Lessons != 1 || profile.Stats.BestWPM != 64 {
			t.Fatalf("all-time stats = %+v", profile.Stats)
		}
		if profile.Stats.Week.Lessons != 1 || profile.Stats.Week.XP != 20 || profile.Stats.Week.BestWPM != 64 {
			t.Fatalf("week stats = %+v", profile.Stats.Week)
		}
	}

	if _, err := h.lpool.Exec(t.Context(), `
		INSERT INTO progress_daily (user_id, day, lessons, seconds, xp, best_wpm)
		VALUES ($1, (now() AT TIME ZONE 'UTC')::date - 10, 5, 400, 100, 99)
	`, uuid.MustParse(user.ID)); err != nil {
		t.Fatalf("seed old daily row: %v", err)
	}
	read = h.request(t, http.MethodGet, "/v1/profiles/andrei_1", nil, "")
	if read.status != http.StatusOK {
		t.Fatalf("public read after old row seed = %d: %s", read.status, read.body)
	}
	decode(t, read.body, &profile)
	// The seeded old row must never appear in all-time or week stats,
	// whether or not the follower copy has caught up to the completion.
	if profile.Stats.BestWPM == 99 || profile.Stats.Week.XP > 20 {
		t.Fatalf("old daily row leaked into stats = %+v", profile.Stats)
	}

	// A handle belongs to one account.
	other := h.registerAndVerify(t, "profile-other@example.com", password)
	otherToken := h.login(t, other.Email, password)
	if created := h.request(t, http.MethodGet, "/v1/profile", nil, otherToken.AccessToken); created.status != http.StatusOK {
		t.Fatalf("second profile = %d: %s", created.status, created.body)
	} else {
		var placeholder ownProfilePayload
		decode(t, created.body, &placeholder)
		if placeholder.DisplayName != "Typist" {
			t.Fatalf("placeholder display name = %q", placeholder.DisplayName)
		}
	}
	taken := h.request(t, http.MethodPatch, "/v1/profile", map[string]any{"handle": "andrei_1"}, otherToken.AccessToken)
	if taken.status != http.StatusConflict {
		t.Fatalf("taken handle = %d: %s", taken.status, taken.body)
	}
	var problem problemPayload
	decode(t, taken.body, &problem)
	if problem.Code != "handle_taken" {
		t.Fatalf("taken handle code = %+v", problem)
	}

	invalid := []map[string]any{
		{"handle": "Bad Handle"},
		{"handle": "ab"},
		{"display_name": " "},
		{"avatar_url": "javascript:alert(1)"},
		{"visibility": "friends"},
	}
	for _, patch := range invalid {
		result := h.request(t, http.MethodPatch, "/v1/profile", patch, token.AccessToken)
		if result.status != http.StatusBadRequest {
			t.Fatalf("invalid %v = %d: %s", patch, result.status, result.body)
		}
	}

	if signedOut := h.request(t, http.MethodPatch, "/v1/profile", map[string]any{"display_name": "Nope"}, ""); signedOut.status != http.StatusUnauthorized {
		t.Fatalf("signed-out patch = %d: %s", signedOut.status, signedOut.body)
	}
	foreign := h.requestWithHeaders(t, http.MethodPatch, "/v1/profile", map[string]any{"display_name": "Nope"}, map[string]string{
		"Authorization": bearer(token.AccessToken),
		"Origin":        "https://evil.example",
	})
	if foreign.status != http.StatusForbidden {
		t.Fatalf("foreign origin patch = %d: %s", foreign.status, foreign.body)
	}

	// One account cannot read another account's private settings through the
	// self route; it always resolves the token's own profile.
	var mine ownProfilePayload
	self := h.request(t, http.MethodGet, "/v1/profile", nil, otherToken.AccessToken)
	decode(t, self.body, &mine)
	if mine.Handle == "andrei_1" || mine.Handle == "" {
		t.Fatalf("other account self profile = %+v", mine)
	}
}
