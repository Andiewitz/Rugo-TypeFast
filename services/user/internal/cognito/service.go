package cognito

import (
	"context"
	"log/slog"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/identity"
	"typefast/services/user/internal/observability"
	"typefast/services/user/internal/session"
)

// Store is the part of PostgreSQL this service needs. Accounts are the
// service's own, so Cognito only decides who is signing in.
type Store interface {
	GetUserByCognitoSub(ctx context.Context, rawSub string) (identity.User, error)
	GetUserByID(ctx context.Context, id uuid.UUID) (identity.User, error)
	CreateUserFromCognito(ctx context.Context, user identity.User, rawSub string) (identity.User, error)
	LinkCognitoSub(ctx context.Context, userID uuid.UUID, rawSub string) (identity.User, error)
	UpdateLastLogin(ctx context.Context, userID uuid.UUID, at time.Time) error
	UserAuthorization(ctx context.Context, userID uuid.UUID) ([]string, []string, error)
}

// IdentityVerifier turns a raw id token into trusted claims.
type IdentityVerifier interface {
	Verify(ctx context.Context, rawIDToken string) (Claims, error)
}

// SessionIssuer mints the session this service owns. Cognito tokens never
// become the API's credentials.
type SessionIssuer interface {
	Create(ctx context.Context, userID uuid.UUID, roles, permissions []string, userAgent, ip string) (session.Tokens, error)
}

// Service signs people in with a Cognito id token and keeps the same local
// account, roles, session, and ban behaviour as password sign-in.
type Service struct {
	store    Store
	verifier IdentityVerifier
	sessions SessionIssuer
	audit    audit.Recorder
	logger   *slog.Logger
	metrics  observability.Metrics
}

func NewService(store Store, verifier IdentityVerifier, sessions SessionIssuer, recorder audit.Recorder, logger *slog.Logger) *Service {
	return &Service{store: store, verifier: verifier, sessions: sessions, audit: recorder, logger: logger, metrics: observability.NewNoopMetrics()}
}

// SetMetrics attaches the failure counters. A nil value keeps the noop
// counters, so tests and the harness need no metrics to work.
func (s *Service) SetMetrics(metrics observability.Metrics) {
	if metrics != nil {
		s.metrics = metrics
	}
}

// Session exchanges a verified Cognito identity for a local session.
//
// The first sign-in creates the account; later ones reuse it by subject. An
// existing local account for the same email is never linked automatically:
// doing that on the strength of an email claim would let whoever controls that
// address at the identity provider take over the local account.
func (s *Service) Session(ctx context.Context, idToken, userAgent, ip string) (session.Tokens, identity.User, error) {
	claims, err := s.verifier.Verify(ctx, idToken)
	if err != nil {
		return session.Tokens{}, identity.User{}, err
	}

	user, err := s.store.GetUserByCognitoSub(ctx, claims.Subject)
	if err != nil {
		if !apperr.IsKind(err, apperr.KindNotFound) {
			return session.Tokens{}, identity.User{}, err
		}
		user, err = s.create(ctx, claims)
		if err != nil {
			return session.Tokens{}, identity.User{}, err
		}
	}

	if user.Status != identity.StatusActive {
		return session.Tokens{}, identity.User{}, apperr.Forbidden("account_not_active")
	}

	return s.start(ctx, user, userAgent, ip)
}

// Link attaches a Cognito subject to an account the caller already owns. The
// verified email has to match the account, so a token for another person's
// address cannot be attached here.
func (s *Service) Link(ctx context.Context, userID uuid.UUID, idToken string) (identity.User, error) {
	claims, err := s.verifier.Verify(ctx, idToken)
	if err != nil {
		return identity.User{}, err
	}

	user, err := s.store.GetUserByID(ctx, userID)
	if err != nil {
		return identity.User{}, err
	}

	email, err := identity.NormalizeEmail(claims.Email)
	if err != nil || email != user.Email {
		return identity.User{}, apperr.New(
			apperr.KindForbidden,
			"email_mismatch",
			"The identity's verified email does not match this account.",
		)
	}

	linked, err := s.store.LinkCognitoSub(ctx, userID, claims.Subject)
	if err != nil {
		return identity.User{}, err
	}

	s.recordAudit(ctx, &userID, "auth.cognito_linked", nil)
	return linked, nil
}

func (s *Service) create(ctx context.Context, claims Claims) (identity.User, error) {
	email, err := identity.NormalizeEmail(claims.Email)
	if err != nil {
		return identity.User{}, apperr.Invalid("The identity token does not carry a usable email address.")
	}

	user, err := s.store.CreateUserFromCognito(ctx, identity.User{
		Email:       email,
		DisplayName: claims.Name,
	}, claims.Subject)
	if err != nil {
		if apperr.Code(err) == "email_exists" {
			return identity.User{}, apperr.New(
				apperr.KindConflict,
				"email_exists",
				"An account already exists for this address. Sign in with your password and link the identity instead.",
			)
		}
		return identity.User{}, err
	}

	observability.LoggerFor(ctx, s.logger).Info("account created from identity provider", "user_id", user.ID)
	return user, nil
}

func (s *Service) start(ctx context.Context, user identity.User, userAgent, ip string) (session.Tokens, identity.User, error) {
	roles, permissions, err := s.store.UserAuthorization(ctx, user.ID)
	if err != nil {
		return session.Tokens{}, identity.User{}, err
	}

	tokens, err := s.sessions.Create(ctx, user.ID, roles, permissions, userAgent, ip)
	if err != nil {
		return session.Tokens{}, identity.User{}, err
	}

	if err := s.store.UpdateLastLogin(ctx, user.ID, time.Now().UTC()); err != nil {
		observability.LoggerFor(ctx, s.logger).Warn("failed to update last login", "user_id", user.ID, "error", err)
	}

	s.recordAudit(ctx, &user.ID, "auth.login", map[string]any{"provider": "cognito"})
	return tokens, user, nil
}

func (s *Service) recordAudit(ctx context.Context, userID *uuid.UUID, action string, metadata map[string]any) {
	if err := s.audit.Record(ctx, audit.Event{
		SubjectID: userID,
		Action:    action,
		Metadata:  metadata,
	}); err != nil {
		if s.metrics != nil {
			s.metrics.AddAuditWriteFailed()
		}
		observability.LoggerFor(ctx, s.logger).Warn("failed to record audit event", "action", action, "error", err)
	}
}
