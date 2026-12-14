package register_test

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
	"typefast/services/user/internal/register"
	tokenpkg "typefast/services/user/internal/token"
)

type fakeStore struct {
	createdUser    identity.User
	createdToken   register.Token
	createdMessage mailer.Message
	createCalls    int

	resentToken   register.Token
	resentMessage mailer.Message

	verifiedUser identity.User
	consumedHash []byte

	// events captures audit events passed to the store (written in tx, I1).
	events []audit.Event
}

func (f *fakeStore) CreateRegistration(_ context.Context, user identity.User, token register.Token, message mailer.Message, event audit.Event) error {
	f.createCalls++
	f.createdUser = user
	f.createdToken = token
	f.createdMessage = message
	f.events = append(f.events, event)
	return nil
}

func (f *fakeStore) ResendVerification(_ context.Context, _ string, token register.Token, message mailer.Message, event audit.Event) (bool, error) {
	f.resentToken = token
	f.resentMessage = message
	f.events = append(f.events, event)
	return true, nil
}

func (f *fakeStore) ConsumeVerification(_ context.Context, hash []byte, event audit.Event) (identity.User, error) {
	f.consumedHash = hash
	f.events = append(f.events, event)
	return f.verifiedUser, nil
}

func newService(store *fakeStore) *register.Service {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return register.NewService(store, "http://app.local", logger)
}

func TestRegisterValidation(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := newService(store)

	if _, err := service.Register(context.Background(), "not-an-email", "a-long-enough-password", ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected email validation error, got %v", err)
	}
	if _, err := service.Register(context.Background(), "user@example.com", "short", ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected password validation error, got %v", err)
	}
	if store.createCalls != 0 {
		t.Fatal("store should not be called for invalid input")
	}
}

func TestRegisterCreatesPendingUserAndHashedToken(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := newService(store)

	user, err := service.Register(context.Background(), "  User@Example.COM ", "a-long-enough-password", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}

	if user.Email != "user@example.com" {
		t.Fatalf("email = %q", user.Email)
	}
	if user.Status != identity.StatusPending {
		t.Fatalf("status = %q", user.Status)
	}
	if user.PasswordHash == "" || strings.Contains(user.PasswordHash, "a-long-enough-password") {
		t.Fatal("password was not hashed")
	}
	if !strings.Contains(store.createdMessage.Text, "/verify-email") {
		t.Fatal("verification message context missing from stored body")
	}
	if strings.Contains(store.createdMessage.Text, "token=") {
		t.Fatal("stored retry body must not contain the raw token link")
	}
	if store.createdMessage.Link != "" {
		t.Fatal("stored message must not contain the Link field")
	}
	if store.createdMessage.Token == "" {
		t.Fatal("stored message must carry the raw token")
	}
	if store.createdMessage.LinkPath != "/verify-email" {
		t.Fatalf("stored link_path = %q, want /verify-email", store.createdMessage.LinkPath)
	}

	rawToken := store.createdMessage.Token
	if !bytes.Equal(store.createdToken.Hash, tokenpkg.Hash(rawToken)) {
		t.Fatal("stored token hash does not match token in the email link")
	}
	if time.Until(store.createdToken.ExpiresAt) <= 0 {
		t.Fatal("verification token is already expired")
	}
	if len(store.events) != 1 || store.events[0].Action != "auth.register" {
		t.Fatalf("events = %+v", store.events)
	}
}

func TestVerifyEmail(t *testing.T) {
	t.Parallel()

	userID := uuid.Must(uuid.NewV7())
	store := &fakeStore{verifiedUser: identity.User{ID: userID, Status: identity.StatusActive}}
	service := newService(store)

	if _, err := service.VerifyEmail(context.Background(), "", ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected validation error, got %v", err)
	}

	user, err := service.VerifyEmail(context.Background(), "raw-token", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	if user.ID != userID {
		t.Fatalf("user id = %s", user.ID)
	}
	if !bytes.Equal(store.consumedHash, tokenpkg.Hash("raw-token")) {
		t.Fatal("verification hash does not match the provided token")
	}
	if len(store.events) != 1 || store.events[0].Action != "auth.email_verified" {
		t.Fatalf("events = %+v", store.events)
	}
}

func TestResendVerification(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service := newService(store)

	if err := service.ResendVerification(context.Background(), "bad", ""); !apperr.IsKind(err, apperr.KindValidation) {
		t.Fatalf("expected validation error, got %v", err)
	}
	if err := service.ResendVerification(context.Background(), "User@Example.com", "127.0.0.1"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(store.resentMessage.Text, "/verify-email") {
		t.Fatal("verification message context missing from stored body")
	}
	if strings.Contains(store.resentMessage.Text, "token=") {
		t.Fatal("stored retry body must not contain the raw token link")
	}
	if store.resentMessage.Link != "" {
		t.Fatal("stored message must not contain the Link field")
	}
	if store.resentMessage.Token == "" {
		t.Fatal("stored message must carry the raw token")
	}
	if store.resentMessage.LinkPath != "/verify-email" {
		t.Fatalf("stored link_path = %q, want /verify-email", store.resentMessage.LinkPath)
	}
	rawToken := store.resentMessage.Token
	if !bytes.Equal(store.resentToken.Hash, tokenpkg.Hash(rawToken)) {
		t.Fatal("resent token hash does not match the email link")
	}
	if len(store.events) != 1 || store.events[0].Action != "auth.verification_resent" {
		t.Fatalf("events = %+v", store.events)
	}
}
