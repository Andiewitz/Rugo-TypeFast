package cognito_test

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/cognito"
)

const (
	testRegion   = "eu-west-2"
	testPoolID   = "eu-west-2_example"
	testClientID = "exampleclientid"
)

func testIssuer() string {
	return "https://cognito-idp." + testRegion + ".amazonaws.com/" + testPoolID
}

type signer struct {
	key *rsa.PrivateKey
	kid string
}

func newSigner(t *testing.T, kid string) signer {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	return signer{key: key, kid: kid}
}

func (s signer) token(t *testing.T, claims jwt.MapClaims) string {
	t.Helper()
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	token.Header["kid"] = s.kid
	signed, err := token.SignedString(s.key)
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

func (s signer) jwks() map[string]any {
	return map[string]any{
		"keys": []map[string]any{{
			"kid": s.kid,
			"kty": "RSA",
			"alg": "RS256",
			"use": "sig",
			"n":   base64.RawURLEncoding.EncodeToString(s.key.PublicKey.N.Bytes()),
			"e":   base64.RawURLEncoding.EncodeToString(big.NewInt(int64(s.key.PublicKey.E)).Bytes()),
		}},
	}
}

// serveJWKS answers with each set in turn and then repeats the last one. The
// request count is atomic because the handler runs on the server's goroutines
// while parallel tests read it.
func serveJWKS(t *testing.T, sets ...map[string]any) (*httptest.Server, *atomic.Int64) {
	t.Helper()
	var calls atomic.Int64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		index := int(calls.Load())
		if index >= len(sets) {
			index = len(sets) - 1
		}
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		if err := json.NewEncoder(w).Encode(sets[index]); err != nil {
			t.Error(err)
		}
	}))
	t.Cleanup(server.Close)
	return server, &calls
}

func newVerifier(t *testing.T, jwksURL string, options ...cognito.Option) *cognito.Verifier {
	t.Helper()
	verifier, err := cognito.NewVerifier(cognito.Config{
		Region:     testRegion,
		UserPoolID: testPoolID,
		ClientID:   testClientID,
	}, append([]cognito.Option{cognito.WithJWKSURL(jwksURL)}, options...)...)
	if err != nil {
		t.Fatal(err)
	}
	return verifier
}

func idClaims(overrides map[string]any) jwt.MapClaims {
	now := time.Now()
	claims := jwt.MapClaims{
		"iss":            testIssuer(),
		"aud":            testClientID,
		"sub":            "subject-1",
		"token_use":      "id",
		"email":          "ada@example.com",
		"email_verified": true,
		"name":           "Ada Lovelace",
		"iat":            now.Unix(),
		"exp":            now.Add(5 * time.Minute).Unix(),
	}
	for key, value := range overrides {
		if value == nil {
			delete(claims, key)
			continue
		}
		claims[key] = value
	}
	return claims
}

func TestVerifyAcceptsValidToken(t *testing.T) {
	t.Parallel()

	audience := newSigner(t, "key-1")
	servers, _ := serveJWKS(t, audience.jwks())
	verifier := newVerifier(t, servers.URL)

	claims, err := verifier.Verify(context.Background(), audience.token(t, idClaims(nil)))
	if err != nil {
		t.Fatal(err)
	}
	if claims.Subject != "subject-1" || claims.Email != "ada@example.com" || claims.Name != "Ada Lovelace" {
		t.Fatalf("claims = %+v", claims)
	}
	if !claims.EmailVerified {
		t.Fatal("email should be verified")
	}
}

func TestVerifyFetchesKeysOncePerCacheWindow(t *testing.T) {
	t.Parallel()

	audience := newSigner(t, "key-1")
	servers, calls := serveJWKS(t, audience.jwks())
	verifier := newVerifier(t, servers.URL)

	for range 3 {
		if _, err := verifier.Verify(context.Background(), audience.token(t, idClaims(nil))); err != nil {
			t.Fatal(err)
		}
	}
	if got := calls.Load(); got != 1 {
		t.Fatalf("jwks fetches = %d, want 1", got)
	}
}

func TestVerifyRefetchesForUnknownKey(t *testing.T) {
	t.Parallel()

	first := newSigner(t, "key-1")
	rotated := newSigner(t, "key-2")
	servers, calls := serveJWKS(t, first.jwks(), rotated.jwks())
	verifier := newVerifier(t, servers.URL)

	if _, err := verifier.Verify(context.Background(), first.token(t, idClaims(nil))); err != nil {
		t.Fatal(err)
	}
	if _, err := verifier.Verify(context.Background(), rotated.token(t, idClaims(nil))); err != nil {
		t.Fatal(err)
	}
	if got := calls.Load(); got != 2 {
		t.Fatalf("jwks fetches = %d, want 2", got)
	}
}

func TestVerifyRejectsTokensItMustNotTrust(t *testing.T) {
	t.Parallel()

	audience := newSigner(t, "key-1")
	other := newSigner(t, "key-1")
	servers, _ := serveJWKS(t, audience.jwks())

	tests := []struct {
		name    string
		token   func(t *testing.T) string
		options []cognito.Option
	}{
		{
			name:  "wrong audience",
			token: func(t *testing.T) string { return audience.token(t, idClaims(map[string]any{"aud": "another-client"})) },
		},
		{
			name: "wrong issuer",
			token: func(t *testing.T) string {
				return audience.token(t, idClaims(map[string]any{"iss": "https://example.com"}))
			},
		},
		{
			name: "expired",
			token: func(t *testing.T) string {
				return audience.token(t, idClaims(map[string]any{"exp": time.Now().Add(-10 * time.Minute).Unix()}))
			},
		},
		{
			name:  "missing expiry",
			token: func(t *testing.T) string { return audience.token(t, idClaims(map[string]any{"exp": nil})) },
		},
		{
			name:  "access token instead of id token",
			token: func(t *testing.T) string { return audience.token(t, idClaims(map[string]any{"token_use": "access"})) },
		},
		{
			name:  "signed by another key with the same kid",
			token: func(t *testing.T) string { return other.token(t, idClaims(nil)) },
		},
		{
			name: "unsigned",
			token: func(t *testing.T) string {
				token := jwt.NewWithClaims(jwt.SigningMethodNone, idClaims(nil))
				token.Header["kid"] = "key-1"
				signed, err := token.SignedString(jwt.UnsafeAllowNoneSignatureType)
				if err != nil {
					t.Fatal(err)
				}
				return signed
			},
		},
		{
			name: "hmac signed with the public key",
			token: func(t *testing.T) string {
				token := jwt.NewWithClaims(jwt.SigningMethodHS256, idClaims(nil))
				token.Header["kid"] = "key-1"
				signed, err := token.SignedString(audience.key.PublicKey.N.Bytes())
				if err != nil {
					t.Fatal(err)
				}
				return signed
			},
		},
		{
			name:  "malformed",
			token: func(t *testing.T) string { return "not-a-token" },
		},
		{
			name:  "empty",
			token: func(t *testing.T) string { return "   " },
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			verifier := newVerifier(t, servers.URL, test.options...)
			if _, err := verifier.Verify(context.Background(), test.token(t)); !apperr.IsKind(err, apperr.KindUnauthorized) {
				t.Fatalf("expected unauthorized, got %v", err)
			}
		})
	}
}

func TestVerifyRequiresVerifiedEmail(t *testing.T) {
	t.Parallel()

	audience := newSigner(t, "key-1")
	servers, _ := serveJWKS(t, audience.jwks())
	verifier := newVerifier(t, servers.URL)

	tests := []struct {
		name      string
		overrides map[string]any
		wantKind  apperr.Kind
		wantCode  string
	}{
		{
			name:      "unverified email",
			overrides: map[string]any{"email_verified": false},
			wantKind:  apperr.KindForbidden,
			wantCode:  "email_unverified",
		},
		{
			name:      "missing email",
			overrides: map[string]any{"email": nil},
			wantKind:  apperr.KindUnauthorized,
			wantCode:  "invalid_identity_token",
		},
		{
			name:      "missing subject",
			overrides: map[string]any{"sub": nil},
			wantKind:  apperr.KindUnauthorized,
			wantCode:  "invalid_identity_token",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			_, err := verifier.Verify(context.Background(), audience.token(t, idClaims(test.overrides)))
			if !apperr.IsKind(err, test.wantKind) {
				t.Fatalf("expected kind %v, got %v", test.wantKind, err)
			}
			if code := apperr.Code(err); code != test.wantCode {
				t.Fatalf("code = %q, want %q", code, test.wantCode)
			}
		})
	}
}

// Some pools still send email_verified as a string.
func TestVerifyAcceptsStringEmailVerified(t *testing.T) {
	t.Parallel()

	audience := newSigner(t, "key-1")
	servers, _ := serveJWKS(t, audience.jwks())
	verifier := newVerifier(t, servers.URL)

	claims, err := verifier.Verify(context.Background(), audience.token(t, idClaims(map[string]any{"email_verified": "true"})))
	if err != nil {
		t.Fatal(err)
	}
	if !claims.EmailVerified {
		t.Fatal("string true should count as verified")
	}
}

func TestVerifyRejectsUnreachableJWKS(t *testing.T) {
	t.Parallel()

	audience := newSigner(t, "key-1")
	servers := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer servers.Close()

	verifier := newVerifier(t, servers.URL)
	if _, err := verifier.Verify(context.Background(), audience.token(t, idClaims(nil))); !apperr.IsKind(err, apperr.KindUnauthorized) {
		t.Fatalf("expected unauthorized, got %v", err)
	}
}

func TestVerifyUsesCachedKeysWhenRefreshFails(t *testing.T) {
	t.Parallel()

	audience := newSigner(t, "key-1")
	var failing atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if failing.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_ = json.NewEncoder(w).Encode(audience.jwks())
	}))
	defer server.Close()

	now := time.Now()
	verifier := newVerifier(t, server.URL,
		cognito.WithClock(func() time.Time { return now }),
		cognito.WithJWKSCacheTTL(time.Minute),
	)

	if _, err := verifier.Verify(context.Background(), audience.token(t, idClaims(nil))); err != nil {
		t.Fatal(err)
	}

	// Move past the cache window so the next sign-in needs a refresh, then
	// break the endpoint. The old key is still published, so it must work.
	failing.Store(true)
	now = now.Add(2 * time.Minute)
	if _, err := verifier.Verify(context.Background(), audience.token(t, idClaims(nil))); err != nil {
		t.Fatalf("expected the cached key to be used, got %v", err)
	}
}

func TestVerifyChecksSignatureWithSHA256(t *testing.T) {
	t.Parallel()

	audience := newSigner(t, "key-1")
	servers, _ := serveJWKS(t, audience.jwks())
	verifier := newVerifier(t, servers.URL)

	raw := audience.token(t, idClaims(nil))
	parts := strings.Split(raw, ".")
	if len(parts) != 3 {
		t.Fatalf("token has %d parts", len(parts))
	}

	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		t.Fatal(err)
	}
	if err := rsa.VerifyPKCS1v15(&audience.key.PublicKey, crypto.SHA256, digest[:], signature); err != nil {
		t.Fatalf("token is not RS256 signed: %v", err)
	}
	if _, err := verifier.Verify(context.Background(), raw); err != nil {
		t.Fatal(err)
	}
}
