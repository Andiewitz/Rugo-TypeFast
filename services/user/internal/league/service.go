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
	// Bound the size of each identity lookup, not the number of competitors.
	pageSize = 128
	// A rank-only page carries UUIDs instead of full profile objects.
	rankPageSize = 768
	// Once a reader follows a cursor, trade a larger bounded ID list for
	// fewer serialized trips through both stores on long public boards.
	deepRankPageSize = 3072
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
// learner is opted out or has no qualifying score.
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
	PublicLeagueIDs(ctx context.Context, limit int) ([]uuid.UUID, error)
	LeaderboardMemberIDs(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]struct{}, error)
}

// Progress is the learning seam the league reads.
type Progress interface {
	DailyForMembers(ctx context.Context, day time.Time, ids []uuid.UUID) ([]progress.DailyBoardEntry, error)
	DailyLeaderboard(ctx context.Context, day time.Time, limit int, after *progress.DailyBoardEntry, beforeRead func()) ([]progress.DailyBoardEntry, error)
	DailyTotalsForUser(ctx context.Context, userID uuid.UUID, day time.Time) (progress.DailyTotals, error)
}

type Service struct {
	pages    pageQueue
	profiles Profiles
	progress Progress
	now      func() time.Time
}

func NewService(profiles Profiles, progressReader Progress) *Service {
	return &Service{pages: newPageQueue(), profiles: profiles, progress: progressReader, now: time.Now}
}

// Daily returns the current UTC day's public board and the signed-in
// learner's own score.
func (s *Service) Daily(ctx context.Context, userID uuid.UUID) (Board, error) {
	return s.daily(ctx, userID, Top)
}

// Standing skips public profiles entirely. A private learner or one
// without a score needs no ranking query at all.
func (s *Service) Standing(ctx context.Context, userID uuid.UUID) (Board, error) {
	return s.daily(ctx, userID, 0)
}

func (s *Service) daily(ctx context.Context, userID uuid.UUID, displayLimit int) (Board, error) {
	now := s.now().UTC()
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	dayEnd := day.AddDate(0, 0, 1)

	// Own creates a private, unlisted profile on first use.
	own, err := s.profiles.Own(ctx, userID)
	if err != nil {
		return Board{}, err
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
	entries := make([]Entry, 0, displayLimit)
	var after *progress.DailyBoardEntry
	rank := 0
	for len(entries) < displayLimit || (optedIn && me.Lessons > 0 && me.Rank == 0) {
		rankOnly := len(entries) == displayLimit
		batch, err := s.readPage(ctx, day, after, rankOnly)
		if err != nil {
			return Board{}, err
		}
		rows := batch.scores
		if rankOnly {
			if batch.findRank(userID, rank, &me) {
				break
			}
			rank += len(batch.members)
		} else {
			for _, row := range rows {
				saved, ok := batch.visible[row.UserID]
				if !ok {
					continue
				}
				rank++
				if row.UserID == userID && optedIn {
					me.setRank(rank, row)
				}
				if len(entries) < displayLimit {
					entries = append(entries, Entry{
						Rank: rank, Handle: saved.Handle, DisplayName: saved.DisplayName,
						AvatarURL: saved.AvatarURL, Lessons: row.Lessons, XP: row.XP, BestWPM: row.BestWPM,
					})
				}
			}
		}
		if batch.complete || len(rows) < batch.limit {
			break
		}
		after = &rows[len(rows)-1]
	}

	return Board{
		Day:      day,
		ResetsAt: dayEnd,
		Entries:  entries,
		Me:       me,
	}, nil
}

func (m *Me) setRank(rank int, score progress.DailyBoardEntry) {
	m.Rank = rank
	m.Lessons, m.BestWPM, m.XP = score.Lessons, score.BestWPM, score.XP
}
