package course

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

func TestCacheSharesLoadAfterCallerCancellation(t *testing.T) {
	hit := make(chan string, 2)
	c := newCache[string, int](1, time.Hour, func(result string) { hit <- result })
	var reads atomic.Int32
	release := make(chan struct{})
	load := func(ctx context.Context) (int, error) {
		reads.Add(1)
		<-release
		return 7, ctx.Err()
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := c.get(ctx, "key", load); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if <-hit != "miss" {
		t.Fatal("first read")
	}
	done := make(chan int)
	go func() { value, _ := c.get(t.Context(), "key", load); done <- value }()
	if <-hit != "joined" {
		t.Fatal("did not share load")
	}
	close(release)
	if <-done != 7 || reads.Load() != 1 {
		t.Fatal("cancelled shared work")
	}
}

func TestCacheExpiryEvictionAndError(t *testing.T) {
	now := time.Now()
	c := newCache[string, int](1, time.Minute, nil)
	c.now = func() time.Time { return now }
	reads := 0
	load := func(context.Context) (int, error) {
		reads++
		if reads == 1 {
			return 0, errors.New("outage")
		}
		return reads, nil
	}
	for _, tc := range []struct {
		key  string
		want int
	}{{"a", 0}, {"a", 2}, {"a", 2}, {"b", 3}, {"a", 4}} {
		got, err := c.get(t.Context(), tc.key, load)
		if got != tc.want || (err != nil) != (tc.want == 0) {
			t.Fatalf("got %d %v", got, err)
		}
	}
	now = now.Add(time.Minute)
	if got, _ := c.get(t.Context(), "a", load); got != 5 {
		t.Fatalf("expired value %d", got)
	}
}
