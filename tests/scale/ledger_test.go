package main

import (
	"testing"

	"github.com/google/uuid"
)

func TestArrivalRotation(t *testing.T) {
	l := ledger{Expected: 3, Missing: 3, seen: make([]bool, 3)}
	first := uuid.MustParse("00000000-0000-4000-8000-000000000001")
	second := uuid.MustParse("00000000-0000-4000-8000-000000000002")
	third := uuid.MustParse("00000000-0000-4000-8000-000000000003")
	l.attempt(second, 2, 2, true)
	l.attempt(third, 1, 2, true)
	if l.passed() || l.Missing != 1 {
		t.Fatal(l)
	}
	l.attempt(first, 1, 2, true)
	if !l.passed() || l.Missing != 0 {
		t.Fatal(l)
	}
	l.Inconsistent = 1
	if l.passed() {
		t.Fatal("accepted invalid projection")
	}
	l.Inconsistent = 0
	l.attempt(first, 1, 2, true)
	if l.passed() || l.Unexpected != 1 {
		t.Fatal("accepted duplicate")
	}
}

func TestInvalidAttemptsCannotFillGaps(t *testing.T) {
	l := ledger{Expected: 1, Missing: 1, seen: make([]bool, 1)}
	id := uuid.MustParse("00000000-0000-4000-8000-000000000001")
	l.attempt(id, 2, 2, true)
	l.attempt(id, 1, 2, false)
	l.attempt(uuid.MustParse("11111111-0000-4000-8000-000000000001"), 1, 2, true)
	l.attempt(uuid.MustParse("00000000-0000-4000-8000-000000000002"), 1, 2, true)
	if l.Missing != 1 || l.Unexpected != 4 || l.passed() {
		t.Fatal(l)
	}
}
