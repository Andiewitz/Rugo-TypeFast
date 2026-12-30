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
	record    progress.CourseRecord
	view      progress.RecordView
	recordErr error
	weekly    time.Time
	ensured   uuid.UUID
	handle    string
	changes   profile.Changes
	updatedAt time.Time
	directory []profile.Profile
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
		Visibility:        profile.VisibilityPrivate,
		ShowOnLeaderboard: false,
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

func (f *fakeStore) LeaderboardProfiles(_ context.Context, userIDs []uuid.UUID) ([]profile.Profile, error) {
	wanted := make(map[uuid.UUID]struct{}, len(userIDs))
	for _, id := range userIDs {
		wanted[id] = struct{}{}
	}
	out := make([]profile.Profile, 0, len(f.directory))
	for _, candidate := range f.directory {
		if _, ok := wanted[candidate.UserID]; ok {
			out = append(out, candidate)
		}
	}
	return out, nil
}

func (f *fakeStore) CourseRecord(_ context.Context, _ uuid.UUID, monday time.Time, view progress.RecordView) (progress.CourseRecord, error) {
	f.weekly, f.view = monday, view
	return f.record, f.recordErr
}

func pointer[T any](value T) *T {
	return &value
}

func TestSelfCreatesMissingProfile(t *testing.T) {
	store := &fakeStore{
		record: progress.CourseRecord{LevelsCleared: 1, XP: 20, Lessons: 3, BestWPM: 61,
			Week: progress.WeekStats{Lessons: 4, XP: 40, BestWPM: 58}},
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
	if saved.Handle != store.handle || saved.ShowOnLeaderboard || store.view != progress.OwnerView {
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
	if !store.weekly.IsZero() {
		t.Fatal("private profile triggered a learning read")
	}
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
		record: progress.CourseRecord{LevelsCleared: 1, XP: 20, Lessons: 1, BestWPM: 72,
			Week: progress.WeekStats{Lessons: 1, XP: 20, BestWPM: 72}},
	}

	saved, stats, err := profile.NewService(store, store).Public(context.Background(), "  ANDREI_1 ")
	if err != nil {
		t.Fatalf("Public: %v", err)
	}
	if store.view != progress.PublicView || saved.DisplayName != "Andrei" || stats.LevelsCleared != 1 || stats.Week.XP != 20 {
		t.Fatalf("saved = %+v, stats = %+v", saved, stats)
	}
}

func TestOwnCreatesMissingProfile(t *testing.T) {
	store := &fakeStore{}
	userID := uuid.New()
	saved, err := profile.NewService(store, store).Own(context.Background(), userID)
	if err != nil {
		t.Fatalf("Own: %v", err)
	}
	if store.ensured != userID || saved.UserID != userID || saved.Handle != store.handle {
		t.Fatalf("saved = %+v, ensured = %v", saved, store.ensured)
	}
}

func TestLeaderboardProfilesRequiresPublicAndOptIn(t *testing.T) {
	visible := profile.Profile{UserID: uuid.New(), Handle: "visible_1", Visibility: profile.VisibilityPublic, ShowOnLeaderboard: true}
	private := profile.Profile{UserID: uuid.New(), Handle: "private_1", Visibility: profile.VisibilityPrivate, ShowOnLeaderboard: true}
	optedOut := profile.Profile{UserID: uuid.New(), Handle: "optout_1", Visibility: profile.VisibilityPublic}
	skipped := profile.Profile{UserID: uuid.New(), Handle: "not_requested", Visibility: profile.VisibilityPublic, ShowOnLeaderboard: true}
	store := &fakeStore{
		has:       true,
		saved:     visible,
		directory: []profile.Profile{visible, private, optedOut, skipped},
	}

	saved, err := profile.NewService(store, store).LeaderboardProfiles(context.Background(), []uuid.UUID{visible.UserID, private.UserID, optedOut.UserID})
	if err != nil {
		t.Fatalf("LeaderboardProfiles: %v", err)
	}
	if len(saved) != 1 || saved[0].Handle != "visible_1" {
		t.Fatalf("saved = %+v, want only visible_1", saved)
	}

	empty, err := profile.NewService(store, store).LeaderboardProfiles(context.Background(), nil)
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty ids = %#v, err = %v, want empty slice", empty, err)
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

func TestLearningOutagePreservesProfileAccessAndSave(t *testing.T) {
	id := uuid.New()
	store := &fakeStore{has: true, saved: profile.Profile{UserID: id, Handle: "maya", Visibility: profile.VisibilityPublic},
		recordErr: context.DeadlineExceeded, record: progress.CourseRecord{Lessons: 99}}
	service := profile.NewService(store, store)
	ctx := context.Background()
	check := func(saved profile.Profile, stats profile.Stats, err error) {
		t.Helper()
		if err != nil || saved.Handle != "maya" || stats.Err == nil || stats.Lessons != 0 {
			t.Fatalf("identity lost or partial stats shown: %+v, %+v, %v", saved, stats, err)
		}
	}
	check(service.Self(ctx, id))
	check(service.Public(ctx, "maya"))
	check(service.Update(ctx, id, profile.Changes{Visibility: pointer("private")}))
	if store.changes.Visibility == nil || *store.changes.Visibility != "private" {
		t.Fatal("privacy change did not reach the identity store")
	}
}

func (f *fakeStore) LeaderboardMemberIDs(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]struct{}, error) {
	rows, err := f.LeaderboardProfiles(ctx, ids)
	if err != nil {
		return nil, err
	}
	members := map[uuid.UUID]struct{}{}
	for _, p := range rows {
		if p.Visibility == profile.VisibilityPublic && p.ShowOnLeaderboard {
			members[p.UserID] = struct{}{}
		}
	}
	return members, nil
}

func (f *fakeStore) PublicLeagueIDs(_ context.Context, limit int) ([]uuid.UUID, error) {
	var ids []uuid.UUID
	for _, p := range f.directory {
		if p.Visibility == profile.VisibilityPublic && p.ShowOnLeaderboard {
			ids = append(ids, p.UserID)
			if len(ids) == limit {
				break
			}
		}
	}
	return ids, nil
}
