package login

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/identity"
	"typefast/services/user/internal/observability"
	"typefast/services/user/internal/session"
)

type Store interface {
	FindUserByEmail(ctx context.Context, email string) (identity.User, error)
	UpdateLastLogin(ctx context.Context, userID uuid.UUID, at time.Time) error
	UserAuthorization(ctx context.Context, userID uuid.UUID) ([]string, []string, error)
}

type SessionIssuer interface {
	Create(ctx context.Context, userID uuid.UUID, roles, permissions []string, userAgent, ip string) (session.Tokens, error)
}

type Service struct {
	store    Store
	sessions SessionIssuer
	audit    audit.Recorder
	logger   *slog.Logger
	metrics  observability.Metrics
}

func NewService(store Store, sessions SessionIssuer, recorder audit.Recorder, logger *slog.Logger) *Service {
	return &Service{store: store, sessions: sessions, audit: recorder, logger: logger, metrics: observability.NewNoopMetrics()}
}

// SetMetrics attaches the failure counters. A nil value keeps the noop
// counters, so tests and the harness need no metrics to work.
func (s *Service) SetMetrics(metrics observability.Metrics) {
	if metrics != nil {
		s.metrics = metrics
	}
}

func (s *Service) Login(ctx context.Context, email, password, userAgent, ip string) (session.Tokens, identity.User, error) {
	normalized, err := identity.NormalizeEmail(email)
	if err != nil {
		return session.Tokens{}, identity.User{}, apperr.Unauthorized("invalid_credentials")
	}

	user, err := s.store.FindUserByEmail(ctx, normalized)
	if err != nil {
		if apperr.IsKind(err, apperr.KindNotFound) {
			_, _ = identity.VerifyPassword(dummyHash(), password)
			s.recordAudit(ctx, nil, "auth.login_failed", ip)
			return session.Tokens{}, identity.User{}, apperr.Unauthorized("invalid_credentials")
		}
		return session.Tokens{}, identity.User{}, err
	}

	valid, err := identity.VerifyPassword(user.PasswordHash, password)
	if err != nil || !valid {
		s.recordAudit(ctx, &user.ID, "auth.login_failed", ip)
		return session.Tokens{}, identity.User{}, apperr.Unauthorized("invalid_credentials")
	}

	if user.Status != identity.StatusActive {
		return session.Tokens{}, identity.User{}, apperr.Forbidden("account_not_active")
	}

	roles, permissions, err := s.store.UserAuthorization(ctx, user.ID)
	if err != nil {
		return session.Tokens{}, identity.User{}, err
	}

	tokens, err := s.sessions.Create(ctx, user.ID, roles, permissions, userAgent, ip)
	if err != nil {
		return session.Tokens{}, identity.User{}, err
	}

	now := time.Now().UTC()
	if err := s.store.UpdateLastLogin(ctx, user.ID, now); err != nil {
		observability.LoggerFor(ctx, s.logger).Warn("failed to update last login", "user_id", user.ID, "error", err)
	}

	s.recordAudit(ctx, &user.ID, "auth.login", ip)
	return tokens, user, nil
}

// recordAudit is a volume path: the login already happened, so a failed audit
// write must not fail the request. It logs at Warn with the request id (I6)
// and counts the failure (I7); it is never silently discarded.
func (s *Service) recordAudit(ctx context.Context, userID *uuid.UUID, action, ip string) {
	if err := s.audit.Record(ctx, audit.Event{SubjectID: userID, Action: action, IP: ip}); err != nil {
		if s.metrics != nil {
			s.metrics.AddAuditWriteFailed()
		}
		observability.LoggerFor(ctx, s.logger).Warn("failed to record audit event", "action", action, "error", err)
	}
}

var dummyHash = sync.OnceValue(func() string {
	hash, err := identity.HashPassword("type-fast-dummy-password-value")
	if err != nil {
		panic(err)
	}
	return hash
})
