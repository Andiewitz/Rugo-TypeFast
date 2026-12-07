package recovery

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/identity"
	"typefast/services/user/internal/mailer"
	"typefast/services/user/internal/token"
)

const (
	tokenPurposePasswordReset = "password_reset"
	resetTTL                  = 30 * time.Minute
)

type Token struct {
	ID        uuid.UUID
	Hash      []byte
	ExpiresAt time.Time
}

type Store interface {
	CreatePasswordReset(ctx context.Context, email string, token Token, message mailer.Message) (bool, error)
	ResetPassword(ctx context.Context, tokenHash []byte, passwordHash string) (identity.User, error)
}

// TokenRevoker marks a cut-off so access tokens issued before it stop working.
// A reset cannot recall a signed token, so the marker is what forces the
// attacker's copy out on the replica that handled the reset.
type TokenRevoker interface {
	MarkIssuedBefore(userID uuid.UUID, before time.Time)
}

type Service struct {
	store        Store
	publicAppURL string
	audit        audit.Recorder
	revoker      TokenRevoker
	logger       *slog.Logger
}

func NewService(store Store, publicAppURL string, recorder audit.Recorder, revoker TokenRevoker, logger *slog.Logger) *Service {
	return &Service{store: store, publicAppURL: publicAppURL, audit: recorder, revoker: revoker, logger: logger}
}

func (s *Service) ForgotPassword(ctx context.Context, email, ip string) error {
	normalized, err := identity.NormalizeEmail(email)
	if err != nil {
		return err
	}

	rawToken, tokenHash, err := token.Generate(32)
	if err != nil {
		return fmt.Errorf("generate password reset token: %w", err)
	}

	now := time.Now().UTC()
	record := Token{
		ID:        uuid.Must(uuid.NewV7()),
		Hash:      tokenHash,
		ExpiresAt: now.Add(resetTTL),
	}
	// The token rides in the fragment so it never reaches a server access log or
	// a Referer header; the client reads location.hash and posts it.
	//
	// The stored outbox payload carries the raw token and the link path, but
	// never the full one-time link. The worker reconstructs the link at send time.
	message := mailer.Message{
		To:       normalized,
		Subject:  "Reset your Type Fast password",
		Text:     "Reset your Type Fast password at /reset-password.\n\nThis link expires in 30 minutes and can be used once. If you did not request this, ignore this email.\n",
		Token:    rawToken,
		LinkPath: "/reset-password",
	}

	sent, err := s.store.CreatePasswordReset(ctx, normalized, record, message)
	if err != nil {
		return err
	}
	if sent {
		_ = s.audit.Record(ctx, audit.Event{Action: "auth.password_reset_requested", IP: ip})
	}
	return nil
}

func (s *Service) ResetPassword(ctx context.Context, rawToken, password, ip string) error {
	if rawToken == "" {
		return apperr.Invalid("Reset token is required.")
	}
	if err := identity.ValidatePassword(password); err != nil {
		return err
	}
	passwordHash, err := identity.HashPassword(password)
	if err != nil {
		return fmt.Errorf("hash password: %w", err)
	}

	user, err := s.store.ResetPassword(ctx, token.Hash(rawToken), passwordHash)
	if err != nil {
		return err
	}

	// Storage stamps the same instant on revoked_before, so other replicas pick
	// this up on their next refresh while this one enforces it immediately.
	marker := user.UpdatedAt
	if marker.IsZero() {
		marker = time.Now().UTC()
	}
	if s.revoker != nil {
		s.revoker.MarkIssuedBefore(user.ID, marker)
	}

	_ = s.audit.Record(ctx, audit.Event{
		ActorID:   &user.ID,
		SubjectID: &user.ID,
		Action:    "auth.password_reset",
		IP:        ip,
	})
	return nil
}
