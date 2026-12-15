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
	edition string
}

func New(ctx context.Context, databaseURL string) (*Store, error) {
	return NewWithEdition(ctx, databaseURL, DefaultEdition)
}

func NewWithEdition(ctx context.Context, databaseURL, edition string) (*Store, error) {
	if edition == "" {
		edition = DefaultEdition
	}
	config, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, err
	}
	config.MaxConns = 10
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
