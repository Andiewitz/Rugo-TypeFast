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
	rankOnly  bool
	cursor    progress.DailyBoardEntry
}

type page struct {
	// The queue mutex protects readers, including after dispatch.
	readers  int
	cancel   context.CancelFunc
	ready    chan struct{}
	limit    int
	complete bool
	members  map[uuid.UUID]struct{}
	scores   []progress.DailyBoardEntry
	visible  map[uuid.UUID]profile.Profile
	err      error
}

type pageQueue struct {
	mu        sync.Mutex
	waiting   map[pageKey]*page
	lastStart time.Time
	schedule  func(time.Duration, func())
	observe   func(bool)
}

func newPageQueue() pageQueue {
	return pageQueue{
		waiting:  make(map[pageKey]*page),
		schedule: func(delay time.Duration, read func()) { time.AfterFunc(delay, read) },
	}
}

// SetPageRecorder records whether the caller joined a pending batch.
// Configure it before serving requests.
func (s *Service) SetPageRecorder(observe func(bool)) { s.pages.observe = observe }

func (s *Service) readPage(ctx context.Context, day time.Time, after *progress.DailyBoardEntry, rankOnly bool) (*page, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	key := pageKey{day: day, rankOnly: rankOnly}
	if after != nil {
		key.hasCursor = true
		key.cursor = *after
	}
	q := &s.pages
	q.mu.Lock()
	delay := time.Millisecond
	var read context.Context
	batch, joined := q.waiting[key]
	if !joined {
		batch = &page{ready: make(chan struct{})}
		read, batch.cancel = context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		q.waiting[key] = batch
		// Let nearby board opens share the first page under load. Later
		// pages already have a synchronized group and need no extra wait.
		if !key.hasCursor {
			now := time.Now()
			if now.Sub(q.lastStart) < 100*time.Millisecond {
				delay = 32 * time.Millisecond
			}
			q.lastStart = now
		}
	}
	batch.readers++
	q.mu.Unlock()
	if q.observe != nil {
		q.observe(joined)
	}
	if !joined {
		q.schedule(delay, func() {
			defer close(batch.ready)
			defer batch.cancel()
			seal := func() {
				q.mu.Lock()
				if q.waiting[key] == batch {
					delete(q.waiting, key)
				}
				q.mu.Unlock()
			}
			// Checkout may fail before the first query. Never retain
			// an error, or remove a newer group for the same cursor.
			defer seal()
			if err := read.Err(); err != nil {
				batch.err = err
				return
			}
			batch.err = s.fillPage(read, key, batch, seal)
		})
	}
	select {
	case <-ctx.Done():
		q.mu.Lock()
		batch.readers--
		if batch.readers == 0 {
			if q.waiting[key] == batch {
				delete(q.waiting, key)
			}
			batch.cancel()
		}
		q.mu.Unlock()
		return nil, ctx.Err()
	case <-batch.ready:
		return batch, batch.err
	}
}

func (s *Service) fillPage(ctx context.Context, key pageKey, batch *page, seal func()) error {
	var after *progress.DailyBoardEntry
	if key.hasCursor {
		after = &key.cursor
	}
	batch.limit = pageSize
	if key.rankOnly {
		batch.limit = rankPageSize
		if key.hasCursor {
			batch.limit = deepRankPageSize
		}
	}
	rows, err := s.progress.DailyLeaderboard(ctx, key.day, batch.limit, after, seal)
	if err != nil || len(rows) == 0 {
		return err
	}
	if err := s.identify(ctx, batch, rows, key.rankOnly); err != nil {
		return err
	}
	if key.hasCursor || len(rows) < batch.limit || len(batch.visible)+len(batch.members) >= Top {
		return nil
	}

	// Scores can be overwhelmingly private. Only invert the lookup when
	// the entire public population fits. Never rank against a prefix.
	candidates, err := s.profiles.PublicLeagueIDs(ctx, pageSize+1)
	if err != nil || len(candidates) > pageSize {
		return err
	}
	selected, err := s.progress.DailyForMembers(ctx, key.day, candidates)
	if err != nil {
		return err
	}
	batch.complete = true
	return s.identify(ctx, batch, selected, key.rankOnly)
}

func (s *Service) identify(ctx context.Context, batch *page, rows []progress.DailyBoardEntry, rankOnly bool) error {
	ids := make([]uuid.UUID, len(rows))
	for i, row := range rows {
		ids[i] = row.UserID
	}
	batch.scores = rows
	if rankOnly {
		members, err := s.profiles.LeaderboardMemberIDs(ctx, ids)
		batch.members = members
		return err
	}
	visible, err := s.profiles.LeaderboardProfiles(ctx, ids)
	if err != nil {
		return err
	}
	batch.visible = make(map[uuid.UUID]profile.Profile, len(visible))
	for _, saved := range visible {
		if saved.Visibility == profile.VisibilityPublic && saved.ShowOnLeaderboard {
			batch.visible[saved.UserID] = saved
		}
	}
	return nil
}

// Each UTC day has at most one row per account. The membership lookup
// returns the eligible subset of exactly those rows. Readers outside that
// subset can count the entire page without walking its scores again.
func (p *page) findRank(id uuid.UUID, rank int, me *Me) bool {
	if _, ok := p.members[id]; !ok {
		return false
	}
	for _, row := range p.scores {
		if _, ok := p.members[row.UserID]; !ok {
			continue
		}
		rank++
		if row.UserID == id {
			me.setRank(rank, row)
			return true
		}
	}
	return false
}
