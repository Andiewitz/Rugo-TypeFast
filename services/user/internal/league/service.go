// Package league builds the daily typing leaderboard. The learning database
// holds one rollup row per account per UTC day; PostgreSQL holds the public
// profile identity and privacy flags. The league service composes the two
// through their services, filters to public opted-in profiles, ranks them,
// and returns the public top slice plus the signed-in learner's own score.
//
// The board resets at midnight UTC without a scheduled job: every request
// asks for the current UTC day and reports the next midnight as resets_at.
package league

import (
	"context"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/profile"
	"typefast/services/user/internal/progress"
)

const (
	// Top is the number of ranked rows the board shows.
	Top = 20
	// ScanLimit bounds how many of the day's rollup rows are read before
	// privacy filtering. At current scale every account fits; if the app
	// outgrows this, league identity should move with the rollup instead
	// of raising the bound blindly.
	ScanLimit = 500
)

// Entry is one visible row on the daily board.
type Entry struct {
	Rank        int
	Handle      string
	DisplayName string
	AvatarURL   string
	Lessons     int
	XP          int
	BestWPM     int
}

// Me is the signed-in learner's daily status. OptedIn is true only when the
// profile is public and show_on_leaderboard is set. Rank is zero when the
// learner is opted out or has not landed in the scanned public rows yet.
// Lessons, XP, and BestWPM are the learner's own UTC-day totals either way.
type Me struct {
	OptedIn     bool
	Rank        int
	Handle      string
	DisplayName string
	AvatarURL   string
	Lessons     int
	XP          int
	BestWPM     int
}

// Board is the daily league response. Day is the UTC date and ResetsAt is
// the next midnight UTC.
type Board struct {
	Day      time.Time
	ResetsAt time.Time
	Entries  []Entry
	Me       Me
}

// Profiles is the identity seam the league reads. Own creates the placeholder
// profile on first use; LeaderboardProfiles returns only visible profiles.
type Profiles interface {
	Own(ctx context.Context, userID uuid.UUID) (profile.Profile, error)
	LeaderboardProfiles(ctx context.Context, userIDs []uuid.UUID) ([]profile.Profile, error)
}

// Progress is the learning seam the league reads.
type Progress interface {
	DailyLeaderboard(ctx context.Context, day time.Time, limit int) ([]progress.DailyBoardEntry, error)
	DailyTotalsForUser(ctx context.Context, userID uuid.UUID, day time.Time) (progress.DailyTotals, error)
}

type Service struct {
	profiles Profiles
	progress Progress
	now      func() time.Time
}

func NewService(profiles Profiles, progressReader Progress) *Service {
	return &Service{profiles: profiles, progress: progressReader, now: time.Now}
}

// Daily returns the current UTC day's public board and the signed-in
// learner's own score.
func (s *Service) Daily(ctx context.Context, userID uuid.UUID) (Board, error) {
	now := s.now().UTC()
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	dayEnd := day.AddDate(0, 0, 1)

	// Own ensures the learner has a profile row. Existing profile defaults
	// are public and opted in; the Profile page explains how to opt out.
	own, err := s.profiles.Own(ctx, userID)
	if err != nil {
		return Board{}, err
	}

	rows, err := s.progress.DailyLeaderboard(ctx, day, ScanLimit)
	if err != nil {
		return Board{}, err
	}

	ids := make([]uuid.UUID, 0, len(rows))
	seen := make(map[uuid.UUID]struct{}, len(rows))
	for _, row := range rows {
		if _, ok := seen[row.UserID]; ok {
			continue
		}
		seen[row.UserID] = struct{}{}
		ids = append(ids, row.UserID)
	}

	byID := make(map[uuid.UUID]profile.Profile, len(ids))
	if len(ids) > 0 {
		visible, err := s.profiles.LeaderboardProfiles(ctx, ids)
		if err != nil {
			return Board{}, err
		}
		for _, saved := range visible {
			if saved.Visibility == profile.VisibilityPublic && saved.ShowOnLeaderboard {
				byID[saved.UserID] = saved
			}
		}
	}

	entries := make([]Entry, 0, Top)
	rank := 0
	ownRank := 0
	for _, row := range rows {
		saved, ok := byID[row.UserID]
		if !ok {
			continue
		}
		rank++
		if row.UserID == userID && ownRank == 0 {
			ownRank = rank
		}
		if len(entries) < Top {
			entries = append(entries, Entry{
				Rank:        rank,
				Handle:      saved.Handle,
				DisplayName: saved.DisplayName,
				AvatarURL:   saved.AvatarURL,
				Lessons:     row.Lessons,
				XP:          row.XP,
				BestWPM:     row.BestWPM,
			})
		}
	}

	totals, err := s.progress.DailyTotalsForUser(ctx, userID, day)
	if err != nil {
		return Board{}, err
	}

	optedIn := own.Visibility == profile.VisibilityPublic && own.ShowOnLeaderboard
	me := Me{
		OptedIn:     optedIn,
		Handle:      own.Handle,
		DisplayName: own.DisplayName,
		AvatarURL:   own.AvatarURL,
		Lessons:     totals.Lessons,
		XP:          totals.XP,
		BestWPM:     totals.BestWPM,
	}
	if optedIn && ownRank > 0 {
		me.Rank = ownRank
	}

	return Board{
		Day:      day,
		ResetsAt: dayEnd,
		Entries:  entries,
		Me:       me,
	}, nil
}
