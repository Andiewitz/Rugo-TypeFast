// Command cockroachspike proves the three CockroachDB behaviours the
// course/progress plan depends on (docs/plans/2026-12-15-cockroachdb-course-progress.md,
// Stage 0). It is test scaffolding, not product code.
//
// Run a throwaway single-node CockroachDB first, for example:
//
//	docker run -d --name rugo-cockroach-spike -p 26257:26257 -p 8080:8080 \
//	  cockroachdb/cockroach:latest start-single-node --insecure
//
// Then run:
//
//	COCKROACH_URL='postgres://root@127.0.0.1:26257/defaultdb?sslmode=disable' \
//	  go run ./cockroachspike
//
// The program drops and recreates its own spike_* tables. Point it only at
// a throwaway database. Exit code 0 means every core check passed; the
// printed lines are the evidence to paste into the pull request.
package main

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const schema = `
DROP TABLE IF EXISTS spike_activity_days;
DROP TABLE IF EXISTS spike_progress_daily;
DROP TABLE IF EXISTS spike_level_progress;
DROP TABLE IF EXISTS spike_attempts;
DROP TABLE IF EXISTS spike_kv;

CREATE TABLE spike_attempts (
    user_id       UUID NOT NULL,
    completion_id UUID NOT NULL,
    level_key     TEXT NOT NULL,
    stars         SMALLINT NOT NULL,
    wpm           INT NOT NULL,
    seconds       INT NOT NULL,
    accepted_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, completion_id)
);
CREATE TABLE spike_level_progress (
    user_id    UUID NOT NULL,
    level_key  TEXT NOT NULL,
    best_stars SMALLINT NOT NULL DEFAULT 0,
    best_wpm   INT NOT NULL DEFAULT 0,
    clears     INT NOT NULL DEFAULT 0,
    seconds    INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, level_key)
);
CREATE TABLE spike_progress_daily (
    user_id UUID NOT NULL,
    day     DATE NOT NULL,
    lessons INT NOT NULL DEFAULT 0,
    seconds INT NOT NULL DEFAULT 0,
    xp      INT NOT NULL DEFAULT 0,
    best_wpm INT NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
);
CREATE TABLE spike_activity_days (
    user_id UUID NOT NULL,
    day     DATE NOT NULL,
    PRIMARY KEY (user_id, day)
);
CREATE TABLE spike_kv (
    k TEXT PRIMARY KEY,
    v INT NOT NULL
);
`

type result struct {
	already    bool
	firstClear bool
	xp         int
	retries    int
}

var failed atomic.Bool

func check(name string, ok bool, format string, args ...any) {
	status := "PASS"
	if !ok {
		status = "FAIL"
		failed.Store(true)
	}
	fmt.Printf("%s %s: %s\n", status, name, fmt.Sprintf(format, args...))
}

func isSerializationErr(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "40001"
}

// recordCompletion is the plan's write path: one serializable transaction,
// attempts insert first, then level, daily, and activity-day writes. On a
// 40001 serialization error the whole transaction retries with jitter.
func recordCompletion(ctx context.Context, pool *pgxpool.Pool, userID, completionID uuid.UUID, levelKey string, stars, wpm, seconds int) (result, error) {
	var res result
	day := time.Now().UTC().Truncate(24 * time.Hour)
	for attempt := 0; attempt < 30; attempt++ {
		res.retries = attempt
		tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.Serializable})
		if err != nil {
			return res, fmt.Errorf("begin: %w", err)
		}
		if err := recordOnce(ctx, tx, userID, completionID, levelKey, stars, wpm, seconds, day, &res); err != nil {
			_ = tx.Rollback(ctx)
			if isSerializationErr(err) {
				res.retries++
				time.Sleep(time.Duration(rand.Intn(15)+5) * time.Millisecond)
				continue
			}
			return res, err
		}
		if err := tx.Commit(ctx); err != nil {
			if isSerializationErr(err) {
				res.retries++
				time.Sleep(time.Duration(rand.Intn(15)+5) * time.Millisecond)
				continue
			}
			return res, fmt.Errorf("commit: %w", err)
		}
		return res, nil
	}
	return res, fmt.Errorf("recordCompletion: still failing after 30 retries")
}

func recordOnce(ctx context.Context, tx pgx.Tx, userID, completionID uuid.UUID, levelKey string, stars, wpm, seconds int, day time.Time, res *result) error {
	res.already = false
	res.firstClear = false
	res.xp = 0

	var landed uuid.UUID
	err := tx.QueryRow(ctx, `
		INSERT INTO spike_attempts (user_id, completion_id, level_key, stars, wpm, seconds)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (user_id, completion_id) DO NOTHING
		RETURNING completion_id`, userID, completionID, levelKey, stars, wpm, seconds).Scan(&landed)
	if errors.Is(err, pgx.ErrNoRows) {
		res.already = true
		return nil
	}
	if err != nil {
		return fmt.Errorf("insert attempt: %w", err)
	}

	var insertedUser uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO spike_level_progress (user_id, level_key, best_stars, best_wpm, clears, seconds, updated_at)
		VALUES ($1, $2, $3, $4, 1, $5, now())
		ON CONFLICT (user_id, level_key) DO NOTHING
		RETURNING user_id`, userID, levelKey, stars, wpm, seconds).Scan(&insertedUser)
	switch {
	case err == nil:
		res.firstClear = true
		res.xp = 20
	case errors.Is(err, pgx.ErrNoRows):
		if _, err := tx.Exec(ctx, `
			UPDATE spike_level_progress
			SET best_stars = GREATEST(best_stars, $3),
			    best_wpm = GREATEST(best_wpm, $4),
			    clears = clears + 1,
			    seconds = seconds + $5,
			    updated_at = now()
			WHERE user_id = $1 AND level_key = $2`, userID, levelKey, stars, wpm, seconds); err != nil {
			return fmt.Errorf("update level progress: %w", err)
		}
	default:
		return fmt.Errorf("insert level progress: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO spike_progress_daily (user_id, day, lessons, seconds, xp, best_wpm)
		VALUES ($1, $2, 1, $3, $4, $5)
		ON CONFLICT (user_id, day) DO UPDATE SET
			lessons = spike_progress_daily.lessons + 1,
			seconds = spike_progress_daily.seconds + EXCLUDED.seconds,
			xp = spike_progress_daily.xp + EXCLUDED.xp,
			best_wpm = GREATEST(spike_progress_daily.best_wpm, EXCLUDED.best_wpm)`,
		userID, day, seconds, res.xp, wpm); err != nil {
		return fmt.Errorf("upsert daily: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO spike_activity_days (user_id, day) VALUES ($1, $2)
		ON CONFLICT (user_id, day) DO NOTHING`, userID, day); err != nil {
		return fmt.Errorf("insert activity day: %w", err)
	}
	return nil
}

func scalarInt(ctx context.Context, pool *pgxpool.Pool, query string, args ...any) int {
	var v int
	if err := pool.QueryRow(ctx, query, args...).Scan(&v); err != nil {
		fmt.Printf("FAIL scalar query %q: %v\n", query, err)
		failed.Store(true)
		return -1
	}
	return v
}

func main() {
	os.Exit(run())
}

func run() int {
	ctx := context.Background()
	url := os.Getenv("COCKROACH_URL")
	if url == "" {
		url = "postgres://root@127.0.0.1:26257/defaultdb?sslmode=disable"
	}
	fmt.Printf("connecting: %s\n", url)

	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		fmt.Printf("FAIL connect: %v\n", err)
		return 1
	}
	defer pool.Close()
	pool.Config().MaxConns = 32

	var version string
	if err := pool.QueryRow(ctx, "SELECT version()").Scan(&version); err != nil {
		fmt.Printf("FAIL version query: %v\n", err)
		return 1
	}
	fmt.Printf("server version: %s\n", version)

	if _, err := pool.Exec(ctx, schema); err != nil {
		fmt.Printf("FAIL schema: %v\n", err)
		return 1
	}
	fmt.Println("schema: spike tables created")

	userA := uuid.New()
	userB := uuid.New()

	// Check 1: 20 concurrent sends of one completion_id count once.
	{
		completionID := uuid.New()
		const sends = 20
		results := make([]result, sends)
		errs := make([]error, sends)
		var wg sync.WaitGroup
		for i := range sends {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				results[i], errs[i] = recordCompletion(ctx, pool, userA, completionID, "c1l3", 3, 80, 45)
			}(i)
		}
		wg.Wait()

		errCount, alreadyCount, firstCount, retries := 0, 0, 0, 0
		for i := range sends {
			if errs[i] != nil {
				errCount++
				fmt.Printf("  send %d error: %v\n", i, errs[i])
				continue
			}
			retries += results[i].retries
			if results[i].already {
				alreadyCount++
			}
			if results[i].firstClear {
				firstCount++
			}
		}
		clears := scalarInt(ctx, pool, "SELECT clears FROM spike_level_progress WHERE user_id=$1 AND level_key='c1l3'", userA)
		attempts := scalarInt(ctx, pool, "SELECT count(*) FROM spike_attempts WHERE user_id=$1 AND completion_id=$2", userA, completionID)
		today := time.Now().UTC().Truncate(24 * time.Hour)
		lessons := scalarInt(ctx, pool, "SELECT lessons FROM spike_progress_daily WHERE user_id=$1 AND day=$2", userA, today)
		xp := scalarInt(ctx, pool, "SELECT xp FROM spike_progress_daily WHERE user_id=$1 AND day=$2", userA, today)
		check("dedupe-under-concurrency",
			errCount == 0 && attempts == 1 && clears == 1 && lessons == 1 && xp == 20 && alreadyCount == sends-1 && firstCount == 1,
			"sends=%d errors=%d attempts=%d clears=%d lessons=%d xp=%d alreadyCounted=%d firstClearResults=%d clientRetries(40001)=%d",
			sends, errCount, attempts, clears, lessons, xp, alreadyCount, firstCount, retries)
	}

	// Check 2: distinct racing completions of one level grant first-clear XP once.
	{
		const sends = 10
		results := make([]result, sends)
		errs := make([]error, sends)
		var wg sync.WaitGroup
		for i := range sends {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				results[i], errs[i] = recordCompletion(ctx, pool, userB, uuid.New(), "c2l1", 2, 60, 30)
			}(i)
		}
		wg.Wait()

		errCount, firstCount, retries := 0, 0, 0
		for i := range sends {
			if errs[i] != nil {
				errCount++
				fmt.Printf("  send %d error: %v\n", i, errs[i])
				continue
			}
			retries += results[i].retries
			if results[i].firstClear {
				firstCount++
			}
		}
		clears := scalarInt(ctx, pool, "SELECT clears FROM spike_level_progress WHERE user_id=$1 AND level_key='c2l1'", userB)
		today := time.Now().UTC().Truncate(24 * time.Hour)
		xp := scalarInt(ctx, pool, "SELECT xp FROM spike_progress_daily WHERE user_id=$1 AND day=$2", userB, today)
		check("first-clear-xp-once",
			errCount == 0 && clears == sends && xp == 20 && firstCount == 1,
			"sends=%d errors=%d clears=%d xp=%d firstClearResults=%d clientRetries(40001)=%d",
			sends, errCount, clears, xp, firstCount, retries)
	}

	// Check 2b: force a read/write conflict and observe whether the client
	// sees 40001 or CockroachDB resolves it without a client error.
	{
		observed, detail := forcedConflict(ctx, pool, userA)
		fmt.Printf("forced-conflict: 40001-observed=%v (%s)\n", observed, detail)
	}

	// Check 3: AS OF SYSTEM TIME reads a past value, and a bounded-staleness
	// interval read works. On a single node this proves syntax and the
	// time-travel semantics; true follower lag needs 3+ nodes.
	//
	// Syntax findings on CockroachDB v26.4.2 (probed during the spike):
	//   - a bound parameter is rejected: "only constant expressions,
	//     with_min_timestamp, with_max_staleness, or follower_read_timestamp
	//     are allowed" (XXUUU). The timestamp must be a literal, so compute
	//     it in Go and format it into the query text (strconv.Quote-safe
	//     because it comes from time.Format, never from user input).
	//   - AS OF SYSTEM TIME interval '5s' is rejected as "in the future"
	//     (22023): positive intervals mean now()+interval. The bounded
	//     form is a negative interval string: AS OF SYSTEM TIME '-1s'.
	//   - WITH MAX STALENESS / WITH MIN TIMESTAMP after AS OF SYSTEM TIME
	//     is a syntax error (42601) on this version; do not use it.
	{
		if _, err := pool.Exec(ctx, "INSERT INTO spike_kv (k, v) VALUES ('a', 1)"); err != nil {
			fmt.Printf("FAIL kv insert: %v\n", err)
			return 1
		}
		before := time.Now().UTC()
		time.Sleep(50 * time.Millisecond)
		if _, err := pool.Exec(ctx, "UPDATE spike_kv SET v = 2 WHERE k = 'a'"); err != nil {
			fmt.Printf("FAIL kv update: %v\n", err)
			return 1
		}

		// The row was inserted ~50ms ago, so a read '1s' in the past finds no
		// row yet (correct time-travel behaviour: the row did not exist then).
		// After a 1.2s sleep the '-1s' instant is after the update, so the
		// bounded read returns the new value. Single-node: no follower lag.
		var pastV, latestV, boundedV, boundedLaterV int
		pastTS := before.Format("2006-01-02 15:04:05.999999999Z07:00")
		errPast := pool.QueryRow(ctx, "SELECT v FROM spike_kv AS OF SYSTEM TIME '"+pastTS+"' WHERE k = 'a'").Scan(&pastV)
		errLatest := pool.QueryRow(ctx, "SELECT v FROM spike_kv WHERE k = 'a'").Scan(&latestV)
		errBounded := pool.QueryRow(ctx, "SELECT v FROM spike_kv AS OF SYSTEM TIME '-1s' WHERE k = 'a'").Scan(&boundedV)
		time.Sleep(1200 * time.Millisecond)
		errBoundedLater := pool.QueryRow(ctx, "SELECT v FROM spike_kv AS OF SYSTEM TIME '-1s' WHERE k = 'a'").Scan(&boundedLaterV)
		check("as-of-and-bounded-staleness",
			errPast == nil && pastV == 1 && errLatest == nil && latestV == 2 &&
				errors.Is(errBounded, pgx.ErrNoRows) && errBoundedLater == nil && boundedLaterV == 2,
			"asOf(before update)=%d (err=%v) latest=%d (err=%v) bounded('-1s', immediate)=%v (row did not exist then) bounded('-1s', after 1.2s)=%d (err=%v)",
			pastV, errPast, latestV, errLatest, errBounded, boundedLaterV, errBoundedLater)
	}

	// Check 4: array import with unnest works with pgx parameters, as the
	// PostgreSQL import path did.
	{
		days := []time.Time{
			time.Date(2026, 12, 10, 0, 0, 0, 0, time.UTC),
			time.Date(2026, 12, 11, 0, 0, 0, 0, time.UTC),
			time.Date(2026, 12, 11, 0, 0, 0, 0, time.UTC),
		}
		tag, err := pool.Exec(ctx, `
			INSERT INTO spike_activity_days (user_id, day)
			SELECT $1, d FROM unnest($2::date[]) AS t(d)
			ON CONFLICT (user_id, day) DO NOTHING`, userB, days)
		rows := scalarInt(ctx, pool, "SELECT count(*) FROM spike_activity_days WHERE user_id=$1 AND day IN ($2, $3)", userB, days[0], days[1])
		check("unnest-array-import",
			err == nil && tag.RowsAffected() == 2 && rows == 2,
			"inserted=%d stored=%d err=%v (duplicate date in array must collapse to one row)",
			tag.RowsAffected(), rows, err)
	}

	if failed.Load() {
		fmt.Println("result: FAIL")
		return 1
	}
	fmt.Println("result: PASS")
	return 0
}

// forcedConflict opens a serializable transaction, reads a row, lets a
// second transaction commit a write to the same row, then writes from the
// first and commits. It reports whether the client saw a 40001.
func forcedConflict(ctx context.Context, pool *pgxpool.Pool, userID uuid.UUID) (bool, string) {
	txA, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.Serializable})
	if err != nil {
		return false, "begin txA: " + err.Error()
	}
	defer func() { _ = txA.Rollback(ctx) }()

	var clears int
	if err := txA.QueryRow(ctx, "SELECT clears FROM spike_level_progress WHERE user_id=$1 AND level_key='c1l3'", userID).Scan(&clears); err != nil {
		return false, "txA read: " + err.Error()
	}

	// A racing completion commits a write to the same row first.
	if _, err := recordCompletion(ctx, pool, userID, uuid.New(), "c1l3", 3, 81, 10); err != nil {
		return false, "racing write: " + err.Error()
	}

	if _, err := txA.Exec(ctx, "UPDATE spike_level_progress SET seconds = seconds + 1 WHERE user_id=$1 AND level_key='c1l3'", userID); err != nil {
		if isSerializationErr(err) {
			return true, "write in stale transaction returned 40001"
		}
		return false, "write error: " + err.Error()
	}
	if err := txA.Commit(ctx); err != nil {
		if isSerializationErr(err) {
			return true, "commit of stale transaction returned 40001"
		}
		return false, "commit error: " + err.Error()
	}
	return false, "stale transaction committed without a client-visible 40001 (server resolved the conflict)"
}
