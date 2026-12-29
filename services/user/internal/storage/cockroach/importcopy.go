package cockroach

import (
	"context"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
)

// StoredAccount reads one account's whole progress history in the store's
// edition, for the importer verify step and for tests. Carried totals and
// daily slices are part of the copy, so the summary math sees everything.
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

// StoreAccountCopy writes an exact copy of StoredAccount into the store's
// edition. Unlike ImportProgress it keeps clears, seconds, and timestamps:
// this is the server-to-server copy, not a device backfill, so history must
// survive unchanged. Writing the same copy twice lands the same values
// (every write sets the stored value, never adds to it), and a verify after
// either run sees identical summaries. Unknown levels fail the whole copy.
func (s *Store) StoreAccountCopy(ctx context.Context, userID uuid.UUID, account progress.StoredAccount, at time.Time) error {
	editionID := s.edition
	keys := make([]string, len(account.Levels))
	for i, level := range account.Levels {
		keys[i] = level.Key
	}

	return s.withRetry(ctx, 12, func() error {
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback(ctx) }()

		var published bool
		if err := tx.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM course_editions
				WHERE edition_id = $1 AND status = 'published'
			)
		`, editionID).Scan(&published); err != nil {
			return err
		}
		if !published {
			return apperr.Invalid("edition_id is not a published course edition.")
		}

		if len(account.Levels) > 0 {
			var found int
			if err := tx.QueryRow(ctx, `
				SELECT count(*)
				FROM levels
				WHERE edition_id = $1 AND level_key = ANY($2::text[])
			`, editionID, keys).Scan(&found); err != nil {
				return err
			}
			if found != len(account.Levels) {
				return apperr.Invalid("level_key is not in the published course edition.")
			}
		}

		for _, level := range account.Levels {
			first := level.FirstClearedAt
			if first.IsZero() {
				first = at
			}
			updated := level.UpdatedAt
			if updated.IsZero() {
				updated = at
			}
			if _, err := tx.Exec(ctx, `
				INSERT INTO level_progress (
					user_id, edition_id, level_key, best_stars, best_wpm, clears,
					seconds, first_cleared_at, updated_at
				)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
				ON CONFLICT (user_id, edition_id, level_key) DO UPDATE SET
					best_stars = EXCLUDED.best_stars,
					best_wpm = EXCLUDED.best_wpm,
					clears = EXCLUDED.clears,
					seconds = EXCLUDED.seconds,
					first_cleared_at = EXCLUDED.first_cleared_at,
					updated_at = EXCLUDED.updated_at
			`, userID, editionID, level.Key, level.Stars, level.BestWPM, level.Clears, level.Seconds, first, updated); err != nil {
				return err
			}
		}

		if account.Totals.ExtraLessons > 0 || account.Totals.ExtraSeconds > 0 || account.Totals.BestWPM > 0 {
			if _, err := tx.Exec(ctx, `
				INSERT INTO carried_totals (user_id, extra_lessons, extra_seconds, best_wpm, updated_at)
				VALUES ($1, $2, $3, $4, $5)
				ON CONFLICT (user_id) DO UPDATE SET
					extra_lessons = EXCLUDED.extra_lessons,
					extra_seconds = EXCLUDED.extra_seconds,
					best_wpm = EXCLUDED.best_wpm,
					updated_at = EXCLUDED.updated_at
			`, userID, account.Totals.ExtraLessons, account.Totals.ExtraSeconds, account.Totals.BestWPM, at); err != nil {
				return err
			}
		}

		for _, day := range account.Daily {
			dayText := day.Day.UTC().Format(time.DateOnly)
			if _, err := tx.Exec(ctx, `
				INSERT INTO progress_daily (user_id, day, lessons, seconds, xp, best_wpm)
				VALUES ($1, $2::date, $3, $4, $5, $6)
				ON CONFLICT (user_id, day) DO UPDATE SET
					lessons = EXCLUDED.lessons,
					seconds = EXCLUDED.seconds,
					xp = EXCLUDED.xp,
					best_wpm = EXCLUDED.best_wpm
			`, userID, dayText, day.Lessons, day.Seconds, day.XP, day.BestWPM); err != nil {
				return err
			}
		}

		// The streak list follows the real daily slices. A copied daily row
		// is a real completion day, so its day belongs in activity_days too.
		for _, day := range account.Daily {
			dayText := day.Day.UTC().Format(time.DateOnly)
			if _, err := tx.Exec(ctx, `
				INSERT INTO activity_days (user_id, day)
				VALUES ($1, $2::date)
				ON CONFLICT (user_id, day) DO NOTHING
			`, userID, dayText); err != nil {
				return err
			}
		}

		return tx.Commit(ctx)
	})
}
