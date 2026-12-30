package cockroach

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// DefaultEdition is the published course the store reads and writes when a
// completion names no edition. It matches the Stage 1 seed and the
// Postgres store's single course.
const DefaultEdition = "typing-v4"

// Store is the CockroachDB implementation of progress.Store. Connection
// settings mirror the Postgres store; CockroachDB group pools separately.
type Store struct {
	pool    *pgxpool.Pool
	league  leagueGate
	totals  totalsQueue
	edition string
	// onRead, when set, fires once per read with "strong" or "follower"
	// (Stage 5). The API wiring attaches the Prometheus counter.
	onRead     func(kind string)
	onRetry    func()
	startPhase func(operation, phase string) func(string)
}

// SetReadRecorder attaches the read-kind recorder. A nil value or no call
// records nothing.
func (s *Store) SetReadRecorder(fn func(kind string)) { s.onRead = fn }

func (s *Store) recordRead(kind string) {
	if s.onRead != nil {
		s.onRead(kind)
	}
}

func New(ctx context.Context, databaseURL string) (*Store, error) {
	return NewWithEdition(ctx, databaseURL, DefaultEdition)
}

func NewWithEdition(ctx context.Context, databaseURL, edition string) (*Store, error) {
	return NewWithPool(ctx, databaseURL, edition, 10)
}

// NewWithPool sets the per-process connection budget for this database.
func NewWithPool(ctx context.Context, databaseURL, edition string, maxConns int32) (*Store, error) {
	if edition == "" {
		edition = DefaultEdition
	}
	config, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, err
	}
	config.MaxConns = maxConns
	config.MaxConnLifetimeJitter = 5 * time.Minute
	config.MinConns = 1
	config.MaxConnLifetime = time.Hour
	config.MaxConnIdleTime = 15 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, err
	}
	return &Store{pool: pool, edition: edition, league: newLeagueGate(maxConns)}, nil
}

// Edition is the store's current published edition.
func (s *Store) Edition() string { return s.edition }

func (s *Store) Ping(ctx context.Context) error {
	conn, release, err := s.checkout(ctx, "probe")
	if err != nil {
		return err
	}
	defer release()
	return conn.Ping(ctx)
}

func (s *Store) Close() { s.pool.Close() }

func (s *Store) PoolStats() *pgxpool.Stat { return s.pool.Stat() }

func (s *Store) SetRetryRecorder(record func()) { s.onRetry = record }
