package course

import (
	"context"
	"sync"
	"time"
)

// CachedReader retains only published, immutable source data. Callers must
// treat returned slices as read-only. The HTTP layer assembles new rounds.
type CachedReader struct {
	source  Reader
	lessons cache[lessonKey, LessonDetail]
	current cache[string, Edition]
}

type lessonKey struct{ edition, level string }

type entry[V any] struct {
	ready   chan struct{}
	value   V
	err     error
	expires time.Time
}

type cache[K comparable, V any] struct {
	mu          sync.Mutex
	entries     map[K]*entry[V]
	capacity    int
	ttl         time.Duration
	now         func() time.Time
	observe     func(string)
	observeLoad func(time.Duration)
}

func newCache[K comparable, V any](capacity int, ttl time.Duration, observe func(string)) cache[K, V] {
	return cache[K, V]{entries: make(map[K]*entry[V]), capacity: capacity, ttl: ttl, now: time.Now, observe: observe}
}

func NewCachedReader(source Reader, observe func(string)) *CachedReader {
	return &CachedReader{
		source:  source,
		lessons: newCache[lessonKey, LessonDetail](128, time.Hour, observe),
		current: newCache[string, Edition](1, time.Minute, observe),
	}
}

func (c *CachedReader) CurrentEdition(ctx context.Context) (Edition, error) {
	return c.current.get(ctx, "current", c.source.CurrentEdition)
}

func (c *CachedReader) Lesson(ctx context.Context, edition, level string) (LessonDetail, error) {
	return c.lessons.get(ctx, lessonKey{edition, level}, func(read context.Context) (LessonDetail, error) {
		return c.source.Lesson(read, edition, level)
	})
}

func (c *cache[K, V]) get(ctx context.Context, key K, load func(context.Context) (V, error)) (V, error) {
	c.mu.Lock()
	e := c.entries[key]
	result := "hit"
	switch {
	case e != nil && e.expires.IsZero():
		result = "joined"
	case e == nil || !c.now().Before(e.expires):
		if e == nil && len(c.entries) == c.capacity && !c.evict() {
			// All slots are still loading. Do not grow the map.
			c.mu.Unlock()
			if c.observe != nil {
				c.observe("bypass")
			}
			return load(ctx)
		}
		e = &entry[V]{ready: make(chan struct{})}
		c.entries[key] = e
		result = "miss"
		// One impatient caller must not cancel the read for all other waiters.
		go c.fill(context.WithoutCancel(ctx), key, e, load)
	}
	c.mu.Unlock()
	if c.observe != nil {
		c.observe(result)
	}
	select {
	case <-ctx.Done():
		var zero V
		return zero, ctx.Err()
	case <-e.ready:
		return e.value, e.err
	}
}

func (c *cache[K, V]) fill(ctx context.Context, key K, e *entry[V], load func(context.Context) (V, error)) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	start := time.Now()
	e.value, e.err = load(ctx)
	if c.observeLoad != nil {
		c.observeLoad(time.Since(start))
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if e.err != nil {
		delete(c.entries, key)
	} else {
		e.expires = c.now().Add(c.ttl)
	}
	close(e.ready)
}

// Remove the oldest completed load, leaving pending readers connected.
func (c *cache[K, V]) evict() bool {
	var key K
	var oldest time.Time
	for k, e := range c.entries {
		if !e.expires.IsZero() && (oldest.IsZero() || e.expires.Before(oldest)) {
			key, oldest = k, e.expires
		}
	}
	if oldest.IsZero() {
		return false
	}
	delete(c.entries, key)
	return true
}

func (c *CachedReader) SetLoadRecorder(record func(time.Duration)) {
	c.current.observeLoad = record
	c.lessons.observeLoad = record
}
