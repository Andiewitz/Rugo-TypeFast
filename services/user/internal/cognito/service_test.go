package cognito_test

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/cognito"
	"typefast/services/user/internal/identity"
	"typefast/services/user/internal/session"
)

type fakeVerifier struct {
	claims cognito.Claims
	err    error
	raw    string
}

func (f *fakeVerifier) Verify(_ context.Context, rawIDToken string) (cognito.Claims, error) {
	f.raw = rawIDToken
	if f.err != nil {
		return cognito.Claims{}, f.err
	}
	return f.claims, nil
}

type fakeStore struct {
	user    identity.User
	lookErr error

	created    *identity.User
	createdSub string
	createErr  error

	linkErr    error
	linkedID   uuid.UUID
	linkedSub  string
	lastLogin  uuid.UUID
	authzCalls int
}

func (f *fakeStore) GetUserByCognitoSub(context.Context, string) (identity.User, error) {
	if f.lookErr != nil {
		return identity.User{}, f.lookErr
	}
	if f.user.ID == uuid.Nil {
		return identity.User{}, apperr.NotFound("cognito_identity_not_found")
	}
	return f.user, nil
}

func (f *fakeStore) GetUserByID(_ context.Context, id uuid.UUID) (identity.User, error) {
	if f.user.ID != id {
		return identity.User{}, apperr.NotFound("user_not_found")
	}
	return f.user, nil
}

func (f *fakeStore) CreateUserFromCognito(_ context.Context, user identity.User, sub string) (identity.User, error) {
	if f.createErr != nil {
		return identity.User{}, f.createErr
	}
	user.ID = uuid.Must(uuid.NewV7())
	user.Status = identity.StatusActive
	f.created = &user
	f.createdSub = sub
	return user, nil
}

func (f *fakeStore) LinkCognitoSub(_ context.Context, userID uuid.UUID, sub string) (identity.User, error) {
	if f.linkErr != nil {
		return identity.User{}, f.linkErr
	}
	f.linkedID = userID
	f.linkedSub = sub
	linked := f.user
	linked.CognitoSub = sub
	return linked, nil
}

func (f *fakeStore) UpdateLastLogin(_ context.Context, userID uuid.UUID, _ time.Time) error {
	f.lastLogin = userID
	return nil
}

func (f *fakeStore) UserAuthorization(context.Context, uuid.UUID) ([]string, []string, error) {
	f.authzCalls++
	return []string{"user"}, []string{"account.read"}, nil
}

type fakeIssuer struct {
	calls int
	user  uuid.UUID
}

func (f *fakeIssuer) Create(_ context.Context, userID uuid.UUID, _, _ []string, _, _ string) (session.Tokens, error) {
	f.calls++
	f.user = userID
	return session.Tokens{
		AccessToken:      "access",
		AccessExpiresAt:  time.Now().Add(15 * time.Minute),
		RefreshToken:     "refresh",
		RefreshExpiresAt: time.Now().Add(24 * time.Hour),
		SessionID:        uuid.Must(uuid.NewV7()),
	}, nil
}

type recorder struct {
	events []audit.Event
}

func (r *recorder) Record(_ context.Context, event audit.Event) error {
	r.events = append(r.events, event)
	return nil
}

func newService(store *fakeStore, verifier *fakeVerifier) (*cognito.Service, *fakeIssuer, *recorder) {
	issuer := &fakeIssuer{}
	events := &recorder{}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return cognito.NewService(store, verifier, issuer, events, logger), issuer, events
}

func verifiedClaims() cognito.Claims {
	return cognito.Claims{
		Subject:       "cognito-subject",
		Email:         "ada@example.com",
		EmailVerified: true,
		Name:          "Ada Lovelace",
	}
}

func TestSessionCreatesAccountOnFirstSignIn(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service, issuer, events := newService(store, &fakeVerifier{claims: verifiedClaims()})

	tokens, user, err := service.Session(context.Background(), "id-token", "agent", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	if tokens.AccessToken == "" || tokens.RefreshToken == "" {
		t.Fatal("tokens are empty")
	}
	if store.created == nil || store.createdSub != "cognito-subject" {
		t.Fatalf("created = %+v sub = %q", store.created, store.createdSub)
	}
	if store.created.Email != "ada@example.com" || store.created.DisplayName != "Ada Lovelace" {
		t.Fatalf("created = %+v", store.created)
	}
	if user.ID == uuid.Nil || issuer.user != user.ID {
		t.Fatalf("user = %s issuer = %s", user.ID, issuer.user)
	}
	if store.lastLogin != user.ID {
		t.Fatal("last login was not updated")
	}
	if len(events.events) != 1 || events.events[0].Action != "auth.login" {
		t.Fatalf("events = %+v", events.events)
	}
	if provider, _ := events.events[0].Metadata["provider"].(string); provider != "cognito" {
		t.Fatalf("metadata = %+v", events.events[0].Metadata)
	}
}

func TestSessionReusesLinkedAccount(t *testing.T) {
	t.Parallel()

	existing := identity.User{ID: uuid.Must(uuid.NewV7()), Email: "ada@example.com", Status: identity.StatusActive, CognitoSub: "cognito-subject"}
	store := &fakeStore{user: existing}
	service, issuer, _ := newService(store, &fakeVerifier{claims: verifiedClaims()})

	_, user, err := service.Session(context.Background(), "id-token", "agent", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	if store.created != nil {
		t.Fatal("an existing account must not be recreated")
	}
	if user.ID != existing.ID || issuer.user != existing.ID {
		t.Fatalf("user = %s issuer = %s", user.ID, issuer.user)
	}
}

func TestSessionRefusesInactiveAccounts(t *testing.T) {
	t.Parallel()

	for _, status := range []identity.Status{identity.StatusSuspended, identity.StatusPending, identity.StatusDeleted} {
		t.Run(string(status), func(t *testing.T) {
			t.Parallel()

			existing := identity.User{ID: uuid.Must(uuid.NewV7()), Email: "ada@example.com", Status: status, CognitoSub: "cognito-subject"}
			store := &fakeStore{user: existing}
			service, issuer, _ := newService(store, &fakeVerifier{claims: verifiedClaims()})

			_, _, err := service.Session(context.Background(), "id-token", "agent", "127.0.0.1")
			if !apperr.IsKind(err, apperr.KindForbidden) || apperr.Code(err) != "account_not_active" {
				t.Fatalf("expected account_not_active, got %v", err)
			}
			if issuer.calls != 0 {
				t.Fatal("a session must not be issued")
			}
		})
	}
}

func TestSessionDoesNotTakeOverALocalAccount(t *testing.T) {
	t.Parallel()

	store := &fakeStore{createErr: apperr.Conflict("email_exists")}
	service, issuer, _ := newService(store, &fakeVerifier{claims: verifiedClaims()})

	_, _, err := service.Session(context.Background(), "id-token", "agent", "127.0.0.1")
	if !apperr.IsKind(err, apperr.KindConflict) || apperr.Code(err) != "email_exists" {
		t.Fatalf("expected email_exists conflict, got %v", err)
	}
	if issuer.calls != 0 {
		t.Fatal("a session must not be issued")
	}
}

func TestSessionPropagatesVerificationFailure(t *testing.T) {
	t.Parallel()

	store := &fakeStore{}
	service, issuer, _ := newService(store, &fakeVerifier{err: apperr.Unauthorized("invalid_identity_token")})

	_, _, err := service.Session(context.Background(), "bad-token", "agent", "127.0.0.1")
	if !apperr.IsKind(err, apperr.KindUnauthorized) {
		t.Fatalf("expected unauthorized, got %v", err)
	}
	if issuer.calls != 0 || store.authzCalls != 0 {
		t.Fatal("nothing should run after a failed verification")
	}
}

func TestLinkAttachesSubjectToOwnAccount(t *testing.T) {
	t.Parallel()

	existing := identity.User{ID: uuid.Must(uuid.NewV7()), Email: "ada@example.com", Status: identity.StatusActive}
	store := &fakeStore{user: existing}
	service, _, events := newService(store, &fakeVerifier{claims: verifiedClaims()})

	linked, err := service.Link(context.Background(), existing.ID, "id-token")
	if err != nil {
		t.Fatal(err)
	}
	if store.linkedID != existing.ID || store.linkedSub != "cognito-subject" {
		t.Fatalf("linked id=%s sub=%q", store.linkedID, store.linkedSub)
	}
	if linked.CognitoSub != "cognito-subject" {
		t.Fatalf("linked user = %+v", linked)
	}
	if len(events.events) != 1 || events.events[0].Action != "auth.cognito_linked" {
		t.Fatalf("events = %+v", events.events)
	}
}

func TestLinkRefusesAnotherPersonsIdentity(t *testing.T) {
	t.Parallel()

	existing := identity.User{ID: uuid.Must(uuid.NewV7()), Email: "grace@example.com", Status: identity.StatusActive}
	store := &fakeStore{user: existing}
	service, _, _ := newService(store, &fakeVerifier{claims: verifiedClaims()})

	_, err := service.Link(context.Background(), existing.ID, "id-token")
	if !apperr.IsKind(err, apperr.KindForbidden) || apperr.Code(err) != "email_mismatch" {
		t.Fatalf("expected email_mismatch, got %v", err)
	}
	if store.linkedID != uuid.Nil {
		t.Fatal("the identity must not be linked")
	}
}
