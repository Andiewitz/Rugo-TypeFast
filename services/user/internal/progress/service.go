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

// ImportLevel is a locally cleared level a device reports when it signs in.
// It carries no seconds because the browser only tracks totals, not per-level
// time.
type ImportLevel struct {
	Key   string
	Stars int
	WPM   int
}

// MaxImportLevels bounds one backfill request; the course is far smaller.
const MaxImportLevels = 200

type Store interface {
	ProgressLevels(ctx context.Context, userID uuid.UUID) ([]Level, error)
	RecordProgress(ctx context.Context, userID uuid.UUID, completion Completion, at time.Time) (Level, error)
	ImportProgress(ctx context.Context, userID uuid.UUID, levels []ImportLevel, at time.Time) error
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

// Import stores levels a device cleared before it signed in. It never adds to
// clears or seconds, so importing twice (or from two devices) leaves the
// counters alone; only the best stars and WPM rise.
func (s *Service) Import(ctx context.Context, userID uuid.UUID, levels []ImportLevel) error {
	if len(levels) == 0 {
		return apperr.Invalid("levels must not be empty.")
	}
	if len(levels) > MaxImportLevels {
		return apperr.Invalid("too many levels in one request.")
	}

	unique := make([]ImportLevel, 0, len(levels))
	seen := make(map[string]int, len(levels))
	for _, level := range levels {
		if err := validateKey(level.Key); err != nil {
			return err
		}
		if level.Stars < 0 || level.Stars > maxStars {
			return apperr.Invalid("stars must be between 0 and 3.")
		}
		if level.WPM < 0 || level.WPM > maxWPM {
			return apperr.Invalid("wpm must be between 0 and 400.")
		}
		if at, ok := seen[level.Key]; ok {
			if level.Stars > unique[at].Stars {
				unique[at] = level
			}
			continue
		}
		seen[level.Key] = len(unique)
		unique = append(unique, level)
	}
	return s.store.ImportProgress(ctx, userID, unique, time.Now().UTC())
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

func validateKey(key string) error {
	match := keyPattern.FindStringSubmatch(key)
	if len(match) != 3 {
		return apperr.Invalid("level_key must look like c1l3.")
	}
	chapter, _ := strconv.Atoi(match[1])
	level, _ := strconv.Atoi(match[2])
	if chapter < 1 || chapter > 20 || level < 1 || level > 20 {
		return apperr.Invalid("level_key is outside the course.")
	}
	return nil
}

func validate(completion Completion) error {
	if err := validateKey(completion.LevelKey); err != nil {
		return err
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
