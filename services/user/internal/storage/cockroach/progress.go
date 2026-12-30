package cockroach

import (
	"context"
	"errors"
	"math/rand/v2"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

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

const levelsSQL = `
		SELECT ` + levelColumns + `
		FROM level_progress
		WHERE user_id = $1 AND edition_id = $2
		ORDER BY level_key
	`

const carriedSQL = `
		SELECT extra_lessons, extra_seconds, best_wpm
		FROM carried_totals
		WHERE user_id = $1
	`

const dailySQL = `
		SELECT lessons, seconds, xp, best_wpm
		FROM progress_daily
		WHERE user_id = $1 AND day = $2::date
	`

const activitySQL = `
		SELECT day
		FROM activity_days
		WHERE user_id = $1
		ORDER BY day
	`

func (s *Store) ProgressLevels(ctx context.Context, userID uuid.UUID) ([]progress.Level, error) {
	levels, err := s.progressLevelsWith(ctx, s.pool, userID)
	if err == nil {
		s.recordRead("strong")
	}
	return levels, err
}

func (s *Store) progressLevelsWith(ctx context.Context, q querier, userID uuid.UUID) ([]progress.Level, error) {
	rows, err := q.Query(ctx, levelsSQL, userID, s.edition)
	if err != nil {
		return nil, err
	}
	return readLevels(rows)
}

func readLevels(rows pgx.Rows) ([]progress.Level, error) {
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
	return readCarried(s.pool.QueryRow(ctx, carriedSQL, userID))
}

func readCarried(row pgx.Row) (progress.Totals, error) {
	var totals progress.Totals
	err := row.Scan(&totals.ExtraLessons, &totals.ExtraSeconds, &totals.BestWPM)
	if errors.Is(err, pgx.ErrNoRows) {
		return progress.Totals{}, nil
	}
	return totals, err
}

// ProgressOnDay reads the same UTC bucket used by the leaderboard cursor.
// The primary key guarantees at most one rollup per account and day.
func (s *Store) ProgressOnDay(ctx context.Context, userID uuid.UUID, day time.Time) (progress.DailyTotals, error) {
	conn, release, err := s.checkout(ctx, "league_totals")
	if err != nil {
		return progress.DailyTotals{}, err
	}
	defer release()
	return readDaily(conn.QueryRow(ctx, dailySQL, userID, day.UTC().Format(time.DateOnly)))
}

func readDaily(row pgx.Row) (progress.DailyTotals, error) {
	var score progress.DailyTotals
	err := row.Scan(&score.Lessons, &score.Seconds, &score.XP, &score.BestWPM)
	if errors.Is(err, pgx.ErrNoRows) {
		return progress.DailyTotals{}, nil
	}
	return score, err
}

// DailyLeaderboard returns one UTC day's rollup in ranking order. The
// leaderboard index covers day, lessons, best WPM, XP, and user id in this
// exact order, so the query reads at most limit rows. It is a strong read:
// the learner's own lesson must count as soon as it is recorded.
func (s *Store) DailyLeaderboard(ctx context.Context, day time.Time, limit int, after *progress.DailyBoardEntry, beforeRead func()) ([]progress.DailyBoardEntry, error) {
	if limit <= 0 {
		return []progress.DailyBoardEntry{}, nil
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
	return s.readScores(ctx, query+scoreOrder+" LIMIT $2", limit, beforeRead, args...)
}

const scoreOrder = ` ORDER BY lessons DESC, best_wpm DESC, xp DESC, user_id ASC`

// DailyForMembers reads at most one rollup per candidate. There is no
// identity data in the learning store.
func (s *Store) DailyForMembers(ctx context.Context, day time.Time, ids []uuid.UUID) ([]progress.DailyBoardEntry, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	keys := make([]pgtype.UUID, len(ids))
	for i, id := range ids {
		keys[i] = pgtype.UUID{Bytes: id, Valid: true}
	}
	return s.readScores(ctx, `
		SELECT user_id, lessons, xp, best_wpm FROM progress_daily
		WHERE day=$1::date AND user_id=ANY($2::uuid[])`+scoreOrder, len(ids), nil, day.UTC().Format(time.DateOnly), keys)
}

func (s *Store) readScores(ctx context.Context, query string, limit int, beforeRead func(), args ...any) ([]progress.DailyBoardEntry, error) {
	entries := make([]progress.DailyBoardEntry, 0, min(limit, 1024))
	conn, release, err := s.leaguePageCheckout(ctx)
	if err != nil {
		return nil, err
	}
	defer release()
	// No snapshot has been read while waiting for the lease. Seal the
	// group before sending SQL so a later save always gets a new query.
	if beforeRead != nil {
		beforeRead()
	}
	rows, err := conn.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var entry progress.DailyBoardEntry
		var id pgtype.UUID
		if err := rows.Scan(&id, &entry.Lessons, &entry.XP, &entry.BestWPM); err != nil {
			return nil, err
		}
		entry.UserID = id.Bytes
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	s.recordRead("strong")
	return entries, nil
}

func (s *Store) ActivityDays(ctx context.Context, userID uuid.UUID) ([]time.Time, error) {
	rows, err := s.pool.Query(ctx, activitySQL, userID)
	if err != nil {
		return nil, err
	}
	return readDays(rows)
}

func readDays(rows pgx.Rows) ([]time.Time, error) {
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
// before the next attempt, either implicitly or via a deferred rollback.
func (s *Store) withRetry(ctx context.Context, attempts int, fn func() error) error {
	var err error
	for attempt := 0; attempt < attempts; attempt++ {
		if attempt > 0 {
			backoff := time.Duration(1<<min(attempt, 5)) * 5 * time.Millisecond
			backoff += time.Duration(rand.IntN(10)) * time.Millisecond
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(backoff):
				if s.onRetry != nil {
					s.onRetry()
				}
			}
		}
		err = fn()
		if err == nil || !isSerializationFailure(err) {
			return err
		}
	}
	return err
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

	return s.withRetry(ctx, 12, func() error {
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
