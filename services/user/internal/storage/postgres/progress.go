package postgres

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"typefast/services/user/internal/progress"
)

// This file is the read-only copy seam for the one-off importer
// (cmd/progress-import). The request-path progress methods that lived here
// (ProgressLevels, RecordProgress, ImportProgress, ActivityDays) were
// removed at Stage 4 cutover: progress writes now go only to the CockroachDB
// store. The PostgreSQL tables stay as read-only history for rollback, and
// nothing in the API reads them any more.

// StoredAccount reads one account's whole progress history as stored, for
// the one-off importer. Daily slices come back in day order.
func (s *Store) StoredAccount(ctx context.Context, userID uuid.UUID) (progress.StoredAccount, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT level_key, best_stars, best_wpm, clears, seconds, first_cleared_at, updated_at
		FROM progress_levels
		WHERE user_id = $1
		ORDER BY level_key
	`, userID)
	if err != nil {
		return progress.StoredAccount{}, err
	}
	levels := make([]progress.Level, 0)
	for rows.Next() {
		var level progress.Level
		if err := rows.Scan(&level.Key, &level.Stars, &level.BestWPM, &level.Clears, &level.Seconds, &level.FirstClearedAt, &level.UpdatedAt); err != nil {
			rows.Close()
			return progress.StoredAccount{}, err
		}
		levels = append(levels, level)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return progress.StoredAccount{}, err
	}

	var totals progress.Totals
	err = s.pool.QueryRow(ctx, `
		SELECT extra_lessons, extra_seconds, best_wpm
		FROM progress_totals
		WHERE user_id = $1
	`, userID).Scan(&totals.ExtraLessons, &totals.ExtraSeconds, &totals.BestWPM)
	if err != nil && err != pgx.ErrNoRows {
		return progress.StoredAccount{}, err
	}
	rows, err = s.pool.Query(ctx, `
		SELECT day, lessons, seconds, xp, best_wpm
		FROM progress_daily
		WHERE user_id = $1
		ORDER BY day
	`, userID)
	if err != nil {
		return progress.StoredAccount{}, err
	}
	defer rows.Close()

	daily := make([]progress.StoredDaily, 0)
	for rows.Next() {
		var day progress.StoredDaily
		if err := rows.Scan(&day.Day, &day.Lessons, &day.Seconds, &day.XP, &day.BestWPM); err != nil {
			return progress.StoredAccount{}, err
		}
		utc := day.Day.UTC()
		day.Day = time.Date(utc.Year(), utc.Month(), utc.Day(), 0, 0, 0, 0, time.UTC)
		daily = append(daily, day)
	}
	if err := rows.Err(); err != nil {
		return progress.StoredAccount{}, err
	}
	return progress.StoredAccount{Levels: levels, Totals: totals, Daily: daily}, nil
}

// ProgressAccountIDs lists every account with progress rows in any of the
// three tables, in UUID order so a rerun walks the same path.
func (s *Store) ProgressAccountIDs(ctx context.Context) ([]uuid.UUID, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT user_id FROM progress_levels
		UNION
		SELECT user_id FROM progress_totals
		UNION
		SELECT user_id FROM progress_daily
		ORDER BY 1
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	ids := make([]uuid.UUID, 0)
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
