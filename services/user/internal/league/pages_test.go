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
	s.pages.schedule = func(read func()) { scheduled <- read }
	s.SetPageRecorder(func(joined bool) { observed <- joined })
	result := make(chan *page, 2)
	read := func() {
		p, err := s.readPage(t.Context(), day, nil)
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
	s.pages.schedule = func(read func()) { run = read }
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := s.readPage(ctx, day, nil); err != context.Canceled {
		t.Fatal(err)
	}
	s.SetPageRecorder(func(joined bool) {
		if !joined {
			t.Fatal("lost scheduled read")
		}
		run()
	})
	if _, err := s.readPage(t.Context(), day, nil); err != nil {
		t.Fatal(err)
	}
}
