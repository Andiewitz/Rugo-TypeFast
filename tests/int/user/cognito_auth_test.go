package userint

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/cognito"
)

// stubVerifier stands in for the user pool. Verification itself is covered by
// the unit tests; here the question is what the API does with the claims.
type stubVerifier struct {
	claims cognito.Claims
	err    error
	calls  int
}

func (s *stubVerifier) Verify(context.Context, string) (cognito.Claims, error) {
	s.calls++
	if s.err != nil {
		return cognito.Claims{}, s.err
	}
	return s.claims, nil
}

func cognitoClaims() cognito.Claims {
	return cognito.Claims{
		Subject:       "cognito-subject-1",
		Email:         "ada@example.com",
		EmailVerified: true,
		Name:          "Ada Lovelace",
	}
}

func (h *harness) cognitoSignIn(t *testing.T, verifier *stubVerifier) response {
	t.Helper()
	return h.request(t, http.MethodPost, "/v1/auth/cognito/session", map[string]string{
		"id_token": "signed-by-the-pool",
	}, "")
}

func (h *harness) countUsers(t *testing.T) int {
	t.Helper()
	var count int
	if err := h.pool.QueryRow(context.Background(), `SELECT count(*) FROM users`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

func TestCognitoSignInCreatesAnAccountAndSession(t *testing.T) {
	verifier := &stubVerifier{claims: cognitoClaims()}
	h := newHarness(t, withCognito(verifier))

	result := h.cognitoSignIn(t, verifier)
	if result.status != http.StatusOK {
		t.Fatalf("status = %d: %s", result.status, result.body)
	}

	var tokens tokenPayload
	decode(t, result.body, &tokens)
	if tokens.AccessToken == "" || tokens.TokenType != "Bearer" {
		t.Fatalf("tokens = %+v", tokens)
	}
	if tokens.User == nil || tokens.User.Email != "ada@example.com" || tokens.User.DisplayName != "Ada Lovelace" {
		t.Fatalf("user = %+v", tokens.User)
	}

	// The token has to work against an ordinary authenticated route.
	account := h.request(t, http.MethodGet, "/v1/account", nil, tokens.AccessToken)
	if account.status != http.StatusOK {
		t.Fatalf("account status = %d: %s", account.status, account.body)
	}

	// And the refresh cookie has to work, so the session behaves like any other.
	refreshed := h.refresh(t, h.refreshCookie(t))
	if refreshed.status != http.StatusOK {
		t.Fatalf("refresh status = %d: %s", refreshed.status, refreshed.body)
	}

	if users := h.countUsers(t); users != 1 {
		t.Fatalf("users = %d, want 1", users)
	}

	var action string
	var metadata []byte
	if err := h.pool.QueryRow(context.Background(), `
		SELECT action, metadata FROM audit_events ORDER BY created_at DESC LIMIT 1
	`).Scan(&action, &metadata); err != nil {
		t.Fatal(err)
	}
	if action != "auth.login" {
		t.Fatalf("audit action = %q", action)
	}
	if !strings.Contains(string(metadata), "cognito") {
		t.Fatalf("audit metadata = %s", metadata)
	}
}

func TestCognitoSignInReusesTheLinkedAccount(t *testing.T) {
	verifier := &stubVerifier{claims: cognitoClaims()}
	h := newHarness(t, withCognito(verifier))

	first := h.cognitoSignIn(t, verifier)
	if first.status != http.StatusOK {
		t.Fatalf("first status = %d: %s", first.status, first.body)
	}
	var firstTokens tokenPayload
	decode(t, first.body, &firstTokens)

	second := h.cognitoSignIn(t, verifier)
	if second.status != http.StatusOK {
		t.Fatalf("second status = %d: %s", second.status, second.body)
	}
	var secondTokens tokenPayload
	decode(t, second.body, &secondTokens)

	if firstTokens.User == nil || secondTokens.User == nil || firstTokens.User.ID != secondTokens.User.ID {
		t.Fatalf("different accounts: %+v then %+v", firstTokens.User, secondTokens.User)
	}
	if users := h.countUsers(t); users != 1 {
		t.Fatalf("users = %d, want 1", users)
	}
}

func TestCognitoSignInRefusesSuspendedAccounts(t *testing.T) {
	verifier := &stubVerifier{claims: cognitoClaims()}
	h := newHarness(t, withCognito(verifier))

	result := h.cognitoSignIn(t, verifier)
	if result.status != http.StatusOK {
		t.Fatalf("status = %d: %s", result.status, result.body)
	}
	var tokens tokenPayload
	decode(t, result.body, &tokens)

	userID, err := uuid.Parse(tokens.User.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.store.SetUserStatus(context.Background(), userID, "suspended", audit.Event{SubjectID: &userID, Action: "admin.user_status_changed", Metadata: map[string]any{"status": "suspended"}}); err != nil {
		t.Fatal(err)
	}

	again := h.cognitoSignIn(t, verifier)
	if again.status != http.StatusForbidden {
		t.Fatalf("status = %d: %s", again.status, again.body)
	}
	var problem problemPayload
	decode(t, again.body, &problem)
	if problem.Code != "account_not_active" {
		t.Fatalf("code = %q", problem.Code)
	}
}

// A local password account must not be reachable just because the identity
// provider hands over the same email address.
func TestCognitoSignInDoesNotTakeOverALocalAccount(t *testing.T) {
	verifier := &stubVerifier{claims: cognitoClaims()}
	h := newHarness(t, withCognito(verifier))

	h.registerAndVerify(t, "ada@example.com", "a-long-enough-password")

	result := h.cognitoSignIn(t, verifier)
	if result.status != http.StatusConflict {
		t.Fatalf("status = %d: %s", result.status, result.body)
	}
	var problem problemPayload
	decode(t, result.body, &problem)
	if problem.Code != "email_exists" {
		t.Fatalf("code = %q", problem.Code)
	}
	if users := h.countUsers(t); users != 1 {
		t.Fatalf("users = %d, want 1", users)
	}
}

func TestCognitoLinkAttachesTheIdentityToTheSignedInAccount(t *testing.T) {
	verifier := &stubVerifier{claims: cognitoClaims()}
	h := newHarness(t, withCognito(verifier))

	user := h.registerAndVerify(t, "ada@example.com", "a-long-enough-password")
	login := h.login(t, "ada@example.com", "a-long-enough-password")

	linked := h.request(t, http.MethodPost, "/v1/auth/cognito/link", map[string]string{
		"id_token": "signed-by-the-pool",
	}, login.AccessToken)
	if linked.status != http.StatusOK {
		t.Fatalf("link status = %d: %s", linked.status, linked.body)
	}

	// After linking, the provider reaches the existing account instead of
	// colliding on the email address.
	result := h.cognitoSignIn(t, verifier)
	if result.status != http.StatusOK {
		t.Fatalf("sign-in status = %d: %s", result.status, result.body)
	}
	var tokens tokenPayload
	decode(t, result.body, &tokens)
	if tokens.User == nil || tokens.User.ID != user.ID {
		t.Fatalf("user = %+v, want %s", tokens.User, user.ID)
	}
	if users := h.countUsers(t); users != 1 {
		t.Fatalf("users = %d, want 1", users)
	}
}

func TestCognitoLinkRejectsAnUnverifiedToken(t *testing.T) {
	verifier := &stubVerifier{claims: cognitoClaims()}
	h := newHarness(t, withCognito(verifier))

	h.registerAndVerify(t, "ada@example.com", "a-long-enough-password")
	login := h.login(t, "ada@example.com", "a-long-enough-password")

	// The same verifier starts refusing, which is what a forged or expired id
	// token looks like from the handler's point of view.
	verifier.err = apperr.Unauthorized("invalid_identity_token")

	result := h.request(t, http.MethodPost, "/v1/auth/cognito/link", map[string]string{
		"id_token": "forged",
	}, login.AccessToken)
	if result.status != http.StatusUnauthorized {
		t.Fatalf("status = %d: %s", result.status, result.body)
	}

	var linked *string
	if err := h.pool.QueryRow(context.Background(), `SELECT cognito_sub FROM users`).Scan(&linked); err != nil {
		t.Fatal(err)
	}
	if linked != nil {
		t.Fatalf("cognito_sub = %q, want NULL", *linked)
	}
}

func TestCognitoSignInRejectsAnInvalidToken(t *testing.T) {
	verifier := &stubVerifier{err: apperr.Unauthorized("invalid_identity_token")}
	h := newHarness(t, withCognito(verifier))

	result := h.cognitoSignIn(t, verifier)
	if result.status != http.StatusUnauthorized {
		t.Fatalf("status = %d: %s", result.status, result.body)
	}
	if users := h.countUsers(t); users != 0 {
		t.Fatalf("users = %d, want 0", users)
	}
}

func TestCognitoSignInIsDisabledWithoutAUserPool(t *testing.T) {
	h := newHarness(t)

	result := h.request(t, http.MethodPost, "/v1/auth/cognito/session", map[string]string{
		"id_token": "anything",
	}, "")
	if result.status != http.StatusNotFound {
		t.Fatalf("status = %d: %s", result.status, result.body)
	}
	var problem problemPayload
	decode(t, result.body, &problem)
	if problem.Code != "cognito_disabled" {
		t.Fatalf("code = %q", problem.Code)
	}
}
