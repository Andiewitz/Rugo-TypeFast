package cognito

import (
	"context"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"typefast/services/user/internal/apperr"
)

const (
	defaultJWKSCacheTTL = time.Hour
	// Cognito rotates signing keys without notice, so a key that is missing
	// from a cached set is worth one refetch. A failed fetch is not retried
	// more often than this, to keep a broken or hostile JWKS endpoint from
	// turning every request into an outbound call.
	minimumKeyRefresh = time.Minute
	tokenLeeway       = time.Minute
	jwksRequestWindow = 5 * time.Second
	maxJWKSBytes      = 1 << 20
)

// Config names the user pool whose identity tokens this service accepts.
type Config struct {
	Region     string
	UserPoolID string
	ClientID   string
}

// Claims are the id-token fields this service is willing to trust. Everything
// else in the token is ignored.
type Claims struct {
	Subject       string
	Email         string
	EmailVerified bool
	Name          string
}

// Verifier checks Cognito id tokens against the pool's published JWKS. It
// deliberately performs no network call when a token arrives until a key is
// actually needed, and it caches the key set so the common path is local.
type Verifier struct {
	issuer   string
	audience string
	jwksURL  string
	client   *http.Client
	now      func() time.Time
	ttl      time.Duration

	mu          sync.Mutex
	keys        map[string]*rsa.PublicKey
	fetchedAt   time.Time
	lastAttempt time.Time
	lastErr     error
}

// Option adjusts a Verifier. Production code needs none of them; they exist so
// tests and self-hosted pools can point at another JWKS location or clock.
type Option func(*Verifier)

// WithJWKSURL replaces the URL derived from the region and pool id.
func WithJWKSURL(url string) Option {
	return func(v *Verifier) { v.jwksURL = url }
}

// WithHTTPClient replaces the client used to fetch the key set.
func WithHTTPClient(client *http.Client) Option {
	return func(v *Verifier) { v.client = client }
}

// WithClock replaces the time source used for cache freshness and token
// validation.
func WithClock(now func() time.Time) Option {
	return func(v *Verifier) { v.now = now }
}

// WithJWKSCacheTTL replaces how long a fetched key set is trusted.
func WithJWKSCacheTTL(ttl time.Duration) Option {
	return func(v *Verifier) { v.ttl = ttl }
}

// NewVerifier builds a verifier for one user pool and app client. The issuer
// is the pool's own issuer, which is what Cognito signs id tokens with.
func NewVerifier(cfg Config, options ...Option) (*Verifier, error) {
	region := strings.TrimSpace(cfg.Region)
	pool := strings.TrimSpace(cfg.UserPoolID)
	clientID := strings.TrimSpace(cfg.ClientID)
	if region == "" || pool == "" || clientID == "" {
		return nil, fmt.Errorf("cognito: region, user pool id, and client id are all required")
	}

	issuer := "https://cognito-idp." + region + ".amazonaws.com/" + pool
	verifier := &Verifier{
		issuer:   issuer,
		audience: clientID,
		jwksURL:  issuer + "/.well-known/jwks.json",
		client:   &http.Client{Timeout: jwksRequestWindow},
		now:      time.Now,
		ttl:      defaultJWKSCacheTTL,
		keys:     map[string]*rsa.PublicKey{},
	}
	for _, option := range options {
		option(verifier)
	}
	return verifier, nil
}

// Issuer is the value Cognito puts in the iss claim for this pool.
func (v *Verifier) Issuer() string {
	return v.issuer
}

// Verify checks the signature, issuer, audience, and lifetime of an id token,
// then returns only the claims the service acts on.
//
// Errors are unauthorized, except for a token that is cryptographically valid
// but carries no verified email: that is forbidden, because the account cannot
// be built without an address.
func (v *Verifier) Verify(ctx context.Context, rawIDToken string) (Claims, error) {
	raw := strings.TrimSpace(rawIDToken)
	if raw == "" {
		return Claims{}, invalidToken("identity token is missing", nil)
	}

	parser := jwt.NewParser(
		// Pinning the method is what rejects an "alg": "none" token or an
		// RS256 token re-signed as HS256 with the public key as the secret.
		jwt.WithValidMethods([]string{"RS256"}),
		jwt.WithIssuer(v.issuer),
		jwt.WithAudience(v.audience),
		jwt.WithExpirationRequired(),
		jwt.WithLeeway(tokenLeeway),
		jwt.WithTimeFunc(func() time.Time { return v.now() }),
	)

	claims := jwt.MapClaims{}
	token, err := parser.ParseWithClaims(raw, claims, func(token *jwt.Token) (any, error) {
		return v.signingKey(ctx, token)
	})
	if err != nil {
		return Claims{}, invalidToken("identity token failed verification", err)
	}
	if !token.Valid {
		return Claims{}, invalidToken("identity token failed verification", nil)
	}

	if use, _ := claims["token_use"].(string); use != "id" {
		return Claims{}, invalidToken("token is not an id token", nil)
	}

	subject := strings.TrimSpace(claimString(claims, "sub"))
	if subject == "" {
		return Claims{}, invalidToken("identity token has no subject", nil)
	}

	verified := claimBool(claims, "email_verified")
	email := strings.TrimSpace(claimString(claims, "email"))
	if email == "" {
		return Claims{}, invalidToken("identity token has no email", nil)
	}
	if !verified {
		return Claims{}, apperr.New(
			apperr.KindForbidden,
			"email_unverified",
			"The identity provider has not verified this email address.",
		)
	}

	return Claims{
		Subject:       subject,
		Email:         email,
		EmailVerified: true,
		Name:          strings.TrimSpace(claimString(claims, "name")),
	}, nil
}

func (v *Verifier) signingKey(ctx context.Context, token *jwt.Token) (any, error) {
	kid, _ := token.Header["kid"].(string)
	if kid == "" {
		return nil, fmt.Errorf("identity token has no key id")
	}

	if key, fresh := v.lookup(kid); key != nil && fresh {
		return key, nil
	}
	if err := v.refreshKeys(ctx); err != nil {
		// A stale key is still better than no key: Cognito keeps old keys
		// published while tokens signed with them are valid.
		if key, _ := v.lookup(kid); key != nil {
			return key, nil
		}
		return nil, err
	}
	if key, _ := v.lookup(kid); key != nil {
		return key, nil
	}
	return nil, fmt.Errorf("identity token signed with unknown key %q", kid)
}

func (v *Verifier) lookup(kid string) (*rsa.PublicKey, bool) {
	v.mu.Lock()
	defer v.mu.Unlock()
	key, ok := v.keys[kid]
	fresh := !v.fetchedAt.IsZero() && v.now().Sub(v.fetchedAt) < v.ttl
	return key, ok && fresh
}

func (v *Verifier) refreshKeys(ctx context.Context) error {
	// Only a *failed* fetch is throttled. A successful fetch that simply lacks
	// the key id means Cognito rotated its keys, and waiting a minute would
	// reject perfectly good tokens in the meantime.
	v.mu.Lock()
	if v.lastErr != nil && !v.lastAttempt.IsZero() && v.now().Sub(v.lastAttempt) < minimumKeyRefresh {
		err := v.lastErr
		v.mu.Unlock()
		return err
	}
	v.lastAttempt = v.now()
	v.mu.Unlock()

	keys, err := v.fetchKeys(ctx)

	v.mu.Lock()
	defer v.mu.Unlock()
	if err != nil {
		v.lastErr = err
		return err
	}
	v.keys = keys
	v.fetchedAt = v.now()
	v.lastErr = nil
	return nil
}

func (v *Verifier) fetchKeys(ctx context.Context) (map[string]*rsa.PublicKey, error) {
	requestCtx, cancel := context.WithTimeout(ctx, jwksRequestWindow)
	defer cancel()

	request, err := http.NewRequestWithContext(requestCtx, http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return nil, fmt.Errorf("cognito: build jwks request: %w", err)
	}
	response, err := v.client.Do(request)
	if err != nil {
		return nil, fmt.Errorf("cognito: fetch jwks: %w", err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("cognito: fetch jwks: status %d", response.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxJWKSBytes))
	if err != nil {
		return nil, fmt.Errorf("cognito: read jwks: %w", err)
	}
	return parseJWKS(body)
}

type jwk struct {
	Kid string `json:"kid"`
	Kty string `json:"kty"`
	Alg string `json:"alg"`
	Use string `json:"use"`
	N   string `json:"n"`
	E   string `json:"e"`
}

// parseJWKS keeps only RSA signing keys. Anything else is ignored rather than
// rejected, because providers publish encryption keys alongside signing keys.
func parseJWKS(body []byte) (map[string]*rsa.PublicKey, error) {
	var set struct {
		Keys []jwk `json:"keys"`
	}
	if err := json.Unmarshal(body, &set); err != nil {
		return nil, fmt.Errorf("cognito: decode jwks: %w", err)
	}

	keys := make(map[string]*rsa.PublicKey, len(set.Keys))
	for _, entry := range set.Keys {
		if entry.Kid == "" || entry.Kty != "RSA" {
			continue
		}
		if entry.Use != "" && entry.Use != "sig" {
			continue
		}
		if entry.Alg != "" && entry.Alg != "RS256" {
			continue
		}

		modulus, err := decodeBigInt(entry.N)
		if err != nil {
			return nil, fmt.Errorf("cognito: jwks key %q modulus: %w", entry.Kid, err)
		}
		exponent, err := decodeBigInt(entry.E)
		if err != nil {
			return nil, fmt.Errorf("cognito: jwks key %q exponent: %w", entry.Kid, err)
		}
		if !exponent.IsInt64() || exponent.Int64() <= 1 || exponent.Int64() > 1<<31 {
			return nil, fmt.Errorf("cognito: jwks key %q has an unusable exponent", entry.Kid)
		}

		keys[entry.Kid] = &rsa.PublicKey{N: modulus, E: int(exponent.Int64())}
	}
	if len(keys) == 0 {
		return nil, fmt.Errorf("cognito: jwks contains no usable RSA signing key")
	}
	return keys, nil
}

func decodeBigInt(value string) (*big.Int, error) {
	if value == "" {
		return nil, fmt.Errorf("value is empty")
	}
	decoded, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		return nil, err
	}
	return new(big.Int).SetBytes(decoded), nil
}

func claimString(claims jwt.MapClaims, key string) string {
	value, _ := claims[key].(string)
	return value
}

// Cognito historically encoded email_verified as a string, and some pools
// still do, so both shapes are accepted.
func claimBool(claims jwt.MapClaims, key string) bool {
	switch value := claims[key].(type) {
	case bool:
		return value
	case string:
		return strings.EqualFold(value, "true")
	default:
		return false
	}
}

func invalidToken(detail string, err error) error {
	return apperr.Wrap(apperr.KindUnauthorized, "invalid_identity_token", detail, err)
}
