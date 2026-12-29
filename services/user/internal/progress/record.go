package progress

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// RecordView selects freshness only. Profile owns permission to show a record.
type RecordView uint8

const (
	OwnerView RecordView = iota
	PublicView
)

// CourseRecord is the complete learning data allowed across the profile
// boundary. Individual levels, activity dates and practice times stay here.
type CourseRecord struct {
	LevelsCleared int
	Stars         int
	XP            int
	Lessons       int
	BestWPM       int
	Week          WeekStats
}

type WeekStats struct {
	Lessons int
	XP      int
	BestWPM int
}

func (s *Service) CourseRecord(ctx context.Context, id uuid.UUID, monday time.Time, view RecordView) (CourseRecord, error) {
	if s.store == nil {
		return CourseRecord{}, errUnavailable
	}
	record, err := s.store.ReadCourseRecord(ctx, id, monday, view)
	if err != nil {
		return CourseRecord{}, err
	}
	record.XP = record.LevelsCleared * XPPerLevel
	return record, nil
}
