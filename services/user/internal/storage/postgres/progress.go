package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
)

const progressColumns = `level_key, best_stars, best_wpm, clears, seconds, first_cleared_at, updated_at`

func scanProgressLevel(row pgx.Row) (progress.Level, error) {
	var level progress.Level
	err := row.Scan(&level.Key, &level.Stars, &level.BestWPM, &level.Clears, &level.Seconds, &level.FirstClearedAt, &level.UpdatedAt)
	return level, err
}

// Edition names the one course this store knows. It lets the progress
// service report an edition id without a course table (Stage 3).
func (s *Store) Edition() string { return "typing-v4" }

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

// ProgressTotals returns the carried part of an account's history. No row
// means the account has never imported a device, which is not an error.
func (s *Store) ProgressTotals(ctx context.Context, userID uuid.UUID) (progress.Totals, error) {
	var totals progress.Totals
	err := s.pool.QueryRow(ctx, `
		SELECT extra_lessons, extra_seconds, best_wpm
		FROM progress_totals
		WHERE user_id = $1
	`, userID).Scan(&totals.ExtraLessons, &totals.ExtraSeconds, &totals.BestWPM)
	if errors.Is(err, pgx.ErrNoRows) {
		return progress.Totals{}, nil
	}
	return totals, err
}

// ImportProgress writes a batch of locally cleared levels plus the device's
// totals in one transaction. Existing levels only rise (best stars and WPM)
// and are never counted again. The difference between the device's lesson and
// second totals and the per-level sums is carried on progress_totals, so a
// device that replayed levels still shows its real totals elsewhere.
func (s *Store) ImportProgress(ctx context.Context, userID uuid.UUID, levels []progress.ImportLevel, totals progress.DeviceTotals, at time.Time) error {
	// The Postgres store holds one course (typing-v4) and no activity
	// dates; the CockroachDB store is where editions and dates land.
	if totals.EditionID != "" && totals.EditionID != "typing-v4" {
		return apperr.Invalid("edition_id is not the current course edition.")
	}
	keys := make([]string, len(levels))
	stars := make([]int32, len(levels))
	wpms := make([]int32, len(levels))
	for i, level := range levels {
		keys[i], stars[i], wpms[i] = level.Key, int32(level.Stars), int32(level.WPM)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `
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
	`, userID, at, keys, stars, wpms); err != nil {
		return err
	}

	var clears, seconds int
	if err := tx.QueryRow(ctx, `
		SELECT COALESCE(SUM(clears), 0), COALESCE(SUM(seconds), 0)
		FROM progress_levels
		WHERE user_id = $1
	`, userID).Scan(&clears, &seconds); err != nil {
		return err
	}
	extraLessons := max(0, totals.Lessons-clears)
	extraSeconds := max(0, totals.Seconds-seconds)

	if _, err := tx.Exec(ctx, `
		INSERT INTO progress_totals (user_id, extra_lessons, extra_seconds, best_wpm, updated_at)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (user_id) DO UPDATE SET
			extra_lessons = GREATEST(progress_totals.extra_lessons, EXCLUDED.extra_lessons),
			extra_seconds = GREATEST(progress_totals.extra_seconds, EXCLUDED.extra_seconds),
			best_wpm = GREATEST(progress_totals.best_wpm, EXCLUDED.best_wpm),
			updated_at = EXCLUDED.updated_at
		WHERE progress_totals.extra_lessons < EXCLUDED.extra_lessons
			OR progress_totals.extra_seconds < EXCLUDED.extra_seconds
			OR progress_totals.best_wpm < EXCLUDED.best_wpm
	`, userID, extraLessons, extraSeconds, totals.BestWPM, at); err != nil {
		return err
	}

	return tx.Commit(ctx)
}

// RecordProgress records one clear and that day's rollup in one transaction.
// The level row stays the account's all-time totals; progress_daily is the
// by-day slice weekly boards read, and it only moves for a genuine clear.
// Replaying the same completion keeps both counters still, so a client retry
// after a dropped response cannot double-count a lesson in either table.
func (s *Store) RecordProgress(ctx context.Context, userID uuid.UUID, completion progress.Completion, at time.Time) (progress.RecordResult, error) {
	if completion.EditionID != "" && completion.EditionID != "typing-v4" {
		return progress.RecordResult{}, apperr.Invalid("edition_id is not the current course edition.")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return progress.RecordResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Serialise completions for the same level, including the first one, so
	// two in-flight copies of a retry cannot both look like a new clear.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, userID.String()+"/"+completion.LevelKey); err != nil {
		return progress.RecordResult{}, err
	}

	// Lock the row (or find none) before deciding whether this is a first
	// clear or a retry, so the level and daily writes agree on the transition.
	var replayed bool
	err = tx.QueryRow(ctx, `
		SELECT COALESCE(last_completion_id = $3, false)
		FROM progress_levels
		WHERE user_id = $1 AND level_key = $2
		FOR UPDATE
	`, userID, completion.LevelKey, completion.ID).Scan(&replayed)
	firstClear := errors.Is(err, pgx.ErrNoRows)
	if err != nil && !firstClear {
		return progress.RecordResult{}, err
	}

	level, err := scanProgressLevel(tx.QueryRow(ctx, `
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
	if err != nil {
		return progress.RecordResult{}, err
	}

	if !replayed {
		xp := 0
		if firstClear {
			xp = progress.XPPerLevel
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO progress_daily (user_id, day, lessons, seconds, xp, best_wpm)
			VALUES ($1, ($2 AT TIME ZONE 'UTC')::date, 1, $3, $4, $5)
			ON CONFLICT (user_id, day) DO UPDATE SET
				lessons = progress_daily.lessons + 1,
				seconds = progress_daily.seconds + EXCLUDED.seconds,
				xp = progress_daily.xp + EXCLUDED.xp,
				best_wpm = GREATEST(progress_daily.best_wpm, EXCLUDED.best_wpm)
		`, userID, at, completion.Seconds, xp, completion.WPM); err != nil {
			return progress.RecordResult{}, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return progress.RecordResult{}, err
	}
	result := progress.RecordResult{Level: level, FirstClear: firstClear && !replayed}
	if result.FirstClear {
		result.XPAwarded = progress.XPPerLevel
	}
	return result, nil
}

// ActivityDays lists the days with signed-in completions, from the daily
// rollup. Imported browser dates never reach this store, so a backfilled
// account's streak starts at its first signed-in completion.
func (s *Store) ActivityDays(ctx context.Context, userID uuid.UUID) ([]time.Time, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT DISTINCT day
		FROM progress_daily
		WHERE user_id = $1
		ORDER BY day
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	days := make([]time.Time, 0)
	for rows.Next() {
		var day time.Time
		if err := rows.Scan(&day); err != nil {
			return nil, err
		}
		days = append(days, day)
	}
	return days, rows.Err()
}

// StoredAccount reads one account's whole progress history as stored, for
// the one-off importer. Daily slices come back in day order.
func (s *Store) StoredAccount(ctx context.Context, userID uuid.UUID) (progress.StoredAccount, error) {
	levels, err := s.ProgressLevels(ctx, userID)
	if err != nil {
		return progress.StoredAccount{}, err
	}
	totals, err := s.ProgressTotals(ctx, userID)
	if err != nil {
		return progress.StoredAccount{}, err
	}
	rows, err := s.pool.Query(ctx, `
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
