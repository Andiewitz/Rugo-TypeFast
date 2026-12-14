package account

import (
	"context"
	"log/slog"

	"github.com/google/uuid"

	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/identity"
	"typefast/services/user/internal/session"
)

type Store interface {
	GetUserByID(ctx context.Context, id uuid.UUID) (identity.User, error)
	// The update and revoke methods write their audit row in the same tx (I1).
	UpdateDisplayName(ctx context.Context, id uuid.UUID, displayName string, event audit.Event) (identity.User, error)
	ListSessions(ctx context.Context, userID uuid.UUID) ([]session.Session, error)
	RevokeUserSession(ctx context.Context, userID, sessionID uuid.UUID, event audit.Event) error
	ListAuditEvents(ctx context.Context, userID uuid.UUID, limit int) ([]audit.Event, error)
}

type Service struct {
	store  Store
	logger *slog.Logger
}

func NewService(store Store, logger *slog.Logger) *Service {
	return &Service{store: store, logger: logger}
}

func (s *Service) Profile(ctx context.Context, userID uuid.UUID) (identity.User, error) {
	return s.store.GetUserByID(ctx, userID)
}

func (s *Service) UpdateProfile(ctx context.Context, userID uuid.UUID, displayName, ip string) (identity.User, error) {
	normalized, err := identity.NormalizeDisplayName(displayName)
	if err != nil {
		return identity.User{}, err
	}
	event := audit.Event{
		ActorID:   &userID,
		SubjectID: &userID,
		Action:    "account.updated",
		IP:        ip,
	}
	return s.store.UpdateDisplayName(ctx, userID, normalized, event)
}

func (s *Service) Sessions(ctx context.Context, userID uuid.UUID) ([]session.Session, error) {
	return s.store.ListSessions(ctx, userID)
}

func (s *Service) RevokeSession(ctx context.Context, userID, sessionID uuid.UUID, ip string) error {
	event := audit.Event{
		ActorID:   &userID,
		SubjectID: &userID,
		Action:    "session.revoked",
		IP:        ip,
		Metadata:  map[string]any{"session_id": sessionID.String()},
	}
	return s.store.RevokeUserSession(ctx, userID, sessionID, event)
}

func (s *Service) Events(ctx context.Context, userID uuid.UUID, limit int) ([]audit.Event, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	return s.store.ListAuditEvents(ctx, userID, limit)
}
