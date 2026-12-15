package httpapi

import (
	"net/http"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
	"typefast/services/user/internal/session"
)

type progressLevelResponse struct {
	Key            string    `json:"key"`
	Stars          int       `json:"stars"`
	BestWPM        int       `json:"best_wpm"`
	Clears         int       `json:"clears"`
	Seconds        int       `json:"seconds"`
	FirstClearedAt time.Time `json:"first_cleared_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

type progressSummaryResponse struct {
	LevelsCleared int `json:"levels_cleared"`
	Stars         int `json:"stars"`
	XP            int `json:"xp"`
	BestWPM       int `json:"best_wpm"`
	Lessons       int `json:"lessons"`
	Seconds       int `json:"seconds"`
}

func newProgressLevelResponse(level progress.Level) progressLevelResponse {
	return progressLevelResponse{
		Key:            level.Key,
		Stars:          level.Stars,
		BestWPM:        level.BestWPM,
		Clears:         level.Clears,
		Seconds:        level.Seconds,
		FirstClearedAt: level.FirstClearedAt,
		UpdatedAt:      level.UpdatedAt,
	}
}

func (s *Server) handleGetProgress(w http.ResponseWriter, r *http.Request) {
	userID, ok := s.accountID(w, r)
	if !ok {
		return
	}

	snapshot, err := s.progress.Snapshot(r.Context(), userID)
	if err != nil {
		writeError(w, r, err, s.logger)
		return
	}

	levels := make([]progressLevelResponse, 0, len(snapshot.Levels))
	for _, level := range snapshot.Levels {
		levels = append(levels, newProgressLevelResponse(level))
	}
	days := make([]string, 0, len(snapshot.ActivityDays))
	for _, day := range snapshot.ActivityDays {
		days = append(days, day.Format(time.DateOnly))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"edition_id":    snapshot.EditionID,
		"activity_days": days,
		"today": map[string]any{
			"day":      snapshot.TodayDay.Format(time.DateOnly),
			"lessons":  snapshot.Today.Lessons,
			"seconds":  snapshot.Today.Seconds,
			"xp":       snapshot.Today.XP,
			"best_wpm": snapshot.Today.BestWPM,
		},
		"summary": progressSummaryResponse{
			LevelsCleared: snapshot.Summary.LevelsCleared,
			Stars:         snapshot.Summary.Stars,
			XP:            snapshot.Summary.XP,
			BestWPM:       snapshot.Summary.BestWPM,
			Lessons:       snapshot.Summary.Lessons,
			Seconds:       snapshot.Summary.Seconds,
		},
		"levels": levels,
	})
}

func (s *Server) handleRecordProgress(w http.ResponseWriter, r *http.Request) {
	if !s.checkOrigin(w, r) {
		return
	}
	userID, ok := s.accountID(w, r)
	if !ok {
		return
	}

	var request struct {
		LevelKey     string `json:"level_key"`
		Stars        int    `json:"stars"`
		WPM          int    `json:"wpm"`
		Seconds      int    `json:"seconds"`
		CompletionID string `json:"completion_id"`
		EditionID    string `json:"edition_id"`
	}
	if err := decodeJSON(w, r, &request); err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	completionID, err := uuid.Parse(request.CompletionID)
	if err != nil {
		writeError(w, r, apperr.Invalid("completion_id must be a UUID."), s.logger)
		return
	}

	result, err := s.progress.Record(r.Context(), userID, progress.Completion{
		LevelKey:  request.LevelKey,
		Stars:     request.Stars,
		WPM:       request.WPM,
		Seconds:   request.Seconds,
		ID:        completionID,
		EditionID: request.EditionID,
	})
	if err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"level":       newProgressLevelResponse(result.Level),
		"first_clear": result.FirstClear,
		"xp_awarded":  result.XPAwarded,
	})
}

// handleImportProgress backfills levels a device cleared before signing in.
func (s *Server) handleImportProgress(w http.ResponseWriter, r *http.Request) {
	if !s.checkOrigin(w, r) {
		return
	}
	userID, ok := s.accountID(w, r)
	if !ok {
		return
	}

	var request struct {
		Levels []struct {
			Key   string `json:"key"`
			Stars int    `json:"stars"`
			WPM   int    `json:"best_wpm"`
		} `json:"levels"`
		Totals struct {
			Lessons      int      `json:"lessons"`
			Seconds      int      `json:"seconds"`
			BestWPM      int      `json:"best_wpm"`
			ActivityDays []string `json:"activity_days"`
		} `json:"totals"`
	}
	if err := decodeJSON(w, r, &request); err != nil {
		writeError(w, r, err, s.logger)
		return
	}

	levels := make([]progress.ImportLevel, 0, len(request.Levels))
	for _, level := range request.Levels {
		levels = append(levels, progress.ImportLevel{Key: level.Key, Stars: level.Stars, WPM: level.WPM})
	}
	totals := progress.DeviceTotals{Lessons: request.Totals.Lessons, Seconds: request.Totals.Seconds, BestWPM: request.Totals.BestWPM}
	for _, day := range request.Totals.ActivityDays {
		parsed, err := time.Parse(time.DateOnly, day)
		if err != nil {
			writeError(w, r, apperr.Invalid("activity_days entries must be YYYY-MM-DD dates."), s.logger)
			return
		}
		totals.ActivityDates = append(totals.ActivityDates, parsed)
	}
	if err := s.progress.Import(r.Context(), userID, levels, totals); err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// accountID reads the signed-in account from the verified access token.
func (s *Server) accountID(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	claims, ok := session.ClaimsFromContext(r.Context())
	if !ok {
		writeError(w, r, apperr.Unauthorized("invalid_token"), s.logger)
		return uuid.Nil, false
	}
	userID, err := uuid.Parse(claims.Subject)
	if err != nil {
		writeError(w, r, apperr.Unauthorized("invalid_token"), s.logger)
		return uuid.Nil, false
	}
	return userID, true
}
