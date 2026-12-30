package cockroach

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"typefast/services/user/internal/progress"
)

// ReadCourseRecord reads all counters at one timestamp. A completion cannot
// appear in the weekly score without also appearing in the lifetime totals.
func (s *Store) ReadCourseRecord(ctx context.Context, id uuid.UUID, monday time.Time, view progress.RecordView) (progress.CourseRecord, error) {
	var record progress.CourseRecord
	read := func(q querier) error {
		return q.QueryRow(ctx, `
			WITH levels AS (
				SELECT count(*) AS cleared, coalesce(sum(best_stars), 0) AS stars,
				       coalesce(sum(clears), 0) AS lessons, coalesce(max(best_wpm), 0) AS best
				FROM level_progress WHERE user_id = $1 AND edition_id = $2
			), weekly AS (
				SELECT coalesce(sum(lessons), 0) AS lessons, coalesce(sum(xp), 0) AS xp,
				       coalesce(max(best_wpm), 0) AS best
				FROM progress_daily
				WHERE user_id = $1 AND day >= $3::date AND day < $4::date
			)
			SELECT l.cleared, l.stars, l.lessons + coalesce(c.extra_lessons, 0),
			       greatest(l.best, coalesce(c.best_wpm, 0)), w.lessons, w.xp, w.best
			FROM levels l CROSS JOIN weekly w
			LEFT JOIN carried_totals c ON c.user_id = $1
		`, id, s.edition, monday.UTC().Format(time.DateOnly), monday.UTC().AddDate(0, 0, 7).Format(time.DateOnly)).
			Scan(&record.LevelsCleared, &record.Stars, &record.Lessons, &record.BestWPM,
				&record.Week.Lessons, &record.Week.XP, &record.Week.BestWPM)
	}
	if view == progress.PublicView {
		err := s.followerTx(ctx, func(tx pgx.Tx) error { return read(tx) })
		if err == nil {
			s.recordRead("follower")
			return record, nil
		}
		if !isFollowerTimestampError(err) {
			return progress.CourseRecord{}, err
		}
	}
	conn, release, err := s.checkout(ctx, "profile")
	if err != nil {
		return progress.CourseRecord{}, err
	}
	defer release()
	if err := read(conn); err != nil {
		return progress.CourseRecord{}, err
	}
	s.recordRead("strong")
	return record, nil
}
