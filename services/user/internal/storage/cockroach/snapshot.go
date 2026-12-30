package cockroach

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"typefast/services/user/internal/progress"
)

// ReadSnapshot pipelines the four indexed reads on a single checkout. An
// explicit read-only transaction also pins a common timestamp on servers
// that otherwise execute individual extended-protocol statements separately.
// No result escapes until the batch, including COMMIT, has been drained.
func (s *Store) ReadSnapshot(ctx context.Context, id uuid.UUID, day time.Time) (progress.SnapshotData, error) {
	var result progress.SnapshotData
	batch := &pgx.Batch{}
	batch.Queue("BEGIN TRANSACTION READ ONLY")
	batch.Queue(levelsSQL, id, s.edition).Query(func(rows pgx.Rows) error {
		levels, err := readLevels(rows)
		result.Levels = levels
		return err
	})
	batch.Queue(carriedSQL, id).QueryRow(func(row pgx.Row) error {
		carried, err := readCarried(row)
		result.Carried = carried
		return err
	})
	batch.Queue(activitySQL, id).Query(func(rows pgx.Rows) error {
		days, err := readDays(rows)
		result.ActivityDays = days
		return err
	})
	batch.Queue(dailySQL, id, day.UTC().Format(time.DateOnly)).QueryRow(func(row pgx.Row) error {
		today, err := readDaily(row)
		result.Today = today
		return err
	})
	batch.Queue("COMMIT")
	conn, release, err := s.checkout(ctx, "snapshot")
	if err != nil {
		return progress.SnapshotData{}, err
	}
	defer release()
	if err := conn.SendBatch(ctx, batch).Close(); err != nil {
		return progress.SnapshotData{}, err
	}
	s.recordRead("strong")
	return result, nil
}
