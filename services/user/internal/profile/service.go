// Package profile owns the public face of an account: a unique handle, a
// display name and optional avatar, and the visibility flags that decide
// whether a profile can be shown to someone else. It reads learning progress
// through its store so a profile response is one bounded slice of an account's
// data, and it never exposes email, sessions, or raw practice seconds.
package profile

import (
	"context"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
)

const (
	VisibilityPublic  = "public"
	VisibilityPrivate = "private"

	maxDisplayName = 40
	maxAvatarURL   = 500
)

// Profile is the stored public identity of one account.
type Profile struct {
	UserID            uuid.UUID
	Handle            string
	DisplayName       string
	AvatarURL         string
	Visibility        string
	ShowOnLeaderboard bool
	CreatedAt         time.Time
	UpdatedAt         time.Time
}

// Changes is a partial update. A nil field is left alone; an empty AvatarURL
// clears the avatar.
type Changes struct {
	Handle            *string
	DisplayName       *string
	AvatarURL         *string
	Visibility        *string
	ShowOnLeaderboard *bool
}

// WeekStats is the current week's slice of activity. It comes from
// progress_daily, which only contains completions made while signed in.
type WeekStats struct {
	Lessons int
	XP      int
	BestWPM int
}

// Stats is what a profile shows. Lessons includes replays, XP counts first
// clears, and seconds stay private.
type Stats struct {
	LevelsCleared int
	Stars         int
	XP            int
	Lessons       int
	BestWPM       int
	Week          WeekStats
}

// Store is the identity half of a profile: the account's handle and name.
// It stays on PostgreSQL; only progress reads can move databases.
type Store interface {
	Profile(ctx context.Context, userID uuid.UUID) (Profile, error)
	EnsureProfile(ctx context.Context, userID uuid.UUID, handle string) (Profile, error)
	UpdateProfile(ctx context.Context, userID uuid.UUID, changes Changes, at time.Time) (Profile, error)
	ProfileByHandle(ctx context.Context, handle string) (Profile, error)
	LeaderboardProfiles(ctx context.Context, userIDs []uuid.UUID) ([]Profile, error)
}

// ProgressReader is the learning half of a profile's stats. It is a
// separate seam so the CockroachDB learning store can serve it while
// profiles stay on PostgreSQL. The own-stats methods are strong reads; the
// ForPublic twins are bounded-stale follower reads for a stranger's view
// (Stage 5).
type ProgressReader interface {
	ProgressLevels(ctx context.Context, userID uuid.UUID) ([]progress.Level, error)
	ProgressTotals(ctx context.Context, userID uuid.UUID) (progress.Totals, error)
	ProgressDailySince(ctx context.Context, userID uuid.UUID, since time.Time) (progress.DailyTotals, error)
	ProgressLevelsForPublic(ctx context.Context, userID uuid.UUID) ([]progress.Level, error)
	ProgressTotalsForPublic(ctx context.Context, userID uuid.UUID) (progress.Totals, error)
	ProgressDailySinceForPublic(ctx context.Context, userID uuid.UUID, since time.Time) (progress.DailyTotals, error)
}

type Service struct {
	profiles Store
	progress ProgressReader
	now      func() time.Time
}

// NewService wires the identity profile store and the progress reader
// separately, so progress can move to the learning database (Stage 2 of
// the CockroachDB plan) without moving profiles.
func NewService(store Store, progress ProgressReader) *Service {
	return &Service{profiles: store, progress: progress, now: time.Now}
}

// Self returns the signed-in account's profile, creating it with a generated
// handle on first use so the profile tab works before the account picks one.
func (s *Service) Self(ctx context.Context, userID uuid.UUID) (Profile, Stats, error) {
	saved, err := s.ensure(ctx, userID)
	if err != nil {
		return Profile{}, Stats{}, err
	}
	stats, err := s.stats(ctx, userID)
	if err != nil {
		return Profile{}, Stats{}, err
	}
	return saved, stats, nil
}

// Own returns the signed-in account's profile, creating the placeholder on
// first use. Pages other than Profile call it so their own identity block is
// present even for an account that never opened settings.
func (s *Service) Own(ctx context.Context, userID uuid.UUID) (Profile, error) {
	return s.ensure(ctx, userID)
}

// LeaderboardProfiles returns only profiles a learner may show on the daily
// board: public visibility and the leaderboard opt-in. Stores filter in SQL;
// the service filters again so an alternate store cannot leak a private one.
func (s *Service) LeaderboardProfiles(ctx context.Context, userIDs []uuid.UUID) ([]Profile, error) {
	if len(userIDs) == 0 {
		return []Profile{}, nil
	}
	saved, err := s.profiles.LeaderboardProfiles(ctx, userIDs)
	if err != nil {
		return nil, err
	}
	visible := make([]Profile, 0, len(saved))
	for _, candidate := range saved {
		if candidate.Visibility == VisibilityPublic && candidate.ShowOnLeaderboard {
			visible = append(visible, candidate)
		}
	}
	return visible, nil
}

// Public returns a profile by handle only when it is public. A private profile
// is indistinguishable from a missing one, which keeps the handle list from
// revealing who opted out.
func (s *Service) Public(ctx context.Context, rawHandle string) (Profile, Stats, error) {
	handle, err := normalizeHandle(rawHandle)
	if err != nil {
		return Profile{}, Stats{}, apperr.NotFound("profile_not_found")
	}
	saved, err := s.profiles.ProfileByHandle(ctx, handle)
	if err != nil {
		return Profile{}, Stats{}, err
	}
	if saved.Visibility != VisibilityPublic {
		return Profile{}, Stats{}, apperr.NotFound("profile_not_found")
	}
	stats, err := s.publicStats(ctx, saved.UserID)
	if err != nil {
		return Profile{}, Stats{}, err
	}
	return saved, stats, nil
}

// Update applies a validated partial change and returns the fresh profile with
// its stats, so the client can redraw after saving without a second request.
func (s *Service) Update(ctx context.Context, userID uuid.UUID, changes Changes) (Profile, Stats, error) {
	normalized, err := normalizeChanges(changes)
	if err != nil {
		return Profile{}, Stats{}, err
	}
	if _, err := s.ensure(ctx, userID); err != nil {
		return Profile{}, Stats{}, err
	}
	saved, err := s.profiles.UpdateProfile(ctx, userID, normalized, s.now().UTC())
	if err != nil {
		return Profile{}, Stats{}, err
	}
	stats, err := s.stats(ctx, userID)
	if err != nil {
		return Profile{}, Stats{}, err
	}
	return saved, stats, nil
}

func (s *Service) ensure(ctx context.Context, userID uuid.UUID) (Profile, error) {
	saved, err := s.profiles.Profile(ctx, userID)
	if err == nil {
		return saved, nil
	}
	if !apperr.IsKind(err, apperr.KindNotFound) {
		return Profile{}, err
	}
	return s.profiles.EnsureProfile(ctx, userID, defaultHandle(userID))
}

// stats is the signed-in account's own view: strong reads, so a just-made
// completion is always in it.
func (s *Service) stats(ctx context.Context, userID uuid.UUID) (Stats, error) {
	levels, err := s.progress.ProgressLevels(ctx, userID)
	if err != nil {
		return Stats{}, err
	}
	totals, err := s.progress.ProgressTotals(ctx, userID)
	if err != nil {
		return Stats{}, err
	}
	week, err := s.progress.ProgressDailySince(ctx, userID, weekStart(s.now()))
	if err != nil {
		return Stats{}, err
	}
	return summarizeStats(levels, totals, week), nil
}

// publicStats is a stranger's view of one account: the bounded-stale
// follower twins, so the leaseholder is not read for every public view.
func (s *Service) publicStats(ctx context.Context, userID uuid.UUID) (Stats, error) {
	levels, err := s.progress.ProgressLevelsForPublic(ctx, userID)
	if err != nil {
		return Stats{}, err
	}
	totals, err := s.progress.ProgressTotalsForPublic(ctx, userID)
	if err != nil {
		return Stats{}, err
	}
	week, err := s.progress.ProgressDailySinceForPublic(ctx, userID, weekStart(s.now()))
	if err != nil {
		return Stats{}, err
	}
	return summarizeStats(levels, totals, week), nil
}

func summarizeStats(levels []progress.Level, totals progress.Totals, week progress.DailyTotals) Stats {
	summary := progress.Summarize(levels, totals)
	return Stats{
		LevelsCleared: summary.LevelsCleared,
		Stars:         summary.Stars,
		XP:            summary.XP,
		Lessons:       summary.Lessons,
		BestWPM:       summary.BestWPM,
		Week: WeekStats{
			Lessons: week.Lessons,
			XP:      week.XP,
			BestWPM: week.BestWPM,
		},
	}
}

// weekStart is the Monday 00:00 UTC of the current ISO week, matching the
// weekly leaderboard buckets.
func weekStart(now time.Time) time.Time {
	day := now.UTC()
	day = time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, time.UTC)
	offset := (int(day.Weekday()) + 6) % 7
	return day.AddDate(0, 0, -offset)
}

// defaultHandle is a claimable placeholder. The last 12 hex digits of a v7
// UUID are random, so two accounts created in the same millisecond still
// differ.
func defaultHandle(userID uuid.UUID) string {
	compact := strings.ReplaceAll(userID.String(), "-", "")
	return "typist_" + compact[len(compact)-12:]
}

var handlePattern = regexp.MustCompile(`^[a-z0-9_]{3,20}$`)

func normalizeHandle(raw string) (string, error) {
	handle := strings.ToLower(strings.TrimSpace(raw))
	if !handlePattern.MatchString(handle) {
		return "", apperr.Invalid("Handle must be 3 to 20 lowercase letters, numbers, or underscores.")
	}
	return handle, nil
}

func normalizeChanges(changes Changes) (Changes, error) {
	normalized := Changes{}
	if changes.Handle != nil {
		handle, err := normalizeHandle(*changes.Handle)
		if err != nil {
			return Changes{}, err
		}
		normalized.Handle = &handle
	}
	if changes.DisplayName != nil {
		name, err := normalizeDisplayName(*changes.DisplayName)
		if err != nil {
			return Changes{}, err
		}
		normalized.DisplayName = &name
	}
	if changes.AvatarURL != nil {
		avatar, err := normalizeAvatarURL(*changes.AvatarURL)
		if err != nil {
			return Changes{}, err
		}
		normalized.AvatarURL = &avatar
	}
	if changes.Visibility != nil {
		visibility, err := normalizeVisibility(*changes.Visibility)
		if err != nil {
			return Changes{}, err
		}
		normalized.Visibility = &visibility
	}
	normalized.ShowOnLeaderboard = changes.ShowOnLeaderboard
	return normalized, nil
}

func normalizeDisplayName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" {
		return "", apperr.Invalid("Display name is required.")
	}
	if utf8.RuneCountInString(name) > maxDisplayName {
		return "", apperr.Invalid("Display name must be at most 40 characters.")
	}
	if strings.ContainsFunc(name, unicode.IsControl) {
		return "", apperr.Invalid("Display name contains invalid characters.")
	}
	return name, nil
}

func normalizeAvatarURL(raw string) (string, error) {
	avatar := strings.TrimSpace(raw)
	if avatar == "" {
		return "", nil
	}
	if len(avatar) > maxAvatarURL {
		return "", apperr.Invalid("Avatar URL must be at most 500 characters.")
	}
	parsed, err := url.Parse(avatar)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return "", apperr.Invalid("Avatar URL must be an http or https URL.")
	}
	return avatar, nil
}

func normalizeVisibility(raw string) (string, error) {
	visibility := strings.ToLower(strings.TrimSpace(raw))
	if visibility != VisibilityPublic && visibility != VisibilityPrivate {
		return "", apperr.Invalid("Visibility must be public or private.")
	}
	return visibility, nil
}
