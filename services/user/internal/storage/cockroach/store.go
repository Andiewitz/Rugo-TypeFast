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

// DefaultPoolSize is the pool size when a caller does not pass one.
const DefaultPoolSize = 10

// Store is the CockroachDB implementation of progress.Store. Connection
// settings mirror the Postgres store; CockroachDB group pools separately.
type Store struct {
	pool    *pgxpool.Pool
	edition string
	// onRead, when set, fires once per read with "strong" or "follower"
	// (Stage 5). The API wiring attaches the Prometheus counter.
	onRead func(kind string)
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
	return NewWithConfig(ctx, databaseURL, edition, DefaultPoolSize)
}

// NewWithConfig opens the learning store with an explicit pool size.
// maxConns <= 0 falls back to DefaultPoolSize.
func NewWithConfig(ctx context.Context, databaseURL, edition string, maxConns int) (*Store, error) {
	if edition == "" {
		edition = DefaultEdition
	}
	config, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, err
	}
	if maxConns <= 0 {
		maxConns = DefaultPoolSize
	}
	config.MaxConns = int32(maxConns)
	config.MinConns = 1
	config.MaxConnLifetime = time.Hour
	config.MaxConnIdleTime = 15 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, err
	}
	return &Store{pool: pool, edition: edition}, nil
}

// Edition is the store's current published edition.
func (s *Store) Edition() string { return s.edition }

func (s *Store) Ping(ctx context.Context) error { return s.pool.Ping(ctx) }

func (s *Store) Close() { s.pool.Close() }
