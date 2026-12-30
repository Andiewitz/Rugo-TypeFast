package cockroach

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/progress"
)

// Claim and inspect the previous level in one round trip. An invalid level
// rolls back the attempt claim. The transaction must remain serializable so
// distinct first clears can't both see an empty level and award XP.
func claimCompletion(ctx context.Context, conn *pgxpool.Conn, userID uuid.UUID, edition string, c progress.Completion, at time.Time) (bool, bool, error) {
	var published, exists, accepted bool
	batch := &pgx.Batch{}
	batch.Queue("BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE")
	batch.Queue(`
        SELECT EXISTS (
            SELECT 1 FROM course_editions e JOIN levels l ON l.edition_id=e.edition_id
            WHERE e.edition_id=$2 AND l.level_key=$3 AND e.status='published'
        ), EXISTS (
            SELECT 1 FROM level_progress
            WHERE user_id=$1 AND edition_id=$2 AND level_key=$3
        )
    `, userID, edition, c.LevelKey).QueryRow(func(row pgx.Row) error {
		return row.Scan(&published, &exists)
	})
	batch.Queue(`
        INSERT INTO attempts (user_id, completion_id, edition_id, level_key, stars, wpm, seconds, accepted_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (user_id, completion_id) DO NOTHING
        RETURNING true
    `, userID, c.ID, edition, c.LevelKey, c.Stars, c.WPM, c.Seconds, at).QueryRow(func(row pgx.Row) error {
		if err := row.Scan(&accepted); !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		return nil
	})
	if err := conn.SendBatch(ctx, batch).Close(); err != nil {
		return false, false, err
	}
	if !published {
		return false, false, apperr.Invalid("level_key is not in the published course edition.")
	}
	return accepted, !exists, nil
}

// Include the commit in the last batch, but still check its result before
// reporting an award. As with pgx.Tx.Commit, a rollback tag is an error.
func commitCompletion(ctx context.Context, conn *pgxpool.Conn, batch *pgx.Batch) error {
	batch.Queue("COMMIT").Exec(func(tag pgconn.CommandTag) error {
		if tag.String() == "ROLLBACK" {
			return pgx.ErrTxCommitRollback
		}
		return nil
	})
	return conn.SendBatch(ctx, batch).Close()
}

// RecordProgress uses two batches on the same connection. BEGIN travels
// with validation and the claim. Only a successful claim allows the three
// mutations to travel with COMMIT. Serialization failures retry both.
func (s *Store) RecordProgress(ctx context.Context, userID uuid.UUID, c progress.Completion, at time.Time) (progress.RecordResult, error) {
	var result progress.RecordResult
	edition := s.editionFor(c)
	day := at.UTC().Format(time.DateOnly)
	err := s.withRetry(ctx, 12, func() error {
		conn, release, err := s.checkout(ctx, "save")
		if err != nil {
			return err
		}
		defer release()
		defer func() {
			// A validation error can leave the claim open. pgxpool also
			// discards the connection if cancellation prevents cleanup.
			if conn.Conn().PgConn().TxStatus() != 'I' {
				_, _ = conn.Exec(ctx, "ROLLBACK")
			}
		}()
		accepted, first, err := claimCompletion(ctx, conn, userID, edition, c, at)
		if err != nil {
			return err
		}
		var level progress.Level
		readLevel := func(row pgx.Row) error {
			var err error
			level, err = scanLevel(row)
			return err
		}
		batch := &pgx.Batch{}
		if !accepted {
			batch.Queue(`SELECT `+levelColumns+` FROM level_progress
            WHERE user_id=$1 AND edition_id=$2 AND level_key=$3`, userID, edition, c.LevelKey).QueryRow(readLevel)
			if err := commitCompletion(ctx, conn, batch); err != nil {
				return err
			}
			result = progress.RecordResult{Level: level}
			return nil
		}
		xp := 0
		if first {
			xp = progress.XPPerLevel
		}
		batch.Queue(`
            INSERT INTO level_progress (
                user_id, edition_id, level_key, best_stars, best_wpm, clears,
                seconds, first_cleared_at, updated_at
            ) VALUES ($1,$2,$3,$4,$5,1,$6,$7,$7)
            ON CONFLICT (user_id, edition_id, level_key) DO UPDATE SET
                best_stars = GREATEST(level_progress.best_stars, EXCLUDED.best_stars),
                best_wpm = GREATEST(level_progress.best_wpm, EXCLUDED.best_wpm),
                clears = level_progress.clears + 1,
                seconds = level_progress.seconds + EXCLUDED.seconds,
                first_cleared_at = COALESCE(level_progress.first_cleared_at, EXCLUDED.first_cleared_at),
                updated_at = EXCLUDED.updated_at
            RETURNING `+levelColumns, userID, edition, c.LevelKey, c.Stars, c.WPM, c.Seconds, at).QueryRow(readLevel)
		batch.Queue(`
            INSERT INTO progress_daily (user_id, day, lessons, seconds, xp, best_wpm)
            VALUES ($1, $2::date, 1, $3, $4, $5)
            ON CONFLICT (user_id, day) DO UPDATE SET
                lessons = progress_daily.lessons + 1,
                seconds = progress_daily.seconds + EXCLUDED.seconds,
                xp = progress_daily.xp + EXCLUDED.xp,
                best_wpm = GREATEST(progress_daily.best_wpm, EXCLUDED.best_wpm)
        `, userID, day, c.Seconds, xp, c.WPM)
		batch.Queue(`
            INSERT INTO activity_days (user_id,day) VALUES ($1,$2::date)
            ON CONFLICT (user_id,day) DO NOTHING
        `, userID, day)
		if err := commitCompletion(ctx, conn, batch); err != nil {
			return err
		}
		result = progress.RecordResult{Level: level, FirstClear: first, XPAwarded: xp}
		return nil
	})
	if err != nil {
		return progress.RecordResult{}, err
	}
	return result, nil
}
