package authorization

import (
	"context"
	"log/slog"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/identity"
	"typefast/services/user/internal/observability"
)

type Store interface {
	ListUsers(ctx context.Context, query string, limit, offset int) ([]identity.User, int, error)
	GetUserByID(ctx context.Context, id uuid.UUID) (identity.User, error)
	// Privileged store methods take the audit event and write it in the same
	// transaction as the change (I1), so no separate recorder is needed here.
	SetUserStatus(ctx context.Context, id uuid.UUID, status identity.Status, event audit.Event) (identity.User, error)
	GrantRole(ctx context.Context, userID uuid.UUID, role string, event audit.Event) error
	RevokeRole(ctx context.Context, userID uuid.UUID, role string, event audit.Event) error
	ListRoles(ctx context.Context) ([]identity.Role, error)
	CheckPermission(ctx context.Context, userID uuid.UUID, permission string) (bool, error)
}

// TokenRevoker keeps the local enforcement snapshot in step with a status
// change, so the replica that handled it does not wait for the next reload.
type TokenRevoker interface {
	Revoke(userID uuid.UUID, before time.Time)
	Restore(userID uuid.UUID, before time.Time)
}

type Service struct {
	store   Store
	revoker TokenRevoker
	logger  *slog.Logger
}

func NewService(store Store, revoker TokenRevoker, logger *slog.Logger) *Service {
	return &Service{store: store, revoker: revoker, logger: logger}
}

func (s *Service) ListUsers(ctx context.Context, query string, limit, offset int) ([]identity.User, int, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	return s.store.ListUsers(ctx, query, limit, offset)
}

func (s *Service) SetStatus(ctx context.Context, actorID, targetID uuid.UUID, status identity.Status, ip string) (identity.User, error) {
	if !status.Valid() || status == identity.StatusPending || status == identity.StatusDeleted {
		return identity.User{}, apperr.Invalid("Status must be active or suspended.")
	}
	if actorID == targetID && status == identity.StatusSuspended {
		return identity.User{}, apperr.Invalid("You cannot suspend your own account.")
	}
	event := audit.Event{
		ActorID:   &actorID,
		SubjectID: &targetID,
		Action:    "admin.user_status_changed",
		IP:        ip,
		Metadata:  map[string]any{"status": string(status)},
	}
	user, err := s.store.SetUserStatus(ctx, targetID, status, event)
	if err != nil {
		return identity.User{}, err
	}

	if s.revoker != nil {
		var before time.Time
		if user.RevokedBefore != nil {
			before = *user.RevokedBefore
		}
		switch status {
		case identity.StatusSuspended:
			if before.IsZero() {
				before = time.Now().UTC()
			}
			s.revoker.Revoke(targetID, before)
			observability.LoggerFor(ctx, s.logger).Info("tokens revoked for suspended account", "user_id", targetID, "revoked_before", before)
		case identity.StatusActive:
			s.revoker.Restore(targetID, before)
			observability.LoggerFor(ctx, s.logger).Info("account reactivated", "user_id", targetID, "revoked_before", before)
		}
	}

	return user, nil
}

func (s *Service) GrantRole(ctx context.Context, actorID, targetID uuid.UUID, role, ip string) error {
	if role != "user" && role != "admin" {
		return apperr.Invalid("Unknown role.")
	}
	event := audit.Event{
		ActorID:   &actorID,
		SubjectID: &targetID,
		Action:    "admin.role_granted",
		IP:        ip,
		Metadata:  map[string]any{"role": role},
	}
	return s.store.GrantRole(ctx, targetID, role, event)
}

func (s *Service) RevokeRole(ctx context.Context, actorID, targetID uuid.UUID, role, ip string) error {
	if role != "user" && role != "admin" {
		return apperr.Invalid("Unknown role.")
	}
	if actorID == targetID && role == "admin" {
		return apperr.Invalid("You cannot remove your own admin role.")
	}
	event := audit.Event{
		ActorID:   &actorID,
		SubjectID: &targetID,
		Action:    "admin.role_revoked",
		IP:        ip,
		Metadata:  map[string]any{"role": role},
	}
	return s.store.RevokeRole(ctx, targetID, role, event)
}

func (s *Service) ListRoles(ctx context.Context) ([]identity.Role, error) {
	return s.store.ListRoles(ctx)
}

func (s *Service) CheckPermission(ctx context.Context, userID uuid.UUID, permission string) (bool, error) {
	if permission == "" {
		return false, apperr.Invalid("Permission is required.")
	}
	return s.store.CheckPermission(ctx, userID, permission)
}
