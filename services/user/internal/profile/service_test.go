package profile_test

import (
	"context"
	"regexp"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/profile"
	"typefast/services/user/internal/progress"
)

type fakeStore struct {
	saved     profile.Profile
	has       bool
	levels    []progress.Level
	totals    progress.Totals
	daily     progress.DailyTotals
	weekly    time.Time
	ensured   uuid.UUID
	handle    string
	changes   profile.Changes
	updatedAt time.Time
}

func (f *fakeStore) Profile(_ context.Context, userID uuid.UUID) (profile.Profile, error) {
	if !f.has || f.saved.UserID != userID {
		return profile.Profile{}, apperr.NotFound("profile_not_found")
	}
	return f.saved, nil
}

func (f *fakeStore) EnsureProfile(_ context.Context, userID uuid.UUID, handle string) (profile.Profile, error) {
	f.ensured = userID
	f.handle = handle
	f.saved = profile.Profile{
		UserID:            userID,
		Handle:            handle,
		DisplayName:       "Typist",
		Visibility:        profile.VisibilityPublic,
		ShowOnLeaderboard: true,
	}
	f.has = true
	return f.saved, nil
}

func (f *fakeStore) UpdateProfile(_ context.Context, _ uuid.UUID, changes profile.Changes, at time.Time) (profile.Profile, error) {
	f.changes = changes
	f.updatedAt = at
	return f.saved, nil
}

func (f *fakeStore) ProfileByHandle(_ context.Context, handle string) (profile.Profile, error) {
	if !f.has || f.saved.Handle != handle {
		return profile.Profile{}, apperr.NotFound("profile_not_found")
	}
	return f.saved, nil
}

func (f *fakeStore) ProgressLevels(context.Context, uuid.UUID) ([]progress.Level, error) {
	return f.levels, nil
}

func (f *fakeStore) ProgressTotals(context.Context, uuid.UUID) (progress.Totals, error) {
	return f.totals, nil
}

func (f *fakeStore) ProgressDailySince(_ context.Context, _ uuid.UUID, since time.Time) (progress.DailyTotals, error) {
	f.weekly = since
	return f.daily, nil
}

func (f *fakeStore) ProgressLevelsForPublic(ctx context.Context, userID uuid.UUID) ([]progress.Level, error) {
	return f.ProgressLevels(ctx, userID)
}

func (f *fakeStore) ProgressTotalsForPublic(ctx context.Context, userID uuid.UUID) (progress.Totals, error) {
	return f.ProgressTotals(ctx, userID)
}

func (f *fakeStore) ProgressDailySinceForPublic(ctx context.Context, userID uuid.UUID, since time.Time) (progress.DailyTotals, error) {
	return f.ProgressDailySince(ctx, userID, since)
}

func pointer[T any](value T) *T {
	return &value
}

func TestSelfCreatesMissingProfile(t *testing.T) {
	store := &fakeStore{
		levels: []progress.Level{{Key: "c1l1", Stars: 3, Clears: 2, BestWPM: 61, Seconds: 120}},
		totals: progress.Totals{ExtraLessons: 1},
		daily:  progress.DailyTotals{Lessons: 4, XP: 40, BestWPM: 58},
	}
	userID := uuid.New()

	saved, stats, err := profile.NewService(store, store).Self(context.Background(), userID)
	if err != nil {
		t.Fatalf("Self: %v", err)
	}
	if store.ensured != userID {
		t.Fatalf("ensured user = %v, want %v", store.ensured, userID)
	}
	if !regexp.MustCompile(`^typist_[0-9a-f]{12}$`).MatchString(store.handle) {
		t.Fatalf("generated handle = %q", store.handle)
	}
	if saved.Handle != store.handle || !saved.ShowOnLeaderboard {
		t.Fatalf("saved = %+v", saved)
	}
	if stats.LevelsCleared != 1 || stats.XP != 20 || stats.Lessons != 3 || stats.BestWPM != 61 {
		t.Fatalf("all-time stats = %+v", stats)
	}
	if stats.Week.Lessons != 4 || stats.Week.XP != 40 || stats.Week.BestWPM != 58 {
		t.Fatalf("week stats = %+v", stats.Week)
	}
	if store.weekly.Weekday() != time.Monday || store.weekly.Hour() != 0 || store.weekly.Location() != time.UTC {
		t.Fatalf("week start = %v, want Monday 00:00 UTC", store.weekly)
	}
}

func TestPublicProfileHidesPrivate(t *testing.T) {
	store := &fakeStore{
		has:   true,
		saved: profile.Profile{UserID: uuid.New(), Handle: "andrei_1", Visibility: profile.VisibilityPrivate},
	}

	_, _, err := profile.NewService(store, store).Public(context.Background(), "Andrei_1")
	if !apperr.IsKind(err, apperr.KindNotFound) {
		t.Fatalf("Public private error = %v, want not found", err)
	}
}

func TestPublicProfileReturnsPublicStats(t *testing.T) {
	store := &fakeStore{
		has: true,
		saved: profile.Profile{
			UserID:      uuid.New(),
			Handle:      "andrei_1",
			DisplayName: "Andrei",
			Visibility:  profile.VisibilityPublic,
		},
		levels: []progress.Level{{Key: "c1l1", Stars: 3, Clears: 1, BestWPM: 72, Seconds: 30}},
		daily:  progress.DailyTotals{Lessons: 1, XP: 20, BestWPM: 72},
	}

	saved, stats, err := profile.NewService(store, store).Public(context.Background(), "  ANDREI_1 ")
	if err != nil {
		t.Fatalf("Public: %v", err)
	}
	if saved.DisplayName != "Andrei" || stats.LevelsCleared != 1 || stats.Week.XP != 20 {
		t.Fatalf("saved = %+v, stats = %+v", saved, stats)
	}
}

func TestUpdateNormalizesChanges(t *testing.T) {
	store := &fakeStore{
		has:   true,
		saved: profile.Profile{UserID: uuid.New(), Handle: "old_handle", Visibility: profile.VisibilityPublic},
	}

	_, _, err := profile.NewService(store, store).Update(context.Background(), store.saved.UserID, profile.Changes{
		Handle:            pointer("  ANDREI_1 "),
		DisplayName:       pointer("  Andrei  "),
		AvatarURL:         pointer(" https://example.com/avatar.png "),
		Visibility:        pointer("PRIVATE"),
		ShowOnLeaderboard: pointer(false),
	})
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	if store.changes.Handle == nil || *store.changes.Handle != "andrei_1" {
		t.Fatalf("handle = %v", store.changes.Handle)
	}
	if store.changes.DisplayName == nil || *store.changes.DisplayName != "Andrei" {
		t.Fatalf("display name = %v", store.changes.DisplayName)
	}
	if store.changes.AvatarURL == nil || *store.changes.AvatarURL != "https://example.com/avatar.png" {
		t.Fatalf("avatar = %v", store.changes.AvatarURL)
	}
	if store.changes.Visibility == nil || *store.changes.Visibility != profile.VisibilityPrivate {
		t.Fatalf("visibility = %v", store.changes.Visibility)
	}
	if store.changes.ShowOnLeaderboard == nil || *store.changes.ShowOnLeaderboard {
		t.Fatalf("show on leaderboard = %v", store.changes.ShowOnLeaderboard)
	}
}

func TestUpdateRejectsInvalidChanges(t *testing.T) {
	cases := []struct {
		name    string
		changes profile.Changes
	}{
		{name: "short handle", changes: profile.Changes{Handle: pointer("ab")}},
		{name: "handle characters", changes: profile.Changes{Handle: pointer("has spaces")}},
		{name: "handle length", changes: profile.Changes{Handle: pointer("a23456789012345678901")}},
		{name: "empty display name", changes: profile.Changes{DisplayName: pointer("   ")}},
		{name: "long display name", changes: profile.Changes{DisplayName: pointer("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")}},
		{name: "avatar scheme", changes: profile.Changes{AvatarURL: pointer("javascript:alert(1)")}},
		{name: "avatar host", changes: profile.Changes{AvatarURL: pointer("https://")}},
		{name: "visibility", changes: profile.Changes{Visibility: pointer("friends")}},
	}

	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			store := &fakeStore{has: true, saved: profile.Profile{UserID: uuid.New(), Handle: "old_handle"}}
			_, _, err := profile.NewService(store, store).Update(context.Background(), store.saved.UserID, test.changes)
			if !apperr.IsKind(err, apperr.KindValidation) {
				t.Fatalf("error = %v, want validation", err)
			}
			if store.changes.Handle != nil || store.changes.DisplayName != nil {
				t.Fatal("store was updated with invalid changes")
			}
		})
	}
}
