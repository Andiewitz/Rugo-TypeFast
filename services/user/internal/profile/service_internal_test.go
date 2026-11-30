package profile

import (
	"regexp"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestWeekStart(t *testing.T) {
	cases := []struct {
		name string
		now  time.Time
		want time.Time
	}{
		{name: "monday", now: time.Date(2026, 11, 30, 15, 4, 5, 0, time.UTC), want: time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)},
		{name: "sunday", now: time.Date(2026, 11, 29, 23, 59, 0, 0, time.UTC), want: time.Date(2026, 11, 23, 0, 0, 0, 0, time.UTC)},
		{name: "year boundary", now: time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC), want: time.Date(2025, 12, 29, 0, 0, 0, 0, time.UTC)},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			if got := weekStart(test.now); !got.Equal(test.want) {
				t.Fatalf("weekStart(%v) = %v, want %v", test.now, got, test.want)
			}
		})
	}
}

func TestDefaultHandleFitsTheHandleRule(t *testing.T) {
	pattern := regexp.MustCompile(`^[a-z0-9_]{3,20}$`)
	first := defaultHandle(uuid.MustParse("019a7b3c-4d5e-7f60-8123-abcdef123456"))
	second := defaultHandle(uuid.MustParse("019a7b3c-4d5e-7f60-8123-abcdef654321"))

	if first != "typist_abcdef123456" {
		t.Fatalf("defaultHandle = %q", first)
	}
	if !pattern.MatchString(first) || first == second {
		t.Fatalf("handles are not unique and valid: %q, %q", first, second)
	}
}
