package register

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
	tokenPurposeEmailVerify = "email_verify"
	verificationTTL         = 24 * time.Hour
)

type Token struct {
	ID        uuid.UUID
	UserID    uuid.UUID
	Hash      []byte
	ExpiresAt time.Time
}

type Store interface {
	// Each method writes its audit row in the same transaction (I1).
	CreateRegistration(ctx context.Context, user identity.User, token Token, email mailer.Message, event audit.Event) error
	ResendVerification(ctx context.Context, email string, token Token, message mailer.Message, event audit.Event) (bool, error)
	ConsumeVerification(ctx context.Context, tokenHash []byte, event audit.Event) (identity.User, error)
}

type Service struct {
	store        Store
	publicAppURL string
	logger       *slog.Logger
}

func NewService(store Store, publicAppURL string, logger *slog.Logger) *Service {
	return &Service{store: store, publicAppURL: publicAppURL, logger: logger}
}

func (s *Service) Register(ctx context.Context, email, password, ip string) (identity.User, error) {
	normalized, err := identity.NormalizeEmail(email)
	if err != nil {
		return identity.User{}, err
	}
	if err := identity.ValidatePassword(password); err != nil {
		return identity.User{}, err
	}

	passwordHash, err := identity.HashPassword(password)
	if err != nil {
		return identity.User{}, fmt.Errorf("hash password: %w", err)
	}

	userID := uuid.Must(uuid.NewV7())
	tokenID := uuid.Must(uuid.NewV7())
	rawToken, tokenHash, err := token.Generate(32)
	if err != nil {
		return identity.User{}, fmt.Errorf("generate verification token: %w", err)
	}

	now := time.Now().UTC()
	user := identity.User{
		ID:           userID,
		Email:        normalized,
		PasswordHash: passwordHash,
		Status:       identity.StatusPending,
		CreatedAt:    now,
		UpdatedAt:    now,
	}

	record := Token{
		ID:        tokenID,
		UserID:    userID,
		Hash:      tokenHash,
		ExpiresAt: now.Add(verificationTTL),
	}

	message := s.verificationMessage(normalized, rawToken)
	event := audit.Event{SubjectID: &userID, Action: "auth.register", IP: ip}
	if err := s.store.CreateRegistration(ctx, user, record, message, event); err != nil {
		return identity.User{}, err
	}

	return user, nil
}

func (s *Service) VerifyEmail(ctx context.Context, rawToken, ip string) (identity.User, error) {
	if rawToken == "" {
		return identity.User{}, apperr.Invalid("Verification token is required.")
	}
	// The store fills the subject from the token owner inside the tx.
	event := audit.Event{Action: "auth.email_verified", IP: ip}
	user, err := s.store.ConsumeVerification(ctx, token.Hash(rawToken), event)
	if err != nil {
		return identity.User{}, err
	}
	return user, nil
}

func (s *Service) ResendVerification(ctx context.Context, email, ip string) error {
	normalized, err := identity.NormalizeEmail(email)
	if err != nil {
		return err
	}

	rawToken, tokenHash, err := token.Generate(32)
	if err != nil {
		return fmt.Errorf("generate verification token: %w", err)
	}
	now := time.Now().UTC()
	record := Token{
		ID:        uuid.Must(uuid.NewV7()),
		Hash:      tokenHash,
		ExpiresAt: now.Add(verificationTTL),
	}
	event := audit.Event{Action: "auth.verification_resent", IP: ip}
	_, err = s.store.ResendVerification(ctx, normalized, record, s.verificationMessage(normalized, rawToken), event)
	return err
}

func (s *Service) verificationMessage(email, rawToken string) mailer.Message {
	// The token rides in the fragment so it never reaches a server access log or
	// a Referer header; the client reads location.hash and posts it.
	//
	// The stored outbox payload carries the raw token and the link path, but
	// never the full one-time link. The worker reconstructs the link at send time.
	return mailer.Message{
		To:       email,
		Subject:  "Verify your Type Fast email",
		Text:     "Confirm your email address to activate your Type Fast account at /verify-email.\n\nThis link expires in 24 hours. If you did not create an account, ignore this email.\n",
		Token:    rawToken,
		LinkPath: "/verify-email",
	}
}
