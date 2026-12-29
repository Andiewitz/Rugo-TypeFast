package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/identity"
	"typefast/services/user/internal/outbox"
)

type Store struct {
	cleanupStore
	pool *pgxpool.Pool
	// cipher locks one-time tokens before they reach the outbox payload.
	// It may be nil only when every enqueue path is unused, as in a store
	// opened for read-only queries; enqueueEmail fails then, never plain.
	cipher *outbox.TokenCipher
}

func New(ctx context.Context, databaseURL string) (*Store, error) {
	return NewWithCipher(ctx, databaseURL, nil)
}

// NewWithCipher opens the store and locks every outbox token it writes with
// cipher. The API passes the configured key; a nil cipher makes enqueue fail
// rather than store a plain token.
func NewWithCipher(ctx context.Context, databaseURL string, cipherKey *outbox.TokenCipher) (*Store, error) {
	return NewWithPool(ctx, databaseURL, cipherKey, 10)
}

// NewWithPool sets the per-process connection budget for this database.
func NewWithPool(ctx context.Context, databaseURL string, cipherKey *outbox.TokenCipher, maxConns int32) (*Store, error) {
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
	return &Store{pool: pool, cipher: cipherKey, cleanupStore: cleanupStore{pool}}, nil
}

func (s *Store) Ping(ctx context.Context) error {
	return s.pool.Ping(ctx)
}

func (s *Store) Close() {
	s.pool.Close()
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// Unique constraint names that callers need to tell apart.
const (
	usersEmailKey      = "users_email_key"
	usersCognitoSubKey = "users_cognito_sub_key"
)

func isConstraintViolation(err error, constraint string) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == constraint
}

func mapNotFound(err error, code string) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return apperr.NotFound(code)
	}
	return err
}

func scanUser(row pgx.Row) (identity.User, error) {
	var user identity.User
	var status string
	err := row.Scan(
		&user.ID,
		&user.Email,
		&user.PasswordHash,
		&status,
		&user.DisplayName,
		&user.EmailVerifiedAt,
		&user.LastLoginAt,
		&user.CreatedAt,
		&user.UpdatedAt,
		&user.DeletedAt,
		&user.CognitoSub,
		&user.RevokedBefore,
	)
	if err != nil {
		return identity.User{}, err
	}
	user.Status = identity.Status(status)
	return user, nil
}

func scanUserRows(rows pgx.Rows) (identity.User, error) {
	var user identity.User
	var status string
	err := rows.Scan(
		&user.ID,
		&user.Email,
		&user.PasswordHash,
		&status,
		&user.DisplayName,
		&user.EmailVerifiedAt,
		&user.LastLoginAt,
		&user.CreatedAt,
		&user.UpdatedAt,
		&user.DeletedAt,
		&user.CognitoSub,
		&user.RevokedBefore,
	)
	if err != nil {
		return identity.User{}, err
	}
	user.Status = identity.Status(status)
	return user, nil
}

const userColumns = `id, email, password_hash, status, display_name, email_verified_at, last_login_at, created_at, updated_at, deleted_at, COALESCE(cognito_sub, '') AS cognito_sub, revoked_before`

func (s *Store) PoolStats() *pgxpool.Stat { return s.pool.Stat() }
