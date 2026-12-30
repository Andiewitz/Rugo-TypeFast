package httpapi

import (
	"net/http"
	"time"

	"typefast/services/user/internal/apperr"
)

type leagueEntryResponse struct {
	Rank        int    `json:"rank"`
	Handle      string `json:"handle"`
	DisplayName string `json:"display_name"`
	AvatarURL   string `json:"avatar_url"`
	Lessons     int    `json:"lessons"`
	XP          int    `json:"xp"`
	BestWPM     int    `json:"best_wpm"`
}

type leagueMeResponse struct {
	OptedIn     bool   `json:"opted_in"`
	Rank        int    `json:"rank"`
	Handle      string `json:"handle"`
	DisplayName string `json:"display_name"`
	AvatarURL   string `json:"avatar_url"`
	Lessons     int    `json:"lessons"`
	XP          int    `json:"xp"`
	BestWPM     int    `json:"best_wpm"`
}

type dailyLeagueResponse struct {
	Day      string                `json:"day"`
	ResetsAt time.Time             `json:"resets_at"`
	Entries  []leagueEntryResponse `json:"entries"`
	Me       leagueMeResponse      `json:"me"`
}

func (s *Server) handleDailyLeague(w http.ResponseWriter, r *http.Request) {
	userID, ok := s.accountID(w, r)
	if !ok {
		return
	}

	read := s.league.Daily
	if r.URL.Query().Get("view") == "standing" {
		read = s.league.Standing
	}
	board, err := read(r.Context(), userID)
	if err != nil {
		if apperr.Code(err) == "league_busy" {
			w.Header().Set("Retry-After", "1")
		}
		writeError(w, r, err, s.logger)
		return
	}

	entries := make([]leagueEntryResponse, 0, len(board.Entries))
	for _, entry := range board.Entries {
		entries = append(entries, leagueEntryResponse{
			Rank:        entry.Rank,
			Handle:      entry.Handle,
			DisplayName: entry.DisplayName,
			AvatarURL:   entry.AvatarURL,
			Lessons:     entry.Lessons,
			XP:          entry.XP,
			BestWPM:     entry.BestWPM,
		})
	}
	writeJSON(w, http.StatusOK, dailyLeagueResponse{
		Day:      board.Day.Format(time.DateOnly),
		ResetsAt: board.ResetsAt,
		Entries:  entries,
		Me: leagueMeResponse{
			OptedIn:     board.Me.OptedIn,
			Rank:        board.Me.Rank,
			Handle:      board.Me.Handle,
			DisplayName: board.Me.DisplayName,
			AvatarURL:   board.Me.AvatarURL,
			Lessons:     board.Me.Lessons,
			XP:          board.Me.XP,
			BestWPM:     board.Me.BestWPM,
		},
	})
}
