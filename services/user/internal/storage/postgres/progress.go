package postgres

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"typefast/services/user/internal/progress"
)

const progressColumns = `level_key, best_stars, best_wpm, clears, seconds, first_cleared_at, updated_at`

func scanProgressLevel(row pgx.Row) (progress.Level, error) {
	var level progress.Level
	err := row.Scan(&level.Key, &level.Stars, &level.BestWPM, &level.Clears, &level.Seconds, &level.FirstClearedAt, &level.UpdatedAt)
	return level, err
}

func (s *Store) ProgressLevels(ctx context.Context, userID uuid.UUID) ([]progress.Level, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT `+progressColumns+`
		FROM progress_levels
		WHERE user_id = $1
		ORDER BY level_key
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	levels := make([]progress.Level, 0)
	for rows.Next() {
		level, err := scanProgressLevel(rows)
		if err != nil {
			return nil, err
		}
		levels = append(levels, level)
	}
	return levels, rows.Err()
}

// ImportProgress writes a batch of locally cleared levels in one statement.
// Existing rows only rise (best stars and WPM); clears and seconds are never
// touched here, so a device can re-import on every sign-in safely. The WHERE
// clause keeps an unchanged row from being rewritten, so a repeat import is a
// read-only no-op rather than a write storm.
func (s *Store) ImportProgress(ctx context.Context, userID uuid.UUID, levels []progress.ImportLevel, at time.Time) error {
	keys := make([]string, len(levels))
	stars := make([]int32, len(levels))
	wpms := make([]int32, len(levels))
	for i, level := range levels {
		keys[i], stars[i], wpms[i] = level.Key, int32(level.Stars), int32(level.WPM)
	}

	_, err := s.pool.Exec(ctx, `
		INSERT INTO progress_levels (
			user_id, level_key, best_stars, best_wpm, clears, seconds,
			first_cleared_at, updated_at
		)
		SELECT $1, level_key, best_stars, best_wpm, 1, 0, $2, $2
		FROM unnest($3::text[], $4::integer[], $5::integer[]) AS incoming(level_key, best_stars, best_wpm)
		ON CONFLICT (user_id, level_key) DO UPDATE SET
			best_stars = GREATEST(progress_levels.best_stars, EXCLUDED.best_stars),
			best_wpm = GREATEST(progress_levels.best_wpm, EXCLUDED.best_wpm),
			updated_at = EXCLUDED.updated_at
		WHERE progress_levels.best_stars < EXCLUDED.best_stars
			OR progress_levels.best_wpm < EXCLUDED.best_wpm
	`, userID, at, keys, stars, wpms)
	return err
}

// RecordProgress is the only write on the hot path: one upsert, no outbox and
// no audit row. Replaying the same completion keeps the counters still, so a
// client retry after a dropped response cannot double-count a lesson.
func (s *Store) RecordProgress(ctx context.Context, userID uuid.UUID, completion progress.Completion, at time.Time) (progress.Level, error) {
	return scanProgressLevel(s.pool.QueryRow(ctx, `
		INSERT INTO progress_levels (
			user_id, level_key, best_stars, best_wpm, clears, seconds,
			last_completion_id, first_cleared_at, updated_at
		)
		VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $7)
		ON CONFLICT (user_id, level_key) DO UPDATE SET
			best_stars = GREATEST(progress_levels.best_stars, EXCLUDED.best_stars),
			best_wpm = GREATEST(progress_levels.best_wpm, EXCLUDED.best_wpm),
			clears = progress_levels.clears + CASE
				WHEN progress_levels.last_completion_id = EXCLUDED.last_completion_id THEN 0 ELSE 1 END,
			seconds = progress_levels.seconds + CASE
				WHEN progress_levels.last_completion_id = EXCLUDED.last_completion_id THEN 0 ELSE EXCLUDED.seconds END,
			last_completion_id = EXCLUDED.last_completion_id,
			updated_at = EXCLUDED.updated_at
		RETURNING `+progressColumns,
		userID, completion.LevelKey, completion.Stars, completion.WPM, completion.Seconds, completion.ID, at,
	))
}
