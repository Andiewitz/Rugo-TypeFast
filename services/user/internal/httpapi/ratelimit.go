package httpapi

import (
	"container/list"
	"context"
	"net/http"
	"strconv"
	"sync"
	"time"

	"golang.org/x/time/rate"

	"typefast/services/user/internal/apperr"
)

// Every is the time to replenish one token. A zero wait admits the request.
type Policy struct {
	Every time.Duration
	Burst int
}
type Decision struct {
	RetryAfter time.Duration
	Degraded   bool
}
type Limiter interface {
	Take(context.Context, string, Policy) Decision
}

type bucket struct {
	key    string
	tokens *rate.Limiter
}
type localLimiter struct {
	enabled bool
	mu      sync.Mutex
	entries map[string]*list.Element
	recency list.List
	now     func() time.Time
}

const bucketCap = 10000

func newLimiter(enabled bool) *localLimiter {
	return &localLimiter{enabled: enabled, entries: make(map[string]*list.Element), now: time.Now}
}

// Keep a bounded LRU. Updating a bucket never walks the map, including at
// capacity. This is also the fallback when a shared limiter is unavailable.
func (l *localLimiter) Take(_ context.Context, key string, p Policy) Decision {
	if !l.enabled {
		return Decision{}
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	entry := l.entries[key]
	if entry == nil {
		if len(l.entries) == bucketCap {
			old := l.recency.Back()
			delete(l.entries, old.Value.(bucket).key)
			l.recency.Remove(old)
		}
		entry = l.recency.PushFront(bucket{key, rate.NewLimiter(rate.Every(p.Every), p.Burst)})
		l.entries[key] = entry
	} else {
		l.recency.MoveToFront(entry)
	}
	tokens := entry.Value.(bucket).tokens
	now := l.now()
	if tokens.AllowN(now, 1) {
		return Decision{}
	}
	wait := time.Duration((1 - tokens.TokensAt(now)) * float64(p.Every))
	return Decision{RetryAfter: max(time.Nanosecond, wait)}
}

func (s *Server) admit(w http.ResponseWriter, r *http.Request, key string, p Policy) bool {
	d := s.limiter.Take(r.Context(), key, p)
	if s.metrics != nil {
		s.metrics.ObserveLimit(d.Degraded, d.RetryAfter > 0)
	}
	if d.RetryAfter == 0 {
		return true
	}
	seconds := (d.RetryAfter + time.Second - 1) / time.Second
	w.Header().Set("Retry-After", strconv.Itoa(int(seconds)))
	writeError(w, r, apperr.New(apperr.KindRateLimited, "rate_limited", "Too many requests. Try again later."), s.logger)
	return false
}

func (s *Server) rateLimit(every time.Duration, burst int, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Pattern contains the registered method and placeholders, never a handle
		// or a level key. Different resources cannot create unlimited buckets.
		if s.admit(w, r, "ip:"+r.Pattern+":"+clientIP(r, s.config), Policy{every, burst}) {
			next.ServeHTTP(w, r)
		}
	})
}

// A signed-in learner has an independent budget on each route even when
// several learners share one network. Apply after signature verification.
func accountPolicy(r *http.Request) Policy {
	switch r.Pattern {
	case "POST /v1/progress/completions":
		return Policy{2 * time.Second, 10}
	case "PUT /v1/progress":
		return Policy{2 * time.Second, 5}
	case "POST /v1/auth/cognito/link":
		return Policy{6 * time.Second, 5}
	}
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		return Policy{200 * time.Millisecond, 20}
	}
	return Policy{time.Second, 5}
}
