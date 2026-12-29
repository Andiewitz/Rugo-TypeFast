package league

import (
	"context"
	"sync"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/profile"
	"typefast/services/user/internal/progress"
)

// The cursor includes all four sort columns. Only callers already waiting
// when the read starts can share a page. A post-save request always issues
// a new read, even if the previous query has not returned yet.
type pageKey struct {
	day       time.Time
	hasCursor bool
	cursor    progress.DailyBoardEntry
}

type page struct {
	ready   chan struct{}
	scores  []progress.DailyBoardEntry
	visible map[uuid.UUID]profile.Profile
	err     error
}

type pageQueue struct {
	mu       sync.Mutex
	waiting  map[pageKey]*page
	schedule func(func())
	observe  func(bool)
}

func newPageQueue() pageQueue {
	return pageQueue{
		waiting:  make(map[pageKey]*page),
		schedule: func(read func()) { time.AfterFunc(time.Millisecond, read) },
	}
}

// SetPageRecorder records whether the caller joined a pending batch.
// Configure it before serving requests.
func (s *Service) SetPageRecorder(observe func(bool)) { s.pages.observe = observe }

func (s *Service) readPage(ctx context.Context, day time.Time, after *progress.DailyBoardEntry) (*page, error) {
	key := pageKey{day: day}
	if after != nil {
		key.hasCursor = true
		key.cursor = *after
	}
	q := &s.pages
	q.mu.Lock()
	batch, joined := q.waiting[key]
	if !joined {
		batch = &page{ready: make(chan struct{})}
		q.waiting[key] = batch
	}
	q.mu.Unlock()
	if q.observe != nil {
		q.observe(joined)
	}
	if !joined {
		q.schedule(func() {
			q.mu.Lock()
			delete(q.waiting, key)
			q.mu.Unlock()
			defer close(batch.ready)
			read, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
			defer cancel()
			batch.err = s.fillPage(read, key, batch)
		})
	}
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-batch.ready:
		return batch, batch.err
	}
}

func (s *Service) fillPage(ctx context.Context, key pageKey, batch *page) error {
	var after *progress.DailyBoardEntry
	if key.hasCursor {
		after = &key.cursor
	}
	rows, err := s.progress.DailyLeaderboard(ctx, key.day, pageSize, after)
	if err != nil || len(rows) == 0 {
		return err
	}
	ids := make([]uuid.UUID, len(rows))
	for i, row := range rows {
		ids[i] = row.UserID
	}
	visible, err := s.profiles.LeaderboardProfiles(ctx, ids)
	if err != nil {
		return err
	}
	batch.scores = rows
	batch.visible = make(map[uuid.UUID]profile.Profile, len(visible))
	for _, saved := range visible {
		if saved.Visibility == profile.VisibilityPublic && saved.ShowOnLeaderboard {
			batch.visible[saved.UserID] = saved
		}
	}
	return nil
}
