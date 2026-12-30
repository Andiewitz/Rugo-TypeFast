package cockroach

import (
	"context"
	"testing"

	"typefast/services/user/internal/apperr"
)

func TestLeagueQueueBoundAndCancellation(t *testing.T) {
	for _, size := range []int32{1, 2, 6} {
		gate := newLeagueGate(size)
		for i := 0; i < max(1, int(size)-1); i++ {
			if err := gate.enter(t.Context()); err != nil {
				t.Fatal(err)
			}
		}
		stopped, cancel := context.WithCancel(t.Context())
		cancel()
		if err := gate.enter(stopped); err != context.Canceled {
			t.Fatalf("canceled request: %v", err)
		}
		for range cap(gate.waiting) {
			gate.waiting <- struct{}{}
		}
		if err := gate.enter(t.Context()); apperr.Code(err) != "league_busy" {
			t.Fatalf("full queue: %v", err)
		}
		for range cap(gate.waiting) {
			<-gate.waiting
		}
		gate.leave()
		if err := gate.enter(t.Context()); err != nil {
			t.Fatal(err)
		}
		if len(gate.waiting) != 0 {
			t.Fatal("leaked queue capacity")
		}
	}
}
