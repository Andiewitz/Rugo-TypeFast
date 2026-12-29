package cockroach

import (
	"context"
	"errors"
	"math/rand/v2"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
)

const levelColumns = `level_key, best_stars, best_wpm, clears, seconds, first_cleared_at, updated_at`

func scanLevel(row pgx.Row) (progress.Level, error) {
	var level progress.Level
	var firstCleared *time.Time
	err := row.Scan(&level.Key, &level.Stars, &level.BestWPM, &level.Clears, &level.Seconds, &firstCleared, &level.UpdatedAt)
	if err == nil && firstCleared != nil {
		level.FirstClearedAt = *firstCleared
	}
	return level, err
}

// editionFor resolves the edition a write belongs to. An empty name means
// the store's current edition. A named edition must exist and be published:
// progress against a draft or unknown edition is a validation error, never
// a silent redirect into the current course.
func (s *Store) editionFor(completion progress.Completion) string {
	if completion.EditionID != "" {
		return completion.EditionID
	}
	return s.edition
}

func (s *Store) importEditionFor(totals progress.DeviceTotals) string {
	if totals.EditionID != "" {
		return totals.EditionID
	}
	return s.edition
}

// levelExists reports whether the edition is published and holds the level.
func levelExists(ctx context.Context, tx pgx.Tx, editionID, levelKey string) (bool, error) {
	var exists bool
	err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM course_editions e
			JOIN levels l
			  ON l.edition_id = e.edition_id AND l.level_key = $2
			WHERE e.edition_id = $1 AND e.status = 'published'
		)
	`, editionID, levelKey).Scan(&exists)
	return exists, err
}

// ProgressLevelsForPublic reads one account's stats for a public profile
// (Stage 5). It is the same read as ProgressLevels, but bounded-stale: a
// stranger may miss a just-finished lesson by up to followerStaleness. If
// the follower read is rejected, it runs again strong. Own-profile and
// own-snapshot reads keep using ProgressLevels and stay strong, so the
// signed-in user always sees their own latest write.
func (s *Store) ProgressLevelsForPublic(ctx context.Context, userID uuid.UUID) ([]progress.Level, error) {
	levels, err := s.progressLevelsAsOf(ctx, userID, true)
	if err == nil {
		s.recordRead("follower")
		return levels, nil
	}
	if !isFollowerTimestampError(err) {
		return nil, err
	}
	levels, err = s.progressLevelsAsOf(ctx, userID, false)
	if err != nil {
		return nil, err
	}
	s.recordRead("strong")
	return levels, nil
}

func (s *Store) ProgressLevels(ctx context.Context, userID uuid.UUID) ([]progress.Level, error) {
	levels, err := s.progressLevelsWith(ctx, s.pool, userID)
	if err == nil {
		s.recordRead("strong")
	}
	return levels, err
}

func (s *Store) progressLevelsAsOf(ctx context.Context, userID uuid.UUID, follower bool) ([]progress.Level, error) {
	if follower {
		var levels []progress.Level
		err := s.followerTx(ctx, func(tx pgx.Tx) error {
			var err error
			levels, err = s.progressLevelsWith(ctx, tx, userID)
			return err
		})
		return levels, err
	}
	return s.progressLevelsWith(ctx, s.pool, userID)
}

func (s *Store) progressLevelsWith(ctx context.Context, q querier, userID uuid.UUID) ([]progress.Level, error) {
	rows, err := q.Query(ctx, `
		SELECT `+levelColumns+`
		FROM level_progress
		WHERE user_id = $1 AND edition_id = $2
		ORDER BY level_key
	`, userID, s.edition)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	levels := make([]progress.Level, 0)
	for rows.Next() {
		level, err := scanLevel(rows)
		if err != nil {
			return nil, err
		}
		levels = append(levels, level)
	}
	return levels, rows.Err()
}

func (s *Store) ProgressTotals(ctx context.Context, userID uuid.UUID) (progress.Totals, error) {
	return s.progressTotalsWith(ctx, s.pool, userID)
}

// ProgressTotalsForPublic is the bounded-stale twin of ProgressTotals for
// public profile stats (Stage 5), with the same strong retry as
// ProgressLevelsForPublic.
func (s *Store) ProgressTotalsForPublic(ctx context.Context, userID uuid.UUID) (progress.Totals, error) {
	totals, err := s.progressTotalsAsOf(ctx, userID, true)
	if err == nil {
		s.recordRead("follower")
		return totals, nil
	}
	if !isFollowerTimestampError(err) {
		return progress.Totals{}, err
	}
	totals, err = s.progressTotalsAsOf(ctx, userID, false)
	if err != nil {
		return progress.Totals{}, err
	}
	s.recordRead("strong")
	return totals, nil
}

func (s *Store) progressTotalsAsOf(ctx context.Context, userID uuid.UUID, follower bool) (progress.Totals, error) {
	if follower {
		var totals progress.Totals
		err := s.followerTx(ctx, func(tx pgx.Tx) error {
			var err error
			totals, err = s.progressTotalsWith(ctx, tx, userID)
			return err
		})
		return totals, err
	}
	return s.progressTotalsWith(ctx, s.pool, userID)
}

func (s *Store) progressTotalsWith(ctx context.Context, q querier, userID uuid.UUID) (progress.Totals, error) {
	var totals progress.Totals
	err := q.QueryRow(ctx, `
		SELECT extra_lessons, extra_seconds, best_wpm
		FROM carried_totals
		WHERE user_id = $1
	`, userID).Scan(&totals.ExtraLessons, &totals.ExtraSeconds, &totals.BestWPM)
	if errors.Is(err, pgx.ErrNoRows) {
		return progress.Totals{}, nil
	}
	return totals, err
}

func (s *Store) ProgressDailySince(ctx context.Context, userID uuid.UUID, since time.Time) (progress.DailyTotals, error) {
	return s.progressDailySinceWith(ctx, s.pool, userID, since)
}

// ProgressDailySinceForPublic is the bounded-stale twin of
// ProgressDailySince for public profile stats (Stage 5), with the same
// strong retry as ProgressLevelsForPublic.
func (s *Store) ProgressDailySinceForPublic(ctx context.Context, userID uuid.UUID, since time.Time) (progress.DailyTotals, error) {
	totals, err := s.progressDailySinceAsOf(ctx, userID, since, true)
	if err == nil {
		s.recordRead("follower")
		return totals, nil
	}
	if !isFollowerTimestampError(err) {
		return progress.DailyTotals{}, err
	}
	totals, err = s.progressDailySinceAsOf(ctx, userID, since, false)
	if err != nil {
		return progress.DailyTotals{}, err
	}
	s.recordRead("strong")
	return totals, nil
}

func (s *Store) progressDailySinceAsOf(ctx context.Context, userID uuid.UUID, since time.Time, follower bool) (progress.DailyTotals, error) {
	if follower {
		var totals progress.DailyTotals
		err := s.followerTx(ctx, func(tx pgx.Tx) error {
			var err error
			totals, err = s.progressDailySinceWith(ctx, tx, userID, since)
			return err
		})
		return totals, err
	}
	return s.progressDailySinceWith(ctx, s.pool, userID, since)
}

func (s *Store) progressDailySinceWith(ctx context.Context, q querier, userID uuid.UUID, since time.Time) (progress.DailyTotals, error) {
	var totals progress.DailyTotals
	err := q.QueryRow(ctx, `
		SELECT COALESCE(SUM(lessons), 0),
			COALESCE(SUM(seconds), 0),
			COALESCE(SUM(xp), 0),
			COALESCE(MAX(best_wpm), 0)
		FROM progress_daily
					WHERE user_id = $1 AND day >= $2::date

	`, userID, since.UTC().Format(time.DateOnly)).Scan(&totals.Lessons, &totals.Seconds, &totals.XP, &totals.BestWPM)
	return totals, err
}

// ProgressOnDay reads the same UTC bucket used by the leaderboard cursor.
// The primary key guarantees at most one rollup per account and day.
func (s *Store) ProgressOnDay(ctx context.Context, userID uuid.UUID, day time.Time) (progress.DailyTotals, error) {
	var score progress.DailyTotals
	err := s.pool.QueryRow(ctx, `
		SELECT lessons, seconds, xp, best_wpm
		FROM progress_daily
		WHERE user_id = $1 AND day = $2::date
	`, userID, day.UTC().Format(time.DateOnly)).Scan(&score.Lessons, &score.Seconds, &score.XP, &score.BestWPM)
	if errors.Is(err, pgx.ErrNoRows) {
		return progress.DailyTotals{}, nil
	}
	return score, err
}

// DailyLeaderboard returns one UTC day's rollup in ranking order. The
// leaderboard index covers day, lessons, best WPM, XP, and user id in this
// exact order, so the query reads at most limit rows. It is a strong read:
// the learner's own lesson must count as soon as it is recorded.
func (s *Store) DailyLeaderboard(ctx context.Context, day time.Time, limit int, after *progress.DailyBoardEntry) ([]progress.DailyBoardEntry, error) {
	entries := make([]progress.DailyBoardEntry, 0)
	if limit <= 0 {
		return entries, nil
	}
	query := `
        SELECT user_id, lessons, xp, best_wpm
        FROM progress_daily
        WHERE day = $1::date`
	args := []any{day.UTC().Format(time.DateOnly), limit}
	if after != nil {
		// The first three fields sort descending. UUID is the ascending
		// tie-breaker, so it cannot share the same tuple comparison.
		query += ` AND (
            (lessons, best_wpm, xp) < ($3, $4, $5)
            OR ((lessons, best_wpm, xp) = ($3, $4, $5) AND user_id > $6)
        )`
		args = append(args, after.Lessons, after.BestWPM, after.XP, after.UserID)
	}
	query += ` ORDER BY lessons DESC, best_wpm DESC, xp DESC, user_id ASC LIMIT $2`
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var entry progress.DailyBoardEntry
		if err := rows.Scan(&entry.UserID, &entry.Lessons, &entry.XP, &entry.BestWPM); err != nil {
			return nil, err
		}
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	s.recordRead("strong")
	return entries, nil
}

func (s *Store) ActivityDays(ctx context.Context, userID uuid.UUID) ([]time.Time, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT day
		FROM activity_days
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

// isSerializationFailure reports CockroachDB's retry signal. Under
// serializable isolation a transaction that cannot be ordered fails with
// SQLSTATE 40001; the caller retries the whole transaction.
func isSerializationFailure(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "40001"
}

// withRetry runs fn as one transaction per attempt, retrying the whole
// attempt on a serialization failure. The backoff is short and jittered:
// conflicts here are two tabs or devices of one account finishing at once,
// so a few milliseconds usually clears them. A failed attempt rolls back
// inside fn's deferred rollback, so a retry starts clean.
func withRetry(ctx context.Context, attempts int, fn func() error) error {
	var err error
	for attempt := 0; attempt < attempts; attempt++ {
		if attempt > 0 {
			backoff := time.Duration(1<<min(attempt, 5)) * 5 * time.Millisecond
			backoff += time.Duration(rand.IntN(10)) * time.Millisecond
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(backoff):
			}
		}
		err = fn()
		if err == nil || !isSerializationFailure(err) {
			return err
		}
	}
	return err
}

// RecordProgress records one clear, its day slice, and its activity day in
// one serializable transaction. The attempts primary key replaces the
// Postgres advisory lock and last_completion_id check: inserting the
// completion_id either lands (this send counts) or conflicts (a retry of a
// send that already counted, whatever the response did). First-clear XP
// rides on whether this transaction created the level row; a racing
// distinct completion either serializes after the winner or fails 40001
// and retries into seeing the row, so XP is awarded exactly once.
func (s *Store) RecordProgress(ctx context.Context, userID uuid.UUID, completion progress.Completion, at time.Time) (progress.RecordResult, error) {
	editionID := s.editionFor(completion)
	var result progress.RecordResult
	err := withRetry(ctx, 12, func() error {
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback(ctx) }()

		exists, err := levelExists(ctx, tx, editionID, completion.LevelKey)
		if err != nil {
			return err
		}
		if !exists {
			return apperr.Invalid("level_key is not in the published course edition.")
		}

		var attemptID uuid.UUID
		err = tx.QueryRow(ctx, `
			INSERT INTO attempts (user_id, completion_id, edition_id, level_key, stars, wpm, seconds, accepted_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
			ON CONFLICT (user_id, completion_id) DO NOTHING
			RETURNING completion_id
		`, userID, completion.ID, editionID, completion.LevelKey, completion.Stars, completion.WPM, completion.Seconds, at).Scan(&attemptID)
		if errors.Is(err, pgx.ErrNoRows) {
			// Already counted. Report the stored level unchanged; the
			// daily rollup and streak day already hold this send.
			level, err := scanLevel(tx.QueryRow(ctx, `
				SELECT `+levelColumns+`
				FROM level_progress
				WHERE user_id = $1 AND edition_id = $2 AND level_key = $3
			`, userID, editionID, completion.LevelKey))
			if err != nil {
				return err
			}
			result = progress.RecordResult{Level: level}
			return tx.Commit(ctx)
		}
		if err != nil {
			return err
		}

		var firstClear bool
		err = tx.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM level_progress
				WHERE user_id = $1 AND edition_id = $2 AND level_key = $3
			)
		`, userID, editionID, completion.LevelKey).Scan(&firstClear)
		if err != nil {
			return err
		}
		firstClear = !firstClear

		level, err := scanLevel(tx.QueryRow(ctx, `
			INSERT INTO level_progress (
				user_id, edition_id, level_key, best_stars, best_wpm, clears,
				seconds, first_cleared_at, updated_at
			)
			VALUES ($1, $2, $3, $4, $5, 1, $6, $7, $7)
			ON CONFLICT (user_id, edition_id, level_key) DO UPDATE SET
				best_stars = GREATEST(level_progress.best_stars, EXCLUDED.best_stars),
				best_wpm = GREATEST(level_progress.best_wpm, EXCLUDED.best_wpm),
				clears = level_progress.clears + 1,
				seconds = level_progress.seconds + EXCLUDED.seconds,
				first_cleared_at = COALESCE(level_progress.first_cleared_at, EXCLUDED.first_cleared_at),
				updated_at = EXCLUDED.updated_at
			RETURNING `+levelColumns, userID, editionID, completion.LevelKey, completion.Stars, completion.WPM, completion.Seconds, at))
		if err != nil {
			return err
		}

		xp := 0
		if firstClear {
			xp = progress.XPPerLevel
		}
		day := at.UTC().Format(time.DateOnly)
		if _, err := tx.Exec(ctx, `
			INSERT INTO progress_daily (user_id, day, lessons, seconds, xp, best_wpm)
			VALUES ($1, $2::date, 1, $3, $4, $5)
			ON CONFLICT (user_id, day) DO UPDATE SET
				lessons = progress_daily.lessons + 1,
				seconds = progress_daily.seconds + EXCLUDED.seconds,
				xp = progress_daily.xp + EXCLUDED.xp,
				best_wpm = GREATEST(progress_daily.best_wpm, EXCLUDED.best_wpm)
		`, userID, day, completion.Seconds, xp, completion.WPM); err != nil {
			return err
		}

		if _, err := tx.Exec(ctx, `
			INSERT INTO activity_days (user_id, day)
			VALUES ($1, $2::date)
			ON CONFLICT (user_id, day) DO NOTHING
		`, userID, day); err != nil {
			return err
		}

		if err := tx.Commit(ctx); err != nil {
			return err
		}
		result = progress.RecordResult{Level: level, FirstClear: firstClear, XPAwarded: xp}
		return nil
	})
	if err != nil {
		return progress.RecordResult{}, err
	}
	return result, nil
}

// ImportProgress writes a batch of device-cleared levels plus the device's
// totals in one transaction, with the Postgres store's semantics: existing
// levels only rise (best stars and WPM), clears and seconds are never
// touched, and the difference between the device's totals and the per-level
// sums is carried. Unlike Postgres it also stores the device's activity
// dates (streak only; the daily rollup is not fabricated from dates) and
// validates every level against the published edition before writing.
func (s *Store) ImportProgress(ctx context.Context, userID uuid.UUID, levels []progress.ImportLevel, totals progress.DeviceTotals, at time.Time) error {
	editionID := s.importEditionFor(totals)
	keys := make([]string, len(levels))
	stars := make([]int32, len(levels))
	wpms := make([]int32, len(levels))
	days := make([]string, len(totals.ActivityDates))
	for i, level := range levels {
		keys[i], stars[i], wpms[i] = level.Key, int32(level.Stars), int32(level.WPM)
	}
	for i, day := range totals.ActivityDates {
		days[i] = day.Format(time.DateOnly)
	}

	return withRetry(ctx, 12, func() error {
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback(ctx) }()

		if len(levels) > 0 {
			var published int
			if err := tx.QueryRow(ctx, `
				SELECT count(*)
				FROM course_editions e
				JOIN levels l
				  ON l.edition_id = e.edition_id
				 AND l.level_key = ANY($2::text[])
				WHERE e.edition_id = $1 AND e.status = 'published'
			`, editionID, keys).Scan(&published); err != nil {
				return err
			}
			if published != len(levels) {
				return apperr.Invalid("level_key is not in the published course edition.")
			}
		} else {
			var editionOK bool
			if err := tx.QueryRow(ctx, `
				SELECT EXISTS (
					SELECT 1 FROM course_editions
					WHERE edition_id = $1 AND status = 'published'
				)
			`, editionID).Scan(&editionOK); err != nil {
				return err
			}
			if !editionOK {
				return apperr.Invalid("edition_id is not a published course edition.")
			}
		}

		if len(levels) > 0 {
			if _, err := tx.Exec(ctx, `
				INSERT INTO level_progress (
					user_id, edition_id, level_key, best_stars, best_wpm, clears,
					seconds, first_cleared_at, updated_at
				)
				SELECT $1, $2, level_key, best_stars, best_wpm, 1, 0, $3, $3
				FROM unnest($4::text[], $5::integer[], $6::integer[]) AS incoming(level_key, best_stars, best_wpm)
				ON CONFLICT (user_id, edition_id, level_key) DO UPDATE SET
					best_stars = GREATEST(level_progress.best_stars, EXCLUDED.best_stars),
					best_wpm = GREATEST(level_progress.best_wpm, EXCLUDED.best_wpm),
					updated_at = EXCLUDED.updated_at
				WHERE level_progress.best_stars < EXCLUDED.best_stars
					OR level_progress.best_wpm < EXCLUDED.best_wpm
			`, userID, editionID, at, keys, stars, wpms); err != nil {
				return err
			}
		}

		var clears, seconds int
		if err := tx.QueryRow(ctx, `
			SELECT COALESCE(SUM(clears), 0), COALESCE(SUM(seconds), 0)
			FROM level_progress
			WHERE user_id = $1 AND edition_id = $2
		`, userID, editionID).Scan(&clears, &seconds); err != nil {
			return err
		}
		extraLessons := max(0, totals.Lessons-clears)
		extraSeconds := max(0, totals.Seconds-seconds)

		if _, err := tx.Exec(ctx, `
			INSERT INTO carried_totals (user_id, extra_lessons, extra_seconds, best_wpm, updated_at)
			VALUES ($1, $2, $3, $4, $5)
			ON CONFLICT (user_id) DO UPDATE SET
				extra_lessons = GREATEST(carried_totals.extra_lessons, EXCLUDED.extra_lessons),
				extra_seconds = GREATEST(carried_totals.extra_seconds, EXCLUDED.extra_seconds),
				best_wpm = GREATEST(carried_totals.best_wpm, EXCLUDED.best_wpm),
				updated_at = EXCLUDED.updated_at
			WHERE carried_totals.extra_lessons < EXCLUDED.extra_lessons
				OR carried_totals.extra_seconds < EXCLUDED.extra_seconds
				OR carried_totals.best_wpm < EXCLUDED.best_wpm
		`, userID, extraLessons, extraSeconds, totals.BestWPM, at); err != nil {
			return err
		}

		if len(days) > 0 {
			if _, err := tx.Exec(ctx, `
				INSERT INTO activity_days (user_id, day)
				SELECT $1, d::date
				FROM unnest($2::text[]) AS d
				ON CONFLICT (user_id, day) DO NOTHING
			`, userID, days); err != nil {
				return err
			}
		}

		return tx.Commit(ctx)
	})
}
