package postgres

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

type secretMissingError struct{}

// IsMissing reports that the secret table has no row for the name.
func (secretMissingError) IsMissing() bool { return true }

func (secretMissingError) Error() string { return "app secret not found" }

var errSecretMissing = secretMissingError{}

// GetSecret returns one stored deployment secret by name. A missing name is
// reported as errSecretMissing so callers can fall back to another source
// without treating it as a database error.
func (s *Store) GetSecret(ctx context.Context, name string) (string, error) {
	var value string
	err := s.pool.QueryRow(ctx, `SELECT value FROM app_secrets WHERE name = $1`, name).Scan(&value)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errSecretMissing
	}
	if err != nil {
		return "", err
	}
	return value, nil
}

// SetSecret writes or replaces one stored deployment secret. It is used by the
// CLI to put a password in the database instead of in an environment variable.
func (s *Store) SetSecret(ctx context.Context, name, value string) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO app_secrets (name, value)
		VALUES ($1, $2)
		ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, created_at = now()
	`, name, value)
	if err != nil {
		return fmt.Errorf("store secret %s: %w", name, err)
	}
	return nil
}
