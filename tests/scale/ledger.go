package main

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Missing includes scheduled iterations k6 never started. Compare it with
// dropped_iterations before attributing a gap to the application.
type ledger struct {
	Expected, Matched, Missing, Unexpected, Inconsistent int
	seen                                                 []bool
}

func (l ledger) passed() bool {
	return l.Matched == l.Expected && l.Unexpected == 0 && l.Inconsistent == 0
}

func (l *ledger) attempt(id uuid.UUID, account, accounts int, valid bool) {
	number, err := strconv.Atoi(strings.TrimPrefix(id.String(), "00000000-0000-4000-8000-"))
	if err != nil || number < 1 || number > l.Expected || l.seen[number-1] ||
		account != (number-1)%accounts+1 || !valid {
		l.Unexpected++
		return
	}
	l.seen[number-1] = true
	l.Matched++
	l.Missing--
}

func reconcile(ctx context.Context, pg, cr *pgxpool.Pool, accounts, expected int) (ledger, error) {
	report := ledger{Expected: expected, Missing: expected, seen: make([]bool, expected)}
	owners := make(map[uuid.UUID]int, accounts)
	users, err := pg.Query(ctx, "SELECT id,substring(display_name from 4)::int FROM users")
	if err != nil {
		return report, err
	}
	defer users.Close()
	for users.Next() {
		var id uuid.UUID
		var n int
		if err := users.Scan(&id, &n); err != nil {
			return report, err
		}
		owners[id] = n
	}
	if err := users.Err(); err != nil {
		return report, err
	}
	if len(owners) != accounts {
		return report, fmt.Errorf("expected %d test accounts, got %d", accounts, len(owners))
	}

	rows, err := cr.Query(ctx, `SELECT user_id,completion_id,
		edition_id='typing-v4' AND level_key='c1l1' AND stars=2 AND wpm=35 AND seconds=26
		FROM attempts`)
	if err != nil {
		return report, err
	}
	defer rows.Close()
	for rows.Next() {
		var owner, id uuid.UUID
		var valid bool
		if err := rows.Scan(&owner, &id, &valid); err != nil {
			return report, err
		}
		report.attempt(id, owners[owner], accounts, valid)
	}
	if err := rows.Err(); err != nil {
		return report, err
	}
	err = cr.QueryRow(ctx, projectionCheck).Scan(&report.Inconsistent)
	return report, err
}

// Recompute each projection from accepted attempts. Include orphans on
// either side. A stage must be confined to one UTC day.
const projectionCheck = `
WITH saved AS (
 SELECT user_id, count(*) AS attempts, min(accepted_at AT TIME ZONE 'UTC')::date AS day,
        max(accepted_at AT TIME ZONE 'UTC')::date AS last_day
 FROM attempts GROUP BY user_id
)
SELECT count(*) FROM saved s
FULL JOIN level_progress l USING(user_id)
FULL JOIN progress_daily d USING(user_id)
FULL JOIN activity_days a USING(user_id)
WHERE s.user_id IS NULL OR l.user_id IS NULL OR d.user_id IS NULL OR a.user_id IS NULL
 OR l.level_key != 'c1l1' OR l.edition_id != 'typing-v4' OR l.best_stars != 2 OR l.best_wpm != 35
 OR l.clears != s.attempts OR l.seconds != 26*s.attempts
 OR s.last_day != s.day OR a.day != s.day OR d.day != s.day
 OR d.lessons != s.attempts OR d.xp != 20 OR d.seconds != 26*s.attempts OR d.best_wpm != 35`
