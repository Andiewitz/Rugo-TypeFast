package league

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/profile"
	"typefast/services/user/internal/progress"
)

type fakeProfiles struct {
	own          profile.Profile
	ownErr       error
	ownCalls     int
	profiles     []profile.Profile
	directoryErr error
	directoryIDs []uuid.UUID
	rankQueries  int
}

func (f *fakeProfiles) Own(_ context.Context, _ uuid.UUID) (profile.Profile, error) {
	f.ownCalls++
	if f.ownErr != nil {
		return profile.Profile{}, f.ownErr
	}
	return f.own, nil
}

func (f *fakeProfiles) LeaderboardProfiles(_ context.Context, userIDs []uuid.UUID) ([]profile.Profile, error) {
	f.directoryIDs = append([]uuid.UUID(nil), userIDs...)
	if f.directoryErr != nil {
		return nil, f.directoryErr
	}
	wanted := make(map[uuid.UUID]struct{}, len(userIDs))
	for _, id := range userIDs {
		wanted[id] = struct{}{}
	}
	out := make([]profile.Profile, 0, len(f.profiles))
	for _, candidate := range f.profiles {
		if _, ok := wanted[candidate.UserID]; ok {
			out = append(out, candidate)
		}
	}
	return out, nil
}

type fakeProgress struct {
	memberReads int
	pageReads   int
	rows        []progress.DailyBoardEntry
	rowsErr     error
	totals      progress.DailyTotals
	totalsErr   error
	gotDay      time.Time
	gotLimit    int
	gotTotalDay time.Time
	gotTotalID  uuid.UUID
}

func (f *fakeProgress) DailyLeaderboard(_ context.Context, day time.Time, limit int, after *progress.DailyBoardEntry, beforeRead func()) ([]progress.DailyBoardEntry, error) {
	if beforeRead != nil {
		beforeRead()
	}
	f.gotDay, f.gotLimit = day, limit
	f.pageReads++
	if f.rowsErr != nil {
		return nil, f.rowsErr
	}
	start := 0
	if after != nil {
		for start < len(f.rows) && f.rows[start].UserID != after.UserID {
			start++
		}
		if start == len(f.rows) {
			panic("unknown cursor")
		}
		start++
	}
	return f.rows[start:min(start+limit, len(f.rows))], nil
}

func (f *fakeProgress) DailyTotalsForUser(_ context.Context, userID uuid.UUID, day time.Time) (progress.DailyTotals, error) {
	f.gotTotalID, f.gotTotalDay = userID, day
	if f.totalsErr != nil {
		return progress.DailyTotals{}, f.totalsErr
	}
	return f.totals, nil
}

func publicProfile(id uuid.UUID, handle string) profile.Profile {
	return profile.Profile{
		UserID:            id,
		Handle:            handle,
		DisplayName:       handle,
		Visibility:        profile.VisibilityPublic,
		ShowOnLeaderboard: true,
	}
}

func TestDailyBoardRanksPublicOptedInAndResetsAtUTC(t *testing.T) {
	now := time.Date(2026, 12, 17, 15, 30, 0, 0, time.UTC)
	alice := uuid.MustParse("00000000-0000-0000-0000-000000000001")
	bob := uuid.MustParse("00000000-0000-0000-0000-000000000002")
	private := uuid.MustParse("00000000-0000-0000-0000-000000000003")
	optedOut := uuid.MustParse("00000000-0000-0000-0000-000000000004")
	missing := uuid.MustParse("00000000-0000-0000-0000-000000000005")

	own := publicProfile(alice, "alice")
	hidden := publicProfile(private, "private_typist")
	hidden.Visibility = profile.VisibilityPrivate
	optedOutProfile := publicProfile(optedOut, "quiet_typist")
	optedOutProfile.ShowOnLeaderboard = false

	profiles := &fakeProfiles{
		own: own,
		profiles: []profile.Profile{
			own,
			publicProfile(bob, "bob"),
			hidden,
			optedOutProfile,
		},
	}
	progressStore := &fakeProgress{
		rows: []progress.DailyBoardEntry{
			{UserID: private, Lessons: 10, XP: 200, BestWPM: 90},
			{UserID: alice, Lessons: 4, XP: 40, BestWPM: 62},
			{UserID: bob, Lessons: 4, XP: 40, BestWPM: 58},
			{UserID: optedOut, Lessons: 4, XP: 20, BestWPM: 50},
			{UserID: missing, Lessons: 1, XP: 20, BestWPM: 30},
		},
		totals: progress.DailyTotals{Lessons: 4, XP: 40, BestWPM: 62},
	}
	service := NewService(profiles, progressStore)
	service.now = func() time.Time { return now }

	board, err := service.Daily(context.Background(), alice)
	if err != nil {
		t.Fatalf("Daily: %v", err)
	}
	if profiles.ownCalls != 1 {
		t.Fatalf("Own calls = %d, want 1", profiles.ownCalls)
	}
	if want := time.Date(2026, 12, 17, 0, 0, 0, 0, time.UTC); !board.Day.Equal(want) {
		t.Fatalf("Day = %v, want %v", board.Day, want)
	}
	if want := time.Date(2026, 12, 18, 0, 0, 0, 0, time.UTC); !board.ResetsAt.Equal(want) {
		t.Fatalf("ResetsAt = %v, want %v", board.ResetsAt, want)
	}
	if !progressStore.gotDay.Equal(board.Day) || progressStore.gotLimit != pageSize {
		t.Fatalf("progress query day=%v limit=%d, want %v/%d", progressStore.gotDay, progressStore.gotLimit, board.Day, pageSize)
	}
	if len(profiles.directoryIDs) != 5 {
		t.Fatalf("directory ids = %v, want all 5 daily rows", profiles.directoryIDs)
	}
	if len(board.Entries) != 2 {
		t.Fatalf("entries = %+v, want alice and bob only", board.Entries)
	}
	if board.Entries[0].Rank != 1 || board.Entries[0].Handle != "alice" || board.Entries[0].Lessons != 4 || board.Entries[0].BestWPM != 62 {
		t.Fatalf("rank 1 = %+v", board.Entries[0])
	}
	if board.Entries[1].Rank != 2 || board.Entries[1].Handle != "bob" || board.Entries[1].Lessons != 4 || board.Entries[1].BestWPM != 58 {
		t.Fatalf("rank 2 = %+v", board.Entries[1])
	}
	for _, entry := range board.Entries {
		if entry.Handle == "private_typist" || entry.Handle == "quiet_typist" || entry.Handle == "" {
			t.Fatalf("hidden account leaked into entries: %+v", board.Entries)
		}
	}
	if !board.Me.OptedIn || board.Me.Rank != 1 || board.Me.Handle != "alice" {
		t.Fatalf("me = %+v, want opted in at rank 1", board.Me)
	}
	if board.Me.Lessons != 4 || board.Me.XP != 40 || board.Me.BestWPM != 62 {
		t.Fatalf("me totals = %+v", board.Me)
	}
	if progressStore.gotTotalID != alice || !progressStore.gotTotalDay.Equal(board.Day) {
		t.Fatalf("own totals query user=%v day=%v", progressStore.gotTotalID, progressStore.gotTotalDay)
	}
}

func TestDailyBoardKeepsOwnRankOutsideTop(t *testing.T) {
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	rows := make([]progress.DailyBoardEntry, 0, 24)
	profiles := make([]profile.Profile, 0, 24)
	var ownID uuid.UUID
	for i := 0; i < 24; i++ {
		id := uuid.MustParse(uuid.NewSHA1(uuid.NameSpaceOID, []byte{byte(i)}).String())
		handle := "typist" + string(rune('a'+i))
		profiles = append(profiles, publicProfile(id, handle))
		rows = append(rows, progress.DailyBoardEntry{
			UserID:  id,
			Lessons: 100 - i,
			XP:      (100 - i) * 20,
			BestWPM: 80 - i,
		})
		if i == 20 {
			ownID = id
		}
	}
	store := &fakeProfiles{
		own:      publicProfile(ownID, "typistu"),
		profiles: profiles,
	}
	progressStore := &fakeProgress{rows: rows, totals: progress.DailyTotals{Lessons: 80, XP: 1600, BestWPM: 60}}
	service := NewService(store, progressStore)
	service.now = func() time.Time { return now }

	board, err := service.Daily(context.Background(), ownID)
	if err != nil {
		t.Fatalf("Daily: %v", err)
	}
	if len(board.Entries) != Top {
		t.Fatalf("entries = %d, want %d", len(board.Entries), Top)
	}
	if board.Entries[Top-1].Rank != Top {
		t.Fatalf("last paused rank = %d, want %d", board.Entries[Top-1].Rank, Top)
	}
	for i, entry := range board.Entries {
		if entry.Rank != i+1 {
			t.Fatalf("entries[%d].Rank = %d, want %d", i, entry.Rank, i+1)
		}
	}
	if !board.Me.OptedIn || board.Me.Rank != 21 {
		t.Fatalf("me = %+v, want opted in at rank 21", board.Me)
	}
	if board.Me.Lessons != 80 {
		t.Fatalf("me lessons = %d, want own totals 80", board.Me.Lessons)
	}
}

func TestDailyBoardHidesOptedOutAndPrivateAccounts(t *testing.T) {
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	other := uuid.MustParse("00000000-0000-0000-0000-000000000010")
	ownID := uuid.MustParse("00000000-0000-0000-0000-000000000011")

	cases := []struct {
		name string
		own  profile.Profile
	}{
		{
			name: "leaderboard opt-out",
			own: func() profile.Profile {
				p := publicProfile(ownID, "hidden_one")
				p.ShowOnLeaderboard = false
				return p
			}(),
		},
		{
			name: "private profile with opt-in checked",
			own: func() profile.Profile {
				p := publicProfile(ownID, "hidden_one")
				p.Visibility = profile.VisibilityPrivate
				return p
			}(),
		},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			store := &fakeProfiles{
				own:      test.own,
				profiles: []profile.Profile{publicProfile(other, "visible_one"), test.own},
			}
			progressStore := &fakeProgress{
				rows: []progress.DailyBoardEntry{
					{UserID: ownID, Lessons: 9, XP: 180, BestWPM: 90},
					{UserID: other, Lessons: 2, XP: 40, BestWPM: 45},
				},
				totals: progress.DailyTotals{Lessons: 9, XP: 180, BestWPM: 90},
			}
			service := NewService(store, progressStore)
			service.now = func() time.Time { return now }

			board, err := service.Daily(context.Background(), ownID)
			if err != nil {
				t.Fatalf("Daily: %v", err)
			}
			if len(board.Entries) != 1 || board.Entries[0].Handle != "visible_one" || board.Entries[0].Rank != 1 {
				t.Fatalf("entries = %+v, want only visible_one at rank 1", board.Entries)
			}
			if board.Me.OptedIn || board.Me.Rank != 0 {
				t.Fatalf("me = %+v, want opted out with no rank", board.Me)
			}
			if board.Me.Handle != "hidden_one" || board.Me.Lessons != 9 || board.Me.XP != 180 || board.Me.BestWPM != 90 {
				t.Fatalf("me = %+v, want own identity and totals", board.Me)
			}
		})
	}
}

func TestDailyBoardUsesUTCBoundary(t *testing.T) {
	// 23:30 on Dec 17 at UTC-2 is 01:30 on Dec 18 UTC: the board must use
	// Dec 18 and reset at the next UTC midnight, not local midnight.
	zone := time.FixedZone("UTC-2", -2*60*60)
	now := time.Date(2026, 12, 17, 23, 30, 0, 0, zone)
	ownID := uuid.MustParse("00000000-0000-0000-0000-000000000020")
	own := publicProfile(ownID, "night_owl")
	store := &fakeProfiles{own: own, profiles: []profile.Profile{own}}
	progressStore := &fakeProgress{rows: []progress.DailyBoardEntry{{UserID: ownID, Lessons: 1, XP: 20, BestWPM: 40}}}
	service := NewService(store, progressStore)
	service.now = func() time.Time { return now }

	board, err := service.Daily(context.Background(), ownID)
	if err != nil {
		t.Fatalf("Daily: %v", err)
	}
	wantDay := time.Date(2026, 12, 18, 0, 0, 0, 0, time.UTC)
	if !board.Day.Equal(wantDay) {
		t.Fatalf("Day = %v, want %v", board.Day, wantDay)
	}
	if want := wantDay.AddDate(0, 0, 1); !board.ResetsAt.Equal(want) {
		t.Fatalf("ResetsAt = %v, want %v", board.ResetsAt, want)
	}
	if !progressStore.gotDay.Equal(wantDay) {
		t.Fatalf("progress day = %v, want %v", progressStore.gotDay, wantDay)
	}
}

func TestDailyBoardEmptyDayReturnsEmptyEntries(t *testing.T) {
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	ownID := uuid.MustParse("00000000-0000-0000-0000-000000000030")
	own := publicProfile(ownID, "new_typist")
	store := &fakeProfiles{own: own}
	progressStore := &fakeProgress{}
	service := NewService(store, progressStore)
	service.now = func() time.Time { return now }

	board, err := service.Daily(context.Background(), ownID)
	if err != nil {
		t.Fatalf("Daily: %v", err)
	}
	if board.Entries == nil || len(board.Entries) != 0 {
		t.Fatalf("entries = %#v, want an empty non-nil slice", board.Entries)
	}
	if len(store.directoryIDs) != 0 {
		t.Fatalf("directory was called with %v, want no call for empty rows", store.directoryIDs)
	}
	if !board.Me.OptedIn || board.Me.Rank != 0 || board.Me.Lessons != 0 {
		t.Fatalf("me = %+v, want opted-in learner with no rank or lessons yet", board.Me)
	}
}

func TestDailyBoardPropagatesStorageUnavailable(t *testing.T) {
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	ownID := uuid.MustParse("00000000-0000-0000-0000-000000000040")
	own := publicProfile(ownID, "offline_typist")
	store := &fakeProfiles{own: own}
	progressStore := &fakeProgress{rowsErr: apperr.Unavailable("progress storage is not configured")}
	service := NewService(store, progressStore)
	service.now = func() time.Time { return now }

	if _, err := service.Daily(context.Background(), ownID); !apperr.IsKind(err, apperr.KindUnavailable) {
		t.Fatalf("Daily error = %v, want unavailable", err)
	}

	ownErr := apperr.Unavailable("identity storage is not configured")
	store.ownErr = ownErr
	progressStore.rowsErr = nil
	if _, err := service.Daily(context.Background(), ownID); !apperr.IsKind(err, apperr.KindUnavailable) {
		t.Fatalf("Daily own error = %v, want unavailable", err)
	}
}

func TestDeepStandingsAfterHiddenPlayers(t *testing.T) {
	store := &fakeProgress{totals: progress.DailyTotals{Lessons: 1}}
	profiles := &fakeProfiles{}
	for i := range 800 {
		id := uuid.New()
		store.rows = append(store.rows, progress.DailyBoardEntry{UserID: id, Lessons: 800 - i})
		saved := publicProfile(id, id.String())
		if i < 520 {
			saved.ShowOnLeaderboard = false
		}
		if i == 778 {
			profiles.own = saved
		}
		profiles.profiles = append(profiles.profiles, saved)
	}
	board, err := NewService(profiles, store).Daily(context.Background(), profiles.own.UserID)
	if err != nil {
		t.Fatal(err)
	}
	if len(board.Entries) != Top || board.Me.Rank != 259 || board.Entries[0].Lessons != 280 {
		t.Fatalf("unexpected standings after 520 hidden profiles: %+v", board)
	}
	for i, entry := range board.Entries {
		if entry.Rank != i+1 || entry.Handle != profiles.profiles[i+520].Handle {
			t.Fatalf("rank %d: %+v", i+1, entry)
		}
	}
}

func (f *fakeProfiles) LeaderboardMemberIDs(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]struct{}, error) {
	f.rankQueries++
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

func (f *fakeProfiles) PublicLeagueIDs(_ context.Context, limit int) ([]uuid.UUID, error) {
	var ids []uuid.UUID
	for _, p := range f.profiles {
		if p.Visibility == profile.VisibilityPublic && p.ShowOnLeaderboard {
			ids = append(ids, p.UserID)
			if len(ids) == limit {
				break
			}
		}
	}
	return ids, nil
}

func (f *fakeProgress) DailyForMembers(_ context.Context, _ time.Time, ids []uuid.UUID) ([]progress.DailyBoardEntry, error) {
	f.memberReads++
	wanted := map[uuid.UUID]bool{}
	for _, id := range ids {
		wanted[id] = true
	}
	var rows []progress.DailyBoardEntry
	for _, row := range f.rows {
		if wanted[row.UserID] {
			rows = append(rows, row)
		}
	}
	return rows, nil
}
