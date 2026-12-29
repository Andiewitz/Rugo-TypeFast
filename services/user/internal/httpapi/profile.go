package httpapi

import (
	"net/http"
	"time"

	"typefast/services/user/internal/profile"
)

type profileStatsResponse struct {
	Unavailable   bool `json:"unavailable,omitempty"`
	LevelsCleared int  `json:"levels_cleared"`
	Stars         int  `json:"stars"`
	XP            int  `json:"xp"`
	Lessons       int  `json:"lessons"`
	BestWPM       int  `json:"best_wpm"`
	Week          struct {
		Lessons int `json:"lessons"`
		XP      int `json:"xp"`
		BestWPM int `json:"best_wpm"`
	} `json:"week"`
}

type ownProfileResponse struct {
	Handle            string               `json:"handle"`
	DisplayName       string               `json:"display_name"`
	AvatarURL         string               `json:"avatar_url"`
	Visibility        string               `json:"visibility"`
	ShowOnLeaderboard bool                 `json:"show_on_leaderboard"`
	Stats             profileStatsResponse `json:"stats"`
	CreatedAt         time.Time            `json:"created_at"`
	UpdatedAt         time.Time            `json:"updated_at"`
}

type publicProfileResponse struct {
	Handle      string               `json:"handle"`
	DisplayName string               `json:"display_name"`
	AvatarURL   string               `json:"avatar_url"`
	Stats       profileStatsResponse `json:"stats"`
	CreatedAt   time.Time            `json:"created_at"`
}

func newProfileStatsResponse(stats profile.Stats) profileStatsResponse {
	response := profileStatsResponse{
		Unavailable:   stats.Err != nil,
		LevelsCleared: stats.LevelsCleared,
		Stars:         stats.Stars,
		XP:            stats.XP,
		Lessons:       stats.Lessons,
		BestWPM:       stats.BestWPM,
	}
	response.Week.Lessons = stats.Week.Lessons
	response.Week.XP = stats.Week.XP
	response.Week.BestWPM = stats.Week.BestWPM
	return response
}

func newOwnProfileResponse(saved profile.Profile, stats profile.Stats) ownProfileResponse {
	return ownProfileResponse{
		Handle:            saved.Handle,
		DisplayName:       saved.DisplayName,
		AvatarURL:         saved.AvatarURL,
		Visibility:        saved.Visibility,
		ShowOnLeaderboard: saved.ShowOnLeaderboard,
		Stats:             newProfileStatsResponse(stats),
		CreatedAt:         saved.CreatedAt,
		UpdatedAt:         saved.UpdatedAt,
	}
}

func newPublicProfileResponse(saved profile.Profile, stats profile.Stats) publicProfileResponse {
	return publicProfileResponse{
		Handle:      saved.Handle,
		DisplayName: saved.DisplayName,
		AvatarURL:   saved.AvatarURL,
		Stats:       newProfileStatsResponse(stats),
		CreatedAt:   saved.CreatedAt,
	}
}

func (s *Server) handleGetProfile(w http.ResponseWriter, r *http.Request) {
	userID, ok := s.accountID(w, r)
	if !ok {
		return
	}
	saved, stats, err := s.profile.Self(r.Context(), userID)
	if err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	s.logStatsFailure(r, stats)
	writeJSON(w, http.StatusOK, newOwnProfileResponse(saved, stats))
}

func (s *Server) handleUpdateProfile(w http.ResponseWriter, r *http.Request) {
	if !s.checkOrigin(w, r) {
		return
	}
	userID, ok := s.accountID(w, r)
	if !ok {
		return
	}

	var request struct {
		Handle            *string `json:"handle"`
		DisplayName       *string `json:"display_name"`
		AvatarURL         *string `json:"avatar_url"`
		Visibility        *string `json:"visibility"`
		ShowOnLeaderboard *bool   `json:"show_on_leaderboard"`
	}
	if err := decodeJSON(w, r, &request); err != nil {
		writeError(w, r, err, s.logger)
		return
	}

	saved, stats, err := s.profile.Update(r.Context(), userID, profile.Changes{
		Handle:            request.Handle,
		DisplayName:       request.DisplayName,
		AvatarURL:         request.AvatarURL,
		Visibility:        request.Visibility,
		ShowOnLeaderboard: request.ShowOnLeaderboard,
	})
	if err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	s.logStatsFailure(r, stats)
	writeJSON(w, http.StatusOK, newOwnProfileResponse(saved, stats))
}

// handlePublicProfile is readable without a token. A private profile answers
// exactly like a missing one, so the response cannot be used to find out who
// has opted out.
func (s *Server) handlePublicProfile(w http.ResponseWriter, r *http.Request) {
	saved, stats, err := s.profile.Public(r.Context(), r.PathValue("handle"))
	if err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	s.logStatsFailure(r, stats)
	writeJSON(w, http.StatusOK, newPublicProfileResponse(saved, stats))
}

func (s *Server) logStatsFailure(r *http.Request, stats profile.Stats) {
	if stats.Err != nil {
		s.logger.WarnContext(r.Context(), "profile statistics unavailable", "error", stats.Err)
	}
}
