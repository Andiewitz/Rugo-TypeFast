package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"typefast/services/user/internal/outbox"
)

// ClaimOutbox leases one row immediately before its send. The transaction
// finishes before SMTP starts. A crashed worker leaves an expiring lease.
func (s *Store) ClaimOutbox(ctx context.Context) (outbox.Message, bool, error) {
	var m outbox.Message
	err := s.pool.QueryRow(ctx, `
 WITH next AS (
 SELECT id FROM outbox_events
 WHERE processed_at IS NULL AND available_at<=now()
 ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
 )
 UPDATE outbox_events e SET attempts=attempts+1,
 claim_id=gen_random_uuid(), available_at=now()+interval '60 seconds'
 FROM next WHERE e.id=next.id
 RETURNING e.id,e.claim_id,e.topic,e.payload,e.attempts
 `).Scan(&m.ID, &m.ClaimID, &m.Topic, &m.Payload, &m.Attempts)
	if errors.Is(err, pgx.ErrNoRows) {
		return m, false, nil
	}
	return m, err == nil, err
}

// A late sender cannot acknowledge or reschedule another worker's claim.
func (s *Store) FinishOutbox(ctx context.Context, m outbox.Message, reason string, retryAfter time.Duration) error {
	tag, err := s.pool.Exec(ctx, `
 UPDATE outbox_events
 SET processed_at=CASE WHEN $4::float8=0 THEN now() ELSE NULL END,
 available_at=now()+make_interval(secs=>$4::float8),
 last_error=NULLIF($3,''),claim_id=NULL
 WHERE id=$1 AND claim_id=$2 AND processed_at IS NULL AND available_at>now()
 `, m.ID, m.ClaimID, reason, retryAfter.Seconds())
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return outbox.ErrLeaseLost
	}
	return nil
}

func (s *Store) OutboxCounts(ctx context.Context) (pending, expired int64, err error) {
	err = s.pool.QueryRow(ctx, `SELECT count(*), count(*) FILTER(WHERE claim_id IS NOT NULL AND available_at<=now())
 FROM outbox_events WHERE processed_at IS NULL`).Scan(&pending, &expired)
	return
}
