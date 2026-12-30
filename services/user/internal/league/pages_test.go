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
	scheduled := make(chan func(), 1)
	s.pages.schedule = func(_ time.Duration, read func()) { scheduled <- read }
	joined := make(chan bool, 2)
	s.SetPageRecorder(func(shared bool) { joined <- shared })
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 2)
	read := func(ctx context.Context) { _, err := s.readPage(ctx, day, nil, false); done <- err }
	go read(ctx)
	run := <-scheduled
	go read(t.Context())
	if <-joined || !<-joined {
		t.Fatal("expected a shared page")
	}
	cancel()
	if err := <-done; err != context.Canceled {
		t.Fatal(err)
	}
	run()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestCanceledTimerCannotRemoveReplacementBatch(t *testing.T) {
	scores := &fakeProgress{}
	s := NewService(&fakeProfiles{}, scores)
	scheduled := make(chan func(), 2)
	s.pages.schedule = func(_ time.Duration, read func()) { scheduled <- read }
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	day := time.Now().UTC()
	done := make(chan error, 2)
	read := func(ctx context.Context) { _, err := s.readPage(ctx, day, nil, false); done <- err }
	go read(ctx)
	old := <-scheduled
	cancel()
	if err := <-done; err != context.Canceled {
		t.Fatal(err)
	}
	go read(t.Context())
	next := <-scheduled
	old()
	if scores.gotLimit != 0 {
		t.Fatal("abandoned batch ran SQL")
	}
	next()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("replacement lost")
	}
}

type blockingScores struct {
	*fakeProgress
	started chan context.Context
}

func (b blockingScores) DailyLeaderboard(ctx context.Context, _ time.Time, _ int, _ *progress.DailyBoardEntry, beforeRead func()) ([]progress.DailyBoardEntry, error) {
	if beforeRead != nil {
		beforeRead()
	}
	b.started <- ctx
	<-ctx.Done()
	return nil, ctx.Err()
}

func TestLastReaderCancelsRunningPage(t *testing.T) {
	scores := blockingScores{&fakeProgress{}, make(chan context.Context, 1)}
	s := NewService(&fakeProfiles{}, scores)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() { _, err := s.readPage(ctx, time.Now().UTC(), nil, false); done <- err }()
	query := <-scores.started
	cancel()
	if err := <-done; err != context.Canceled {
		t.Fatal(err)
	}
	select {
	case <-query.Done():
		if query.Err() != context.Canceled {
			t.Fatal(query.Err())
		}
	case <-time.After(time.Second):
		t.Fatal("query survived disconnect")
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
	const count = pageSize + deepRankPageSize + 1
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

func TestSparseBoardRequiresCompleteCandidateSet(t *testing.T) {
	for _, n := range []int{1, pageSize, pageSize + 1} {
		ids := &fakeProfiles{}
		scores := &fakeProgress{totals: progress.DailyTotals{Lessons: 1}}
		for range pageSize * 4 {
			scores.rows = append(scores.rows, progress.DailyBoardEntry{UserID: uuid.New(), Lessons: 2})
		}
		for range n {
			id := uuid.New()
			ids.own = publicProfile(id, id.String())
			ids.profiles = append(ids.profiles, ids.own)
			scores.rows = append(scores.rows, progress.DailyBoardEntry{UserID: id, Lessons: 1})
		}
		board, err := NewService(ids, scores).Daily(t.Context(), ids.own.UserID)
		if err != nil || board.Me.Rank != n || len(board.Entries) != min(n, Top) {
			t.Fatalf("population %d: %+v, %v", n, board, err)
		}
		if n <= pageSize && (scores.pageReads != 1 || scores.memberReads != 1) {
			t.Fatalf("expected one page and one member read, got %d and %d", scores.pageReads, scores.memberReads)
		}
		if n > pageSize && scores.memberReads != 0 {
			t.Fatal("used incomplete candidate set")
		}
	}
}

type withdrawingProfiles struct{ *fakeProfiles }

func (p withdrawingProfiles) PublicLeagueIDs(ctx context.Context, limit int) ([]uuid.UUID, error) {
	candidates, err := p.fakeProfiles.PublicLeagueIDs(ctx, limit)
	p.profiles[0].ShowOnLeaderboard = false
	return candidates, err
}

func TestSparseBoardRechecksConsentAfterReadingScores(t *testing.T) {
	id := uuid.New()
	withdrawn := publicProfile(id, "withdrawn")
	ids := withdrawingProfiles{&fakeProfiles{profiles: []profile.Profile{withdrawn}}}
	scores := &fakeProgress{rows: []progress.DailyBoardEntry{{UserID: id, Lessons: 9}}}
	for range pageSize {
		scores.rows = append(scores.rows, progress.DailyBoardEntry{UserID: uuid.New(), Lessons: 1})
	}
	board, err := NewService(ids, scores).Daily(t.Context(), uuid.New())
	if err != nil || len(board.Entries) != 0 || scores.memberReads != 1 {
		t.Fatalf("stale membership: %+v, %v", board, err)
	}
}
