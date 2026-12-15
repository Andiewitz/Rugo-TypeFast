package progress

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// StoredLevel is one level row copied as-is from the old store. Unlike
// ImportLevel it keeps clears, seconds, and both timestamps, because a
// server-to-server copy must not invent or drop history.
type StoredLevel struct {
	Level
}

// StoredDaily is one day slice copied as-is.
type StoredDaily struct {
	Day     time.Time
	Lessons int
	Seconds int
	XP      int
	BestWPM int
}

// StoredAccount is everything one account has in the old store: the per-level
// rows, the carried totals, and every daily slice. The importer writes it to
// the new store and then compares the two summaries.
type StoredAccount struct {
	Levels []Level
	Totals Totals
	Daily  []StoredDaily
}

// CopyStore is the seam the one-off importer needs on both sides. The old
// store reads a full account; the new store writes one exact copy and reads
// it back for the verify step. Keeping it separate from Store means the
// request paths never see it.
type CopyStore interface {
	StoredAccount(ctx context.Context, userID uuid.UUID) (StoredAccount, error)
}

// CopyWriter writes an exact copy of StoredAccount. It must be safe to run
// twice: the second run writes the same values and the summaries stay equal.
type CopyWriter interface {
	StoreAccountCopy(ctx context.Context, userID uuid.UUID, account StoredAccount, at time.Time) error
}

// AccountIDs lists every account that has progress rows. The importer walks
// this list; a per-account rerun can pass one id instead.
type AccountIDs interface {
	ProgressAccountIDs(ctx context.Context) ([]uuid.UUID, error)
}

// SummariesEqual reports whether two snapshots agree on the numbers the
// verify step checks: cleared levels, stars, lessons (clears plus carried
// extras), seconds (level seconds plus carried extras), and best WPM.
// XP follows from the level count, so it needs no separate check.
func SummariesEqual(a, b Summary) bool {
	return a.LevelsCleared == b.LevelsCleared &&
		a.Stars == b.Stars &&
		a.Lessons == b.Lessons &&
		a.Seconds == b.Seconds &&
		a.BestWPM == b.BestWPM
}
