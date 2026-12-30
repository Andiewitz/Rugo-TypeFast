package league

import (
	"testing"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/profile"
	"typefast/services/user/internal/progress"
)

func TestStandingWithoutCompetitionSkipsBoard(t *testing.T) {
	for _, tc := range []struct {
		name           string
		public, joined bool
		lessons        int
	}{
		{"private", false, true, 2},
		{"opted out", true, false, 1},
		{"no score", true, true, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := uuid.New()
			own := publicProfile(id, "own")
			own.ShowOnLeaderboard = tc.joined
			if !tc.public {
				own.Visibility = profile.VisibilityPrivate
			}
			scores := &fakeProgress{
				totals:  progress.DailyTotals{Lessons: tc.lessons},
				rowsErr: apperr.Unavailable("unexpected ranking query"),
			}
			board, err := NewService(&fakeProfiles{own: own}, scores).Standing(t.Context(), id)
			if err != nil || board.Me.Lessons != tc.lessons || board.Me.Rank != 0 || len(board.Entries) != 0 ||
				scores.pageReads != 0 || scores.memberReads != 0 {
				t.Fatalf("unexpected standing: %+v %v", board, err)
			}
		})
	}
}

func TestStandingUsesMembershipThroughDeepRanks(t *testing.T) {
	const count = rankPageSize + 2
	ids := &fakeProfiles{}
	scores := &fakeProgress{totals: progress.DailyTotals{Lessons: 1}}
	for i := range count {
		id := uuid.New()
		saved := publicProfile(id, id.String())
		if i%3 == 1 {
			saved.ShowOnLeaderboard = false
		}
		ids.profiles = append(ids.profiles, saved)
		scores.rows = append(scores.rows, progress.DailyBoardEntry{UserID: id, Lessons: count - i})
	}
	ids.own = ids.profiles[rankPageSize]
	s := NewService(ids, scores)
	standing, err := s.Standing(t.Context(), ids.own.UserID)
	if err != nil || ids.rankQueries != 2 || scores.pageReads != 2 || len(standing.Entries) != 0 {
		t.Fatalf("expected two ID pages: %+v, %v", standing, err)
	}
	full, err := s.Daily(t.Context(), ids.own.UserID)
	if err != nil || full.Me != standing.Me || full.Me.Rank != 513 || len(full.Entries) != Top {
		t.Fatalf("inconsistent rank: %+v, %+v, %v", standing.Me, full.Me, err)
	}
	ids.profiles[0].Visibility = profile.VisibilityPrivate
	next, err := s.Standing(t.Context(), ids.own.UserID)
	if err != nil || next.Me.Rank != 512 {
		t.Fatalf("withdrawal: %+v, %v", next.Me, err)
	}
}
