package league

import (
	"encoding/binary"
	"testing"

	"github.com/google/uuid"

	"typefast/services/user/internal/profile"
	"typefast/services/user/internal/progress"
)

// Tied scores exercise the final ordering column across mixed-size pages.
// An increasing UUID makes the fixture order match the real score index.
func rankedID(i int) uuid.UUID {
	var id uuid.UUID
	binary.BigEndian.PutUint64(id[8:], uint64(i+1))
	return id
}

func TestRankAcrossMixedPageSizes(t *testing.T) {
	const count = rankPageSize + 2*deepRankPageSize + 5
	ids := &fakeProfiles{}
	scores := &fakeProgress{totals: progress.DailyTotals{Lessons: 1}}
	expected := make([]int, count)
	rank := 0
	for i := range count {
		id := rankedID(i)
		person := publicProfile(id, id.String())
		switch i % 7 {
		case 3:
			person.Visibility = profile.VisibilityPrivate
		case 4:
			person.ShowOnLeaderboard = false
		default:
			rank++
			expected[i] = rank
		}
		ids.profiles = append(ids.profiles, person)
		scores.rows = append(scores.rows, progress.DailyBoardEntry{
			UserID: id, Lessons: 2, XP: 20, BestWPM: 55,
		})
	}
	s := NewService(ids, scores)
	for _, index := range []int{rankPageSize - 1, rankPageSize, pageSize + deepRankPageSize,
		rankPageSize + deepRankPageSize - 1, rankPageSize + deepRankPageSize, count - 1} {
		// Check the nearest eligible viewer on either side of a boundary.
		for expected[index] == 0 {
			index--
		}
		ids.own = ids.profiles[index]
		scores.pageReads = 0
		standing, err := s.Standing(t.Context(), ids.own.UserID)
		if err != nil {
			t.Fatal(err)
		}
		wantPages := 1
		if index >= rankPageSize {
			wantPages += 1 + (index-rankPageSize)/deepRankPageSize
		}
		if scores.pageReads != wantPages || standing.Me.Rank != expected[index] ||
			standing.Me.XP != 20 || standing.Me.BestWPM != 55 || standing.Me.Lessons != 2 {
			t.Fatalf("at %d got %+v in %d reads, expected rank %d in %d",
				index, standing.Me, scores.pageReads, expected[index], wantPages)
		}
		full, err := s.Daily(t.Context(), ids.own.UserID)
		if err != nil || full.Me != standing.Me || len(full.Entries) != Top {
			t.Fatalf("mismatched board at %d: %+v %v", index, full.Me, err)
		}
	}
}

func TestRankSkipsAWholePrivateContinuation(t *testing.T) {
	const count = rankPageSize + deepRankPageSize + 1
	ids := &fakeProfiles{}
	scores := &fakeProgress{totals: progress.DailyTotals{Lessons: 1}}
	for i := range count {
		id := rankedID(i)
		person := publicProfile(id, id.String())
		if i >= rankPageSize && i < count-1 {
			person.ShowOnLeaderboard = false
		}
		ids.profiles = append(ids.profiles, person)
		scores.rows = append(scores.rows, progress.DailyBoardEntry{UserID: id, Lessons: 1})
	}
	ids.own = ids.profiles[count-1]
	s := NewService(ids, scores)
	for i := range 2 {
		// A change in the otherwise empty middle page is visible immediately.
		ids.profiles[rankPageSize].ShowOnLeaderboard = i == 1
		board, err := s.Standing(t.Context(), ids.own.UserID)
		if err != nil || board.Me.Rank != rankPageSize+1+i || scores.pageReads != 3*(i+1) {
			t.Fatalf("got %+v, %d pages, %v", board.Me, scores.pageReads, err)
		}
	}
}

func BenchmarkRankPage(b *testing.B) {
	p := page{members: make(map[uuid.UUID]struct{})}
	for i := range deepRankPageSize {
		id := rankedID(i)
		p.members[id] = struct{}{}
		p.scores = append(p.scores, progress.DailyBoardEntry{UserID: id, Lessons: 1})
	}
	for _, tc := range []struct {
		name  string
		index int
	}{
		{"later-page", deepRankPageSize},
		{"last-row", deepRankPageSize - 1},
	} {
		b.Run(tc.name, func(b *testing.B) {
			viewer := rankedID(tc.index)
			var me Me
			for b.Loop() {
				p.findRank(viewer, 0, &me)
			}
		})
	}
}
