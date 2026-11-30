// Package progress records how far an account has moved through the typing
// course. It keeps its own storage seam (and its own table, without foreign
// keys to identity) so the data can be moved to a separate database later
// without reshaping the account service.
package progress

import (
	"context"
	"regexp"
	"strconv"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
)

// XPPerLevel is the first-clear reward the client shows. The server only
// derives it for the summary; it is not stored per row.
const XPPerLevel = 20

const (
	maxStars   = 3
	maxWPM     = 400
	maxSeconds = 24 * 60 * 60
)

type Level struct {
	Key            string
	Stars          int
	BestWPM        int
	Clears         int
	Seconds        int
	FirstClearedAt time.Time
	UpdatedAt      time.Time
}

type Summary struct {
	LevelsCleared int
	Stars         int
	XP            int
	BestWPM       int
	Lessons       int
	Seconds       int
}

type Snapshot struct {
	Summary Summary
	Levels  []Level
}

// Completion is one finished round of a level as the client reports it.
type Completion struct {
	LevelKey string
	Stars    int
	WPM      int
	Seconds  int
	ID       uuid.UUID
}

type Store interface {
	ProgressLevels(ctx context.Context, userID uuid.UUID) ([]Level, error)
	RecordProgress(ctx context.Context, userID uuid.UUID, completion Completion, at time.Time) (Level, error)
}

type Service struct {
	store Store
}

func NewService(store Store) *Service {
	return &Service{store: store}
}

func (s *Service) Snapshot(ctx context.Context, userID uuid.UUID) (Snapshot, error) {
	levels, err := s.store.ProgressLevels(ctx, userID)
	if err != nil {
		return Snapshot{}, err
	}
	return Snapshot{Summary: Summarize(levels), Levels: levels}, nil
}

func (s *Service) Record(ctx context.Context, userID uuid.UUID, completion Completion) (Level, error) {
	if err := validate(completion); err != nil {
		return Level{}, err
	}
	return s.store.RecordProgress(ctx, userID, completion, time.Now().UTC())
}

// Summarize folds the per-level rows into the totals the client displays.
// lessons counts replays (sum of clears) and xp counts levels (first clears).
func Summarize(levels []Level) Summary {
	summary := Summary{LevelsCleared: len(levels)}
	for _, level := range levels {
		summary.Stars += level.Stars
		summary.XP += XPPerLevel
		summary.Lessons += level.Clears
		summary.Seconds += level.Seconds
		if level.BestWPM > summary.BestWPM {
			summary.BestWPM = level.BestWPM
		}
	}
	return summary
}

var keyPattern = regexp.MustCompile(`^c([0-9]{1,2})l([0-9]{1,2})$`)

func validate(completion Completion) error {
	match := keyPattern.FindStringSubmatch(completion.LevelKey)
	if len(match) != 3 {
		return apperr.Invalid("level_key must look like c1l3.")
	}
	chapter, _ := strconv.Atoi(match[1])
	level, _ := strconv.Atoi(match[2])
	if chapter < 1 || chapter > 20 || level < 1 || level > 20 {
		return apperr.Invalid("level_key is outside the course.")
	}
	if completion.Stars < 0 || completion.Stars > maxStars {
		return apperr.Invalid("stars must be between 0 and 3.")
	}
	if completion.WPM < 0 || completion.WPM > maxWPM {
		return apperr.Invalid("wpm must be between 0 and 400.")
	}
	if completion.Seconds < 0 || completion.Seconds > maxSeconds {
		return apperr.Invalid("seconds must be between 0 and 86400.")
	}
	if completion.ID == uuid.Nil {
		return apperr.Invalid("completion_id is required.")
	}
	return nil
}
