package league

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/profile"
	"typefast/services/user/internal/progress"
)

func TestBatchClosesBeforeReadAndChecksVisibilityAgain(t *testing.T) {
	id := uuid.New()
	day := time.Now().UTC()
	scores := &fakeProgress{rows: []progress.DailyBoardEntry{{UserID: id, Lessons: 1}}}
	identities := &fakeProfiles{profiles: []profile.Profile{{UserID: id, Visibility: profile.VisibilityPublic, ShowOnLeaderboard: true}}}
	s := NewService(identities, scores)
	scheduled := make(chan func(), 2)
	observed := make(chan bool, 2)
	s.pages.schedule = func(_ time.Duration, read func()) { scheduled <- read }
	s.SetPageRecorder(func(joined bool) { observed <- joined })
	result := make(chan *page, 2)
	read := func() {
		p, err := s.readPage(t.Context(), day, nil, false)
		if err != nil {
			t.Error(err)
		}
		result <- p
	}
	go read()
	run := <-scheduled
	if <-observed {
		t.Fatal("first read joined another batch")
	}
	go read()
	if !<-observed {
		t.Fatal("second read should join")
	}
	run()
	first := <-result
	if first != <-result || len(first.visible) != 1 {
		t.Fatal("expected one shared public page")
	}
	identities.profiles[0].Visibility = profile.VisibilityPrivate
	scores.rows = []progress.DailyBoardEntry{{UserID: id, Lessons: 2}}
	go read()
	if <-observed {
		t.Fatal("served stale page")
	}
	(<-scheduled)()
	next := <-result
	if next.scores[0].Lessons != 2 || len(next.visible) != 0 {
		t.Fatal("stale score or withdrawn identity")
	}
}

func TestCancelOneReaderKeepsOthers(t *testing.T) {
	s := NewService(&fakeProfiles{}, &fakeProgress{})
	day := time.Now().UTC()
	var run func()
	s.pages.schedule = func(_ time.Duration, read func()) { run = read }
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := s.readPage(ctx, day, nil, false); err != context.Canceled {
		t.Fatal(err)
	}
	s.SetPageRecorder(func(joined bool) {
		if !joined {
			t.Fatal("lost scheduled read")
		}
		run()
	})
	if _, err := s.readPage(t.Context(), day, nil, false); err != nil {
		t.Fatal(err)
	}
}

func TestOnlyFirstPageWaitsForOtherLearners(t *testing.T) {
	row := progress.DailyBoardEntry{UserID: uuid.New()}
	s := NewService(&fakeProfiles{}, &fakeProgress{rows: []progress.DailyBoardEntry{row}})
	var delays []time.Duration
	s.pages.schedule = func(d time.Duration, read func()) { delays = append(delays, d); read() }
	day := time.Now().UTC()
	for _, cursor := range []*progress.DailyBoardEntry{nil, nil, &row} {
		if _, err := s.readPage(t.Context(), day, cursor, cursor != nil); err != nil {
			t.Fatal(err)
		}
	}
	if len(delays) != 3 || delays[0] != time.Millisecond || delays[1] != 32*time.Millisecond || delays[2] != time.Millisecond {
		t.Fatalf("unexpected grouping delays: %v", delays)
	}
}

func TestDeepRankProjectionAndWithdrawal(t *testing.T) {
	ids := &fakeProfiles{}
	scores := &fakeProgress{totals: progress.DailyTotals{Lessons: 1}}
	const count = pageSize + rankPageSize + 1
	for i := range count {
		id := uuid.New()
		saved := publicProfile(id, id.String())
		ids.profiles = append(ids.profiles, saved)
		scores.rows = append(scores.rows, progress.DailyBoardEntry{UserID: id, Lessons: count - i})
	}
	ids.own = ids.profiles[count-1]
	s := NewService(ids, scores)
	for i := range 2 {
		if i == 1 {
			ids.profiles[pageSize].Visibility = profile.VisibilityPrivate
		}
		board, err := s.Daily(t.Context(), ids.own.UserID)
		if err != nil {
			t.Fatal(err)
		}
		if len(board.Entries) != Top || board.Me.Rank != count-i || ids.rankQueries != 2*(i+1) {
			t.Fatalf("rank %d, entries %d, rank reads %d", board.Me.Rank, len(board.Entries), ids.rankQueries)
		}
	}
}

func TestRankOnlyDoesNotJoinProfileRead(t *testing.T) {
	row := progress.DailyBoardEntry{UserID: uuid.New()}
	s := NewService(&fakeProfiles{}, &fakeProgress{rows: []progress.DailyBoardEntry{row}})
	scheduled := make(chan func(), 2)
	s.pages.schedule = func(_ time.Duration, read func()) { scheduled <- read }
	day := time.Now().UTC()
	cursor := &row
	results := make(chan *page, 2)
	for _, rankOnly := range []bool{false, true} {
		go func() { p, _ := s.readPage(t.Context(), day, cursor, rankOnly); results <- p }()
	}
	var runs []func()
	for range 2 {
		select {
		case run := <-scheduled:
			runs = append(runs, run)
		case <-time.After(time.Second):
			t.Fatal("rank-only and full projections coalesced")
		}
	}
	for _, run := range runs {
		run()
	}
	if (<-results).limit == (<-results).limit {
		t.Fatal("expected distinct projections")
	}
}
