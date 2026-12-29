package httpapi

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"
)

func TestDegradedLimitAllowsOnlyOneProbe(t *testing.T) {
	clock := time.Now()
	l := &SharedLimiter{now: func() time.Time { return clock }, logger: discardLogger()}
	down := errors.New("unavailable")
	l.finishRedis(nil, down, false)
	for _, delay := range []int{100, 200, 400, 800, 1000, 1000} {
		clock = clock.Add(time.Duration(delay)*time.Millisecond - time.Nanosecond)
		if _, ok := l.beginRedis(); ok {
			t.Fatalf("probe before %d ms", delay)
		}
		clock = clock.Add(time.Nanosecond)
		var wg sync.WaitGroup
		winners := make(chan *redisRecovery, 64)
		for range cap(winners) {
			wg.Go(func() {
				if claim, ok := l.beginRedis(); ok {
					winners <- claim
				}
			})
		}
		wg.Wait()
		if len(winners) != 1 {
			t.Fatalf("probe count = %d", len(winners))
		}
		owner := <-winners
		if owner == nil || !owner.probing {
			t.Fatal("missing probe ownership")
		}
		l.finishRedis(owner, down, false)
		// A late reply cannot close the next outage window.
		l.finishRedis(owner, nil, false)
		if l.retry.Load() == nil {
			t.Fatal("stale success reset backoff")
		}
	}
	clock = clock.Add(time.Second)
	owner, ok := l.beginRedis()
	if !ok || owner == nil {
		t.Fatal("unable to retry")
	}
	l.finishRedis(owner, nil, false)
	for range 5 {
		if claim, ok := l.beginRedis(); !ok || claim != nil {
			t.Fatal("healthy traffic serialized")
		}
	}
}

func TestCanceledRedisProbeYieldsImmediately(t *testing.T) {
	now := time.Now()
	l := &SharedLimiter{now: func() time.Time { return now }, logger: discardLogger()}
	l.finishRedis(nil, context.Canceled, true)
	if l.retry.Load() != nil {
		t.Fatal("client cancellation degraded a healthy limiter")
	}
	l.finishRedis(nil, context.DeadlineExceeded, false)
	now = now.Add(100 * time.Millisecond)
	owner, ok := l.beginRedis()
	if !ok || owner == nil {
		t.Fatal("expected probe")
	}
	l.finishRedis(owner, context.Canceled, true)
	next, ok := l.beginRedis()
	if !ok || next == nil || next == owner {
		t.Fatal("canceled probe held the gate")
	}
	l.finishRedis(next, nil, false)
	if l.retry.Load() != nil {
		t.Fatal("lost successful recovery")
	}
}
