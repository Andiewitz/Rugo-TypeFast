package userint

import (
	"bytes"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
)

type leagueEntryPayload struct {
	Rank        int    `json:"rank"`
	Handle      string `json:"handle"`
	DisplayName string `json:"display_name"`
	AvatarURL   string `json:"avatar_url"`
	Lessons     int    `json:"lessons"`
	XP          int    `json:"xp"`
	BestWPM     int    `json:"best_wpm"`
}

type leagueMePayload struct {
	OptedIn     bool   `json:"opted_in"`
	Rank        int    `json:"rank"`
	Handle      string `json:"handle"`
	DisplayName string `json:"display_name"`
	AvatarURL   string `json:"avatar_url"`
	Lessons     int    `json:"lessons"`
	XP          int    `json:"xp"`
	BestWPM     int    `json:"best_wpm"`
}

type dailyLeaguePayload struct {
	Day      string               `json:"day"`
	ResetsAt time.Time            `json:"resets_at"`
	Entries  []leagueEntryPayload `json:"entries"`
	Me       leagueMePayload      `json:"me"`
}

func TestDailyLeague(t *testing.T) {
	h := newHarness(t)
	h.requireLearning(t)
	password := "correct horse battery staple"

	alice := h.registerAndVerify(t, "league-alice@example.com", password)
	bob := h.registerAndVerify(t, "league-bob@example.com", password)
	carol := h.registerAndVerify(t, "league-carol@example.com", password)
	aliceToken := h.login(t, alice.Email, password)
	bobToken := h.login(t, bob.Email, password)
	carolToken := h.login(t, carol.Email, password)

	// First reads create profiles; then set handles and privacy flags.
	for _, setup := range []struct {
		token string
		patch map[string]any
	}{
		{aliceToken.AccessToken, map[string]any{"handle": "league_alice", "display_name": "Alice", "visibility": "public", "show_on_leaderboard": true}},
		{bobToken.AccessToken, map[string]any{"handle": "league_bob", "visibility": "public", "show_on_leaderboard": false}},
		{carolToken.AccessToken, map[string]any{"handle": "league_carol", "visibility": "private"}},
	} {
		if created := h.request(t, http.MethodGet, "/v1/profile", nil, setup.token); created.status != http.StatusOK {
			t.Fatalf("create profile = %d: %s", created.status, created.body)
		}
		if updated := h.request(t, http.MethodPatch, "/v1/profile", setup.patch, setup.token); updated.status != http.StatusOK {
			t.Fatalf("update profile %v = %d: %s", setup.patch, updated.status, updated.body)
		}
	}

	now := time.Now().UTC()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	yesterday := today.AddDate(0, 0, -1)
	seed := []struct {
		user    string
		day     time.Time
		lessons int
		xp      int
		wpm     int
	}{
		{alice.ID, today, 2, 20, 48},
		{alice.ID, yesterday, 50, 999, 99},
		{bob.ID, today, 9, 180, 85},
		{carol.ID, today, 9, 180, 90},
	}
	for _, row := range seed {
		if _, err := h.lpool.Exec(t.Context(), `
			INSERT INTO progress_daily (user_id, day, lessons, seconds, xp, best_wpm)
			VALUES ($1, $2::date, $3, 60, $4, $5)
			ON CONFLICT (user_id, day) DO UPDATE SET
				lessons = EXCLUDED.lessons,
				xp = EXCLUDED.xp,
				best_wpm = EXCLUDED.best_wpm
		`, uuid.MustParse(row.user), row.day.Format(time.DateOnly), row.lessons, row.xp, row.wpm); err != nil {
			t.Fatalf("seed daily row: %v", err)
		}
	}

	// Enough daily rows without public identities to cross several page
	// boundaries. Tied scores also exercise the ascending UUID tie-breaker.
	if _, err := h.lpool.Exec(t.Context(), `
		INSERT INTO progress_daily (user_id, day, lessons, xp, best_wpm)
		SELECT gen_random_uuid(), $1::date, 15, 100, 60
		FROM generate_series(1, 520)
	`, today.Format(time.DateOnly)); err != nil {
		t.Fatalf("seed unlisted scores: %v", err)
	}

	// Signed-out callers cannot read the board.
	if signedOut := h.request(t, http.MethodGet, "/v1/leagues/daily", nil, ""); signedOut.status != http.StatusUnauthorized {
		t.Fatalf("signed-out league = %d: %s", signedOut.status, signedOut.body)
	}

	read := h.request(t, http.MethodGet, "/v1/leagues/daily", nil, aliceToken.AccessToken)
	if read.status != http.StatusOK {
		t.Fatalf("alice league = %d: %s", read.status, read.body)
	}
	if bytes.Contains(read.body, []byte(`"seconds"`)) || bytes.Contains(read.body, []byte(`"email"`)) {
		t.Fatalf("league payload leaks private fields: %s", read.body)
	}
	var board dailyLeaguePayload
	decode(t, read.body, &board)
	if board.Day != today.Format(time.DateOnly) {
		t.Fatalf("day = %q, want %q", board.Day, today.Format(time.DateOnly))
	}
	if want := today.AddDate(0, 0, 1); !board.ResetsAt.Equal(want) {
		t.Fatalf("resets_at = %v, want %v", board.ResetsAt, want)
	}
	if len(board.Entries) != 1 || board.Entries[0].Rank != 1 || board.Entries[0].Handle != "league_alice" || board.Entries[0].DisplayName != "Alice" {
		t.Fatalf("entries = %+v, want only Alice at rank 1", board.Entries)
	}
	if board.Entries[0].Lessons != 2 || board.Entries[0].XP != 20 || board.Entries[0].BestWPM != 48 {
		t.Fatalf("alice entry = %+v, want today's row only", board.Entries[0])
	}
	if !board.Me.OptedIn || board.Me.Rank != 1 || board.Me.Handle != "league_alice" {
		t.Fatalf("alice me = %+v, want opted in at rank 1", board.Me)
	}
	if board.Me.Lessons != 2 || board.Me.XP != 20 || board.Me.BestWPM != 48 {
		t.Fatalf("alice me totals = %+v", board.Me)
	}

	checkStanding := func(token string, want dailyLeaguePayload) {
		t.Helper()
		result := h.request(t, http.MethodGet, "/v1/leagues/daily?view=standing", nil, token)
		if result.status != http.StatusOK {
			t.Fatalf("standing = %d: %s", result.status, result.body)
		}
		var standing dailyLeaguePayload
		decode(t, result.body, &standing)
		if standing.Me != want.Me || standing.Day != want.Day || !standing.ResetsAt.Equal(want.ResetsAt) ||
			standing.Entries == nil || len(standing.Entries) != 0 {
			t.Fatalf("standing disagrees with board: %+v, %+v", standing, want)
		}
	}
	checkStanding(aliceToken.AccessToken, board)

	// Opted-out and private accounts stay off the board and see their own
	// totals with opted_in false.
	for _, hidden := range []struct {
		name   string
		token  string
		handle string
	}{
		{"bob", bobToken.AccessToken, "league_bob"},
		{"carol", carolToken.AccessToken, "league_carol"},
	} {
		result := h.request(t, http.MethodGet, "/v1/leagues/daily", nil, hidden.token)
		if result.status != http.StatusOK {
			t.Fatalf("%s league = %d: %s", hidden.name, result.status, result.body)
		}
		var hiddenBoard dailyLeaguePayload
		decode(t, result.body, &hiddenBoard)
		checkStanding(hidden.token, hiddenBoard)
		if len(hiddenBoard.Entries) != 1 || hiddenBoard.Entries[0].Handle != "league_alice" {
			t.Fatalf("%s entries = %+v, want only Alice", hidden.name, hiddenBoard.Entries)
		}
		if hiddenBoard.Me.OptedIn || hiddenBoard.Me.Rank != 0 || hiddenBoard.Me.Handle != hidden.handle {
			t.Fatalf("%s me = %+v, want hidden with own handle", hidden.name, hiddenBoard.Me)
		}
		if hiddenBoard.Me.Lessons != 9 || hiddenBoard.Me.XP != 180 {
			t.Fatalf("%s me totals = %+v", hidden.name, hiddenBoard.Me)
		}
	}
}

func TestLeagueMembershipProjection(t *testing.T) {
	h := newHarness(t)
	// Rank-only pages must enforce precisely the same opt-ins as public rows.
	var ids []uuid.UUID
	for i, flags := range []struct {
		visibility string
		optIn      bool
	}{{"public", true}, {"public", false}, {"private", false}} {
		var id uuid.UUID
		if err := h.pool.QueryRow(t.Context(), `
            WITH new_user AS (
                INSERT INTO users(id,email,password_hash,status,display_name,email_verified_at)
                VALUES (gen_random_uuid(),'member'||$1::text||'@example.invalid','disabled','active','member',now())
                RETURNING id
            )
            INSERT INTO profiles(user_id,handle,display_name,visibility,show_on_leaderboard)
            SELECT id,'member'||$1::text,'member',$2,$3 FROM new_user
            RETURNING user_id
        `, string(rune('a'+i)), flags.visibility, flags.optIn).Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	ids = append(ids, uuid.New())
	for attempt := range 2 {
		members, err := h.store.LeaderboardMemberIDs(t.Context(), ids)
		if err != nil {
			t.Fatal(err)
		}
		full, err := h.store.LeaderboardProfiles(t.Context(), ids)
		if err != nil {
			t.Fatal(err)
		}
		if len(full) != 1-attempt || len(members) != len(full) {
			t.Fatalf("different eligibility: %v, %v", members, full)
		}
		if attempt == 0 {
			if _, ok := members[ids[0]]; !ok || full[0].UserID != ids[0] {
				t.Fatal("unexpected visible account")
			}
			if _, err := h.pool.Exec(t.Context(), "UPDATE profiles SET show_on_leaderboard=false WHERE user_id=$1", ids[0]); err != nil {
				t.Fatal(err)
			}
		}
	}
}
