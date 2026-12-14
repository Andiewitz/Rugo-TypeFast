package recovery_test

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/identity"
	"typefast/services/user/internal/mailer"
	"typefast/services/user/internal/recovery"
	tokenpkg "typefast/services/user/internal/token"
)

type fakeStore struct {
	email   string
	token   recovery.Token
	message mailer.Message
	sent    bool

	resetHash     []byte
	passwordHash  string
	resetUser     identity.User
	resetPassword int

	// events captures audit events the service passes to the store (written in tx, I1).
	events []audit.Event
}

func (f *fakeStore) CreatePasswordReset(_ context.Context, email string, token recovery.Token, message mailer.Message, event audit.Event) (bool, error) {
	f.email = email
	f.token = token
	f.message = message
	if f.sent {
		f.events = append(f.events, event)
	}
	return f.sent, nil
}

func (f *fakeStore) ResetPassword(_ context.Context, hash []byte, passwordHash string, event audit.Event) (identity.User, error) {
	f.resetPassword++
	f.resetHash = hash
	f.passwordHash = passwordHash
	f.events = append(f.events, event)
	return f.resetUser, nil
}

type fakeRevoker struct {
	users  []uuid.UUID
	before []time.Time
}

func (r *fakeRevoker) MarkIssuedBefore(userID uuid.UUID, before time.Time) {
	r.users = append(r.users, userID)
	r.before = append(r.before, before)
}

func newService(store *fakeStore) *recovery.Service {
	service, _ := newServiceWithRevoker(store)
	return service
}

func newServiceWithRevoker(store *fakeStore) (*recovery.Service, *fakeRevoker) {
	revoker := &fakeRevoker{}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return recovery.NewService(store, "http://app.local", revoker, logger), revoker
}

func TestForgotPasswordValidation(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := newService(store)

	if err := service.ForgotPassword(context.Background(), "not-an-email", ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected validation error, got %v", err)
	}
	if store.email != "" {
		t.Fatal("store should not be called")
	}
}

func TestForgotPasswordQueuesHashedToken(t *testing.T) {
	t.Parallel()

	store := &fakeStore{sent: true}
	service := newService(store)

	if err := service.ForgotPassword(context.Background(), " User@Example.com ", "127.0.0.1"); err != nil {
		t.Fatal(err)
	}
	if store.email != "user@example.com" {
		t.Fatalf("email = %q", store.email)
	}
	if !strings.Contains(store.message.Text, "/reset-password") {
		t.Fatal("reset message context missing from stored body")
	}
	if strings.Contains(store.message.Text, "token=") {
		t.Fatal("stored retry body must not contain the raw reset link")
	}
	if store.message.Link != "" {
		t.Fatal("stored message must not contain the Link field")
	}
	if store.message.Token == "" {
		t.Fatal("stored message must carry the raw token")
	}
	if store.message.LinkPath != "/reset-password" {
		t.Fatalf("stored link_path = %q, want /reset-password", store.message.LinkPath)
	}
	rawToken := store.message.Token
	if !bytes.Equal(store.token.Hash, tokenpkg.Hash(rawToken)) {
		t.Fatal("stored hash does not match token link")
	}
	if len(store.events) != 1 || store.events[0].Action != "auth.password_reset_requested" {
		t.Fatalf("events = %+v", store.events)
	}
}

func TestForgotPasswordIgnoresUnknownAccounts(t *testing.T) {
	t.Parallel()

	store := &fakeStore{sent: false}
	service := newService(store)

	if err := service.ForgotPassword(context.Background(), "nobody@example.com", ""); err != nil {
		t.Fatal(err)
	}
	if len(store.events) != 0 {
		t.Fatal("unknown account should not be audited")
	}
}

func TestResetPasswordValidation(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := newService(store)

	if err := service.ResetPassword(context.Background(), "", "a-long-enough-password", ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected token validation error, got %v", err)
	}
	if err := service.ResetPassword(context.Background(), "token", "short", ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected password validation error, got %v", err)
	}
	if store.resetPassword != 0 {
		t.Fatal("store should not be called")
	}
}

func TestResetPasswordHashesNewPassword(t *testing.T) {
	t.Parallel()

	userID := uuid.Must(uuid.NewV7())
	resetAt := time.Now().UTC()
	store := &fakeStore{resetUser: identity.User{ID: userID, UpdatedAt: resetAt}}
	service, revoker := newServiceWithRevoker(store)

	if err := service.ResetPassword(context.Background(), "raw-token", "a-new-long-password", "127.0.0.1"); err != nil {
		t.Fatal(err)
	}

	if len(revoker.users) != 1 || revoker.users[0] != userID {
		t.Fatalf("revoked users = %v, want [%s]", revoker.users, userID)
	}
	if !revoker.before[0].Equal(resetAt) {
		t.Fatalf("marker = %v, want %v", revoker.before[0], resetAt)
	}
	if !bytes.Equal(store.resetHash, tokenpkg.Hash("raw-token")) {
		t.Fatal("reset token hash mismatch")
	}
	valid, err := identity.VerifyPassword(store.passwordHash, "a-new-long-password")
	if err != nil || !valid {
		t.Fatalf("new password was not hashed: %v", err)
	}
	if len(store.events) != 1 || store.events[0].Action != "auth.password_reset" {
		t.Fatalf("events = %+v", store.events)
	}
	// Actor/subject are filled by the store from the token owner (I1).
}
