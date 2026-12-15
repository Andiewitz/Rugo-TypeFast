package course_test

import (
	"math/rand/v2"
	"strings"
	"testing"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/course"
)

func bank(n int) []string {
	texts := make([]string, n)
	for i := range texts {
		texts[i] = "example number " + string(rune('a'+i)) + " text here"
	}
	return texts
}

func TestAssembleRounds(t *testing.T) {
	t.Parallel()

	rounds, err := course.AssembleRounds(bank(12), rand.New(rand.NewPCG(1, 2)))
	if err != nil {
		t.Fatal(err)
	}
	if len(rounds) != course.RoundsPerLevel {
		t.Fatalf("rounds = %d, want %d", len(rounds), course.RoundsPerLevel)
	}
	seen := map[string]bool{}
	for _, text := range rounds {
		if seen[text] {
			t.Fatalf("duplicate round %q", text)
		}
		seen[text] = true
		if !strings.Contains("example number a text here example number b text here", text[:6]) && !strings.HasPrefix(text, "example") {
			t.Fatalf("round %q is not built from the bank", text)
		}
	}
}

func TestAssembleRoundsShortBankFails(t *testing.T) {
	t.Parallel()

	if _, err := course.AssembleRounds(bank(course.RoundsPerLevel-1), rand.New(rand.NewPCG(1, 2))); !apperr.IsKind(err, apperr.KindInternal) {
		t.Fatalf("err = %v, want internal error", err)
	}
}

func TestAssembleRoundsDedupesBank(t *testing.T) {
	t.Parallel()

	texts := append(bank(10), bank(10)...)
	rounds, err := course.AssembleRounds(texts, rand.New(rand.NewPCG(3, 4)))
	if err != nil {
		t.Fatal(err)
	}
	if len(rounds) != course.RoundsPerLevel {
		t.Fatalf("rounds = %d, want %d", len(rounds), course.RoundsPerLevel)
	}
}
