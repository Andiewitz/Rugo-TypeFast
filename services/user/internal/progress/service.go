// Package progress records how far an account has moved through the typing
// course. The store is the CockroachDB learning database; identity stays on
// PostgreSQL. A nil store answers an unavailable error, so a development
// boot without LEARNING_DATABASE_URL still serves identity routes.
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

// SnapshotData holds one strong read of the stored inputs. The service
// computes the public summary, keeping the XP rules out of SQL.
type SnapshotData struct {
	Levels       []Level
	Carried      Totals
	ActivityDays []time.Time
	Today        DailyTotals
}

type Snapshot struct {
	Summary      Summary
	Levels       []Level
	EditionID    string
	ActivityDays []time.Time
	Today        DailyTotals
	TodayDay     time.Time
}

// Completion is one finished round of a level as the client reports it.
type Completion struct {
	LevelKey string
	Stars    int
	WPM      int
	Seconds  int
	ID       uuid.UUID
	// EditionID names the course edition the level belongs to. Empty
	// means the store's current published edition.
	EditionID string
}

// ImportLevel is a locally cleared level a device reports when it signs in.
// It carries no seconds because the browser only tracks totals, not per-level
// time.
type ImportLevel struct {
	Key   string
	Stars int
	WPM   int
}

// DeviceTotals is a signing-in device's own history. Lessons and seconds are
// larger than the sum of its per-level rows whenever levels were replayed.
type DeviceTotals struct {
	Lessons int
	Seconds int
	BestWPM int
	// EditionID names the edition the imported levels belong to. Empty
	// means the store's current published edition.
	EditionID string
	// ActivityDates are the UTC days the device was active. The browser
	// keeps only dates, so the server daily rollup is never fabricated
	// from them; they feed the streak list only.
	ActivityDates []time.Time
}

// Totals is the part of the account's history the per-level rows cannot hold:
// replays and time from before the levels were known, plus a best WPM that
// may not be attached to any level the server has.
type Totals struct {
	ExtraLessons int
	ExtraSeconds int
	BestWPM      int
}

// DailyTotals is a date-bounded slice of the day rollup. Seconds stay
// available for internal use; public profile responses never expose them.
type DailyTotals struct {
	Lessons int
	Seconds int
	XP      int
	BestWPM int
}

// DailyBoardEntry is one account's score for a UTC day, without identity.
// It is the learning-database half of the daily league; identity is joined
// from profiles in another database.
type DailyBoardEntry struct {
	UserID  uuid.UUID
	Lessons int
	XP      int
	BestWPM int
}

// MaxImportLevels bounds one backfill request; the course is far smaller.
const MaxImportLevels = 200

// maxActivityDays bounds one import's date list. A daily player for ten
// years fits; a longer list is a mistake, not history.
const maxActivityDays = 3660

const (
	maxDeviceLessons = 1_000_000
	maxDeviceSeconds = 1_000_000_000
)

// RecordResult is what one recorded completion did. FirstClear and
// XPAwarded are zero for a replayed completion_id, so a retry reports
// the same level without awarding anything twice.
type RecordResult struct {
	Level      Level
	FirstClear bool
	XPAwarded  int
}

type Store interface {
	ReadCourseRecord(context.Context, uuid.UUID, time.Time, RecordView) (CourseRecord, error)
	ReadSnapshot(ctx context.Context, userID uuid.UUID, day time.Time) (SnapshotData, error)
	ProgressOnDay(ctx context.Context, userID uuid.UUID, day time.Time) (DailyTotals, error)
	DailyForMembers(ctx context.Context, day time.Time, ids []uuid.UUID) ([]DailyBoardEntry, error)
	DailyLeaderboard(ctx context.Context, day time.Time, limit int, after *DailyBoardEntry, beforeRead func()) ([]DailyBoardEntry, error)
	RecordProgress(ctx context.Context, userID uuid.UUID, completion Completion, at time.Time) (RecordResult, error)
	ImportProgress(ctx context.Context, userID uuid.UUID, levels []ImportLevel, totals DeviceTotals, at time.Time) error
}

type Service struct {
	store Store
}

func NewService(store Store) *Service {
	return &Service{store: store}
}

// errUnavailable is what a nil store returns. The HTTP layer maps it to 503.
var errUnavailable = apperr.Unavailable("progress storage is not configured")

func (s *Service) Snapshot(ctx context.Context, userID uuid.UUID) (Snapshot, error) {
	if s.store == nil {
		return Snapshot{}, errUnavailable
	}
	day := utcDay(time.Now())
	data, err := s.store.ReadSnapshot(ctx, userID, day)
	if err != nil {
		return Snapshot{}, err
	}
	return Snapshot{
		Summary:      Summarize(data.Levels, data.Carried),
		Levels:       data.Levels,
		EditionID:    s.editionID(),
		ActivityDays: data.ActivityDays,
		Today:        data.Today,
		TodayDay:     day,
	}, nil
}

// DailyLeaderboard returns one UTC day's rollup in ranking order: lessons
// completed desc, best WPM desc, XP desc, then user id. The caller applies
// profile visibility and keeps the public top slice. The optional
// beforeRead callback runs synchronously before the first score query.
// A failed checkout may return without invoking it.
func (s *Service) DailyLeaderboard(ctx context.Context, day time.Time, limit int, after *DailyBoardEntry, beforeRead func()) ([]DailyBoardEntry, error) {
	if s.store == nil {
		return nil, errUnavailable
	}
	if limit <= 0 {
		return []DailyBoardEntry{}, nil
	}
	entries, err := s.store.DailyLeaderboard(ctx, utcDay(day), limit, after, beforeRead)
	if err != nil {
		return nil, err
	}
	if entries == nil {
		entries = []DailyBoardEntry{}
	}
	return entries, nil
}

// DailyTotalsForUser returns one account's totals for the UTC day that holds
// day. It is the signed-in learner's own score, including when the learner
// is not in the public leaderboard.
func (s *Service) DailyTotalsForUser(ctx context.Context, userID uuid.UUID, day time.Time) (DailyTotals, error) {
	if s.store == nil {
		return DailyTotals{}, errUnavailable
	}
	return s.store.ProgressOnDay(ctx, userID, utcDay(day))
}

func utcDay(at time.Time) time.Time {
	utc := at.UTC()
	return time.Date(utc.Year(), utc.Month(), utc.Day(), 0, 0, 0, 0, time.UTC)
}

// editionID names the store's course edition. Stores without a course
// (PostgreSQL holds one course) fall back to typing-v4.
func (s *Service) editionID() string {
	if named, ok := s.store.(interface{ Edition() string }); ok && named.Edition() != "" {
		return named.Edition()
	}
	return "typing-v4"
}

func (s *Service) Record(ctx context.Context, userID uuid.UUID, completion Completion) (RecordResult, error) {
	if s.store == nil {
		return RecordResult{}, errUnavailable
	}
	if err := validate(completion); err != nil {
		return RecordResult{}, err
	}
	return s.store.RecordProgress(ctx, userID, completion, time.Now().UTC())
}

// Import stores levels a device cleared before it signed in plus the totals
// that do not fit on a level. It never adds to clears or seconds, so importing
// twice (or from two devices) leaves the counters alone; only the best stars,
// WPM, and carried totals rise.
func (s *Service) Import(ctx context.Context, userID uuid.UUID, levels []ImportLevel, totals DeviceTotals) error {
	if s.store == nil {
		return errUnavailable
	}
	if totals.Lessons < 0 || totals.Lessons > maxDeviceLessons {
		return apperr.Invalid("totals.lessons is out of range.")
	}
	if totals.Seconds < 0 || totals.Seconds > maxDeviceSeconds {
		return apperr.Invalid("totals.seconds is out of range.")
	}
	if totals.BestWPM < 0 || totals.BestWPM > maxWPM {
		return apperr.Invalid("totals.best_wpm must be between 0 and 400.")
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
			unique[at].Stars = max(unique[at].Stars, level.Stars)
			unique[at].WPM = max(unique[at].WPM, level.WPM)
			continue
		}
		seen[level.Key] = len(unique)
		unique = append(unique, level)
	}
	if len(totals.ActivityDates) > maxActivityDays {
		return apperr.Invalid("activity_days has too many dates.")
	}
	for i, day := range totals.ActivityDates {
		if day.IsZero() {
			return apperr.Invalid("activity_days contains an invalid date.")
		}
		totals.ActivityDates[i] = time.Date(day.UTC().Year(), day.UTC().Month(), day.UTC().Day(), 0, 0, 0, 0, time.UTC)
	}
	return s.store.ImportProgress(ctx, userID, unique, totals, time.Now().UTC())
}

// Summarize folds the per-level rows into the totals the client displays.
// lessons counts replays (sum of clears plus carried extras) and xp counts
// levels (first clears).
func Summarize(levels []Level, carried Totals) Summary {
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
	summary.Lessons += carried.ExtraLessons
	summary.Seconds += carried.ExtraSeconds
	if carried.BestWPM > summary.BestWPM {
		summary.BestWPM = carried.BestWPM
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

// DailyForMembers returns only matching scores, in the same order as the board.
func (s *Service) DailyForMembers(ctx context.Context, day time.Time, ids []uuid.UUID) ([]DailyBoardEntry, error) {
	if s.store == nil {
		return nil, errUnavailable
	}
	if len(ids) == 0 {
		return nil, nil
	}
	return s.store.DailyForMembers(ctx, utcDay(day), ids)
}
