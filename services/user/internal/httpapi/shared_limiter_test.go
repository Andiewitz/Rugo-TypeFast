package httpapi

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
)

// The emulator executes Lua in-process under the race detector. A burst
// can exceed the production network deadline on a busy CI worker. Separate
// budget accounting from the timeout and recovery tests below.
func emulatedLimiter(t *testing.T, db *miniredis.Miniredis, replicas int) *SharedLimiter {
	t.Helper()
	l, err := newSharedLimiter("redis://"+db.Addr(), replicas, discardLogger(), 2*time.Second, 3*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	return l
}

func TestSharedBudget(t *testing.T) {
	db := miniredis.RunT(t)
	now := time.Now()
	db.SetTime(now)
	replicas := make([]*SharedLimiter, 2)
	for i := range replicas {
		replicas[i] = emulatedLimiter(t, db, 2)
	}
	p := Policy{Every: time.Second, Burst: 10}
	key := "email:learner@example.invalid"
	var wg sync.WaitGroup
	var accepted atomic.Int32
	for i := range 24 {
		wg.Go(func() {
			d := replicas[i%2].Take(context.Background(), key, p)
			if d.Degraded {
				t.Error("unexpected fallback")
			}
			if d.RetryAfter == 0 {
				accepted.Add(1)
			}
		})
	}
	wg.Wait()
	if accepted.Load() != 10 {
		t.Fatalf("accepted %d", accepted.Load())
	}
	keys := db.Keys()
	if len(keys) != 1 || strings.Contains(keys[0], "learner") || db.TTL(keys[0]) != 10*time.Second {
		t.Fatalf("invalid bucket %v", keys)
	}
	db.SetTime(now.Add(time.Millisecond * 250))
	if d := replicas[1].Take(t.Context(), key, p); d.RetryAfter != 750*time.Millisecond {
		t.Fatal(d)
	}
	db.FastForward(11 * time.Second)
	if len(db.Keys()) != 0 {
		t.Fatal("idle bucket retained")
	}
}

func TestSharedFailureAndRecovery(t *testing.T) {
	db := miniredis.RunT(t)
	l, err := NewSharedLimiter("redis://"+db.Addr(), 2, discardLogger())
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	p := Policy{Every: time.Second, Burst: 2}
	now := time.Now()
	l.now = func() time.Time { return now }
	db.SetError("OOM simulated noeviction")
	d := l.Take(t.Context(), "key", p)
	if !d.Degraded || d.RetryAfter != 0 {
		t.Fatal(d)
	}
	if d = l.Take(t.Context(), "key", p); !d.Degraded || d.RetryAfter < time.Second {
		t.Fatal(d)
	}
	db.SetError("")
	now = now.Add(100 * time.Millisecond)
	if d = l.Take(t.Context(), "key", p); d.Degraded || d.RetryAfter != 0 {
		t.Fatal(d)
	}
}

// Keep the real time budgets on the public constructor. The local
// fallback must remain available when a client cannot get a reply.
func TestSharedProductionDeadlines(t *testing.T) {
	db := miniredis.RunT(t)
	l, err := NewSharedLimiter("redis://"+db.Addr(), 2, discardLogger())
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	opts := l.client.Options()
	if opts.DialTimeout != 100*time.Millisecond || opts.ReadTimeout != 100*time.Millisecond ||
		opts.WriteTimeout != 100*time.Millisecond || !opts.ContextTimeoutEnabled || l.timeout != 150*time.Millisecond {
		t.Fatal("unexpected Redis time budget")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if d := l.Take(ctx, "canceled", Policy{Every: time.Second, Burst: 2}); !d.Degraded || l.retry.Load() != nil {
		t.Fatalf("a disconnected caller must not open the outage circuit: %+v", d)
	}
}
