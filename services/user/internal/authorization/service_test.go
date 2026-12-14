package authorization_test

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/authorization"
	"typefast/services/user/internal/identity"
)

type fakeStore struct {
	listQuery  string
	listLimit  int
	listOffset int

	statusUser identity.User
	grantRole  string
	revokeRole string
	permission bool

	// events captures the audit events the service passes to the store. In
	// production the store writes them in the same transaction (I1); here the
	// fake just records them so tests can assert the event shape.
	events []audit.Event
	// statusErr, when set, makes SetUserStatus fail as a failed audit insert
	// would, so tests can assert no revocation happens on failure (I1).
	statusErr error
}

func (f *fakeStore) ListUsers(context.Context, string, int, int) ([]identity.User, int, error) {
	return nil, 0, nil
}

func (f *fakeStore) GetUserByID(context.Context, uuid.UUID) (identity.User, error) {
	return identity.User{}, apperr.NotFound("user_not_found")
}

func (f *fakeStore) SetUserStatus(_ context.Context, id uuid.UUID, status identity.Status, event audit.Event) (identity.User, error) {
	f.events = append(f.events, event)
	if f.statusErr != nil {
		return identity.User{}, f.statusErr
	}
	f.statusUser = identity.User{ID: id, Status: status}
	return f.statusUser, nil
}

func (f *fakeStore) GrantRole(_ context.Context, _ uuid.UUID, role string, event audit.Event) error {
	f.events = append(f.events, event)
	f.grantRole = role
	return nil
}

func (f *fakeStore) RevokeRole(_ context.Context, _ uuid.UUID, role string, event audit.Event) error {
	f.events = append(f.events, event)
	f.revokeRole = role
	return nil
}

func (f *fakeStore) ListRoles(context.Context) ([]identity.Role, error) {
	return []identity.Role{{Name: "user"}}, nil
}

func (f *fakeStore) CheckPermission(context.Context, uuid.UUID, string) (bool, error) {
	return f.permission, nil
}

func newService(store *fakeStore) *authorization.Service {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return authorization.NewService(store, nil, logger)
}

func TestSetStatusValidation(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := newService(store)
	actor := uuid.Must(uuid.NewV7())

	for _, status := range []identity.Status{identity.StatusPending, identity.StatusDeleted, "unknown"} {
		if _, err := service.SetStatus(context.Background(), actor, actor, status, ""); !apperr.IsKind(err, apperr.KindValidation) {
			t.Fatalf("status %q: expected validation error, got %v", status, err)
		}
	}

	if _, err := service.SetStatus(context.Background(), actor, actor, identity.StatusSuspended, ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected self-suspend to fail, got %v", err)
	}
}

func TestSetStatusRecordsAudit(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := newService(store)
	actor := uuid.Must(uuid.NewV7())
	target := uuid.Must(uuid.NewV7())

	user, err := service.SetStatus(context.Background(), actor, target, identity.StatusSuspended, "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	if user.Status != identity.StatusSuspended {
		t.Fatalf("status = %q", user.Status)
	}
	if len(store.events) != 1 || store.events[0].Action != "admin.user_status_changed" {
		t.Fatalf("events = %+v", store.events)
	}
	if store.events[0].SubjectID == nil || *store.events[0].SubjectID != target {
		t.Fatal("audit subject does not match target")
	}
}

type fakeRevoker struct {
	calls      int
	restores   int
	userID     uuid.UUID
	before     time.Time
	restoredAt time.Time
}

func (r *fakeRevoker) Revoke(userID uuid.UUID, before time.Time) {
	r.calls++
	r.userID = userID
	r.before = before
}

func (r *fakeRevoker) Restore(userID uuid.UUID, before time.Time) {
	r.restores++
	r.userID = userID
	r.restoredAt = before
}

func TestSetStatusSuspensionRevokesTokens(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	revoker := &fakeRevoker{}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	service := authorization.NewService(store, revoker, logger)
	actor := uuid.Must(uuid.NewV7())
	target := uuid.Must(uuid.NewV7())

	if _, err := service.SetStatus(context.Background(), actor, target, identity.StatusSuspended, ""); err != nil {
		t.Fatal(err)
	}
	if revoker.calls != 1 {
		t.Fatalf("revoker calls = %d, want 1", revoker.calls)
	}
	if revoker.userID != target {
		t.Fatalf("revoked user = %s, want %s", revoker.userID, target)
	}
	if revoker.before.IsZero() {
		t.Fatal("expected a revocation timestamp")
	}

	// Reactivation lifts the suspension locally without adding a marker, so
	// pre-ban tokens stay dead.
	if _, err := service.SetStatus(context.Background(), actor, target, identity.StatusActive, ""); err != nil {
		t.Fatal(err)
	}
	if revoker.calls != 1 {
		t.Fatalf("revoker calls after activation = %d, want 1", revoker.calls)
	}
	if revoker.restores != 1 {
		t.Fatalf("restore calls after activation = %d, want 1", revoker.restores)
	}
}

func TestRoleValidation(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := newService(store)
	actor := uuid.Must(uuid.NewV7())
	target := uuid.Must(uuid.NewV7())

	if err := service.GrantRole(context.Background(), actor, target, "owner", ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected invalid role error, got %v", err)
	}
	if err := service.RevokeRole(context.Background(), actor, target, "owner", ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected invalid role error, got %v", err)
	}
	if err := service.RevokeRole(context.Background(), actor, actor, "admin", ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected self-revoke to fail, got %v", err)
	}
}

func TestGrantAndRevokeRole(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := newService(store)
	actor := uuid.Must(uuid.NewV7())
	target := uuid.Must(uuid.NewV7())

	if err := service.GrantRole(context.Background(), actor, target, "admin", "10.0.0.1"); err != nil {
		t.Fatal(err)
	}
	if store.grantRole != "admin" {
		t.Fatalf("granted role = %q", store.grantRole)
	}
	if err := service.RevokeRole(context.Background(), actor, target, "admin", "10.0.0.1"); err != nil {
		t.Fatal(err)
	}
	if store.revokeRole != "admin" {
		t.Fatalf("revoked role = %q", store.revokeRole)
	}
	if len(store.events) != 2 {
		t.Fatalf("audit events = %d, want 2", len(store.events))
	}
}

func TestCheckPermission(t *testing.T) {
	t.Parallel()

	store := &fakeStore{permission: true}
	service := newService(store)

	allowed, err := service.CheckPermission(context.Background(), uuid.Must(uuid.NewV7()), "account.read")
	if err != nil || !allowed {
		t.Fatalf("allowed=%v err=%v", allowed, err)
	}
	if _, err := service.CheckPermission(context.Background(), uuid.Must(uuid.NewV7()), ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected validation error, got %v", err)
	}
}

// TestSetStatusFailureDoesNotRevokeTokens: when the store fails (as it does
// when the audit insert inside the transaction fails, I1), the service must
// not revoke tokens, because nothing was committed.
func TestSetStatusFailureDoesNotRevokeTokens(t *testing.T) {
	t.Parallel()

	store := &fakeStore{statusErr: errAuditInsertFailed}
	revoker := &fakeRevoker{}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	service := authorization.NewService(store, revoker, logger)
	actor := uuid.Must(uuid.NewV7())
	target := uuid.Must(uuid.NewV7())

	if _, err := service.SetStatus(context.Background(), actor, target, identity.StatusSuspended, ""); err == nil {
		t.Fatal("expected the store failure to surface")
	}
	if revoker.calls != 0 || revoker.restores != 0 {
		t.Fatalf("revoker must not run when the store fails: calls=%d restores=%d", revoker.calls, revoker.restores)
	}
}

type auditInsertError struct{}

func (auditInsertError) Error() string { return "forced audit insert failure" }

var errAuditInsertFailed = auditInsertError{}
