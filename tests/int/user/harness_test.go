package userint

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"typefast/services/user/internal/account"
	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/authorization"
	"typefast/services/user/internal/cognito"
	"typefast/services/user/internal/config"
	"typefast/services/user/internal/httpapi"
	"typefast/services/user/internal/league"
	"typefast/services/user/internal/login"
	"typefast/services/user/internal/mailer"
	"typefast/services/user/internal/observability"
	"typefast/services/user/internal/outbox"
	"typefast/services/user/internal/profile"
	"typefast/services/user/internal/progress"
	"typefast/services/user/internal/recovery"
	"typefast/services/user/internal/register"
	"typefast/services/user/internal/revocation"
	"typefast/services/user/internal/session"
	"typefast/services/user/internal/storage/cockroach"
	"typefast/services/user/internal/storage/migrations"
	"typefast/services/user/internal/storage/postgres"
	"typefast/services/user/internal/support"
)

const testInternalToken = "test-internal-token"

var testOutboxCipher *outbox.TokenCipher

type harness struct {
	server *httptest.Server
	store  *postgres.Store
	pool   *pgxpool.Pool
	// learning is the CockroachDB progress store. Progress tests run
	// against it; it is nil unless COCKROACH_TEST_URL is set.
	learning *cockroach.Store
	lpool    *pgxpool.Pool
	client   *http.Client
	plain    *http.Client
	config   config.Config
	logger   *slog.Logger

	revocations *revocation.Registry
}

type response struct {
	status int
	header http.Header
	body   []byte
}

type userPayload struct {
	ID          string `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"display_name"`
	Status      string `json:"status"`
}

type tokenPayload struct {
	AccessToken string       `json:"access_token"`
	TokenType   string       `json:"token_type"`
	ExpiresIn   int64        `json:"expires_in"`
	User        *userPayload `json:"user"`
}

type problemPayload struct {
	Title  string `json:"title"`
	Status int    `json:"status"`
	Code   string `json:"code"`
	Detail string `json:"detail"`
}

const defaultTestDatabaseURL = "postgres://rugo:rugo_dev_password@localhost:5432/rugo_test?sslmode=disable"

// databaseURL deliberately ignores DATABASE_URL. The application's development
// database is the usual value of that variable, and every harness instance
// truncates the identity tables.
func databaseURL() string {
	if value := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL")); value != "" {
		return value
	}
	return defaultTestDatabaseURL
}

var testDatabaseName = regexp.MustCompile(`^[a-z0-9_]+_test$`)

func testDatabaseNameFrom(rawURL string) (string, error) {
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return "", fmt.Errorf("parse database URL: %w", err)
	}
	name := strings.TrimPrefix(parsed.Path, "/")
	if !testDatabaseName.MatchString(name) {
		return "", fmt.Errorf("refusing to run against database %q: the suite truncates every identity table, so the database name must be lowercase and end in _test (for example rugo_test)", name)
	}
	return name, nil
}

// ensureTestDatabase rejects anything that is not an obvious scratch database
// and creates it when it is missing, so a fresh checkout needs no manual setup.
func ensureTestDatabase(ctx context.Context, rawURL string) error {
	name, err := testDatabaseNameFrom(rawURL)
	if err != nil {
		return err
	}

	parsed, err := url.Parse(rawURL)
	if err != nil {
		return fmt.Errorf("parse database URL: %w", err)
	}
	maintenance := *parsed
	maintenance.Path = "/postgres"

	connection, err := pgx.Connect(ctx, maintenance.String())
	if err != nil {
		return fmt.Errorf("connect to the postgres maintenance database: %w", err)
	}
	defer connection.Close(ctx)

	var exists bool
	if err := connection.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1)`, name).Scan(&exists); err != nil {
		return fmt.Errorf("look up database %q: %w", name, err)
	}
	if exists {
		return nil
	}
	if _, err := connection.Exec(ctx, `CREATE DATABASE "`+name+`"`); err != nil {
		return fmt.Errorf("create test database %q: %w", name, err)
	}
	return nil
}

func TestMain(m *testing.M) {
	flag.Parse()
	if testing.Short() {
		os.Exit(m.Run())
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	target := databaseURL()
	if err := ensureTestDatabase(ctx, target); err != nil {
		fmt.Fprintln(os.Stderr, "integration tests:", err)
		os.Exit(1)
	}
	if err := migrations.Up(ctx, target); err != nil {
		fmt.Fprintln(os.Stderr, "integration tests require a migrated database:", err)
		os.Exit(1)
	}
	os.Exit(m.Run())
}

type harnessOptions struct {
	cognitoVerifier cognito.IdentityVerifier
}

// harnessOption turns on a feature for one test without changing the default
// harness every other test uses.
type harnessOption func(*harnessOptions)

// withCognito configures sign-in through an identity provider with the given
// verifier, which is a fake in tests because no user pool is reachable.
func withCognito(verifier cognito.IdentityVerifier) harnessOption {
	return func(options *harnessOptions) { options.cognitoVerifier = verifier }
}

func newHarness(t *testing.T, options ...harnessOption) *harness {
	t.Helper()
	if testing.Short() {
		t.Skip("integration test")
	}

	settings := harnessOptions{}
	for _, option := range options {
		option(&settings)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, databaseURL())
	if err != nil {
		t.Fatal(err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Fatalf("database unavailable: %v", err)
	}
	if _, err := pool.Exec(ctx, `TRUNCATE TABLE users, profiles, sessions, one_time_tokens, audit_events, outbox_events, progress_levels, progress_totals, progress_daily RESTART IDENTITY CASCADE`); err != nil {
		pool.Close()
		t.Fatal(err)
	}

	cipherKey, err := outbox.GenerateKey()
	if err != nil {
		pool.Close()
		t.Fatal(err)
	}
	cipher, err := outbox.NewTokenCipher(cipherKey)
	if err != nil {
		pool.Close()
		t.Fatal(err)
	}
	testOutboxCipher = cipher

	store, err := postgres.NewWithCipher(ctx, databaseURL(), cipher)
	if err != nil {
		pool.Close()
		t.Fatal(err)
	}

	revocations := revocation.NewRegistry(store, nil)
	if err := revocations.Refresh(ctx); err != nil {
		pool.Close()
		store.Close()
		t.Fatal(err)
	}

	_, privateKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		pool.Close()
		store.Close()
		t.Fatal(err)
	}

	cfg := config.Config{
		Env:           "test",
		Port:          "0",
		DatabaseURL:   databaseURL(),
		AppOrigin:     "http://app.local",
		PublicAppURL:  "http://app.local",
		JWTPrivateKey: privateKey,
		JWTKeyID:      "test",
		JWTIssuer:     "rugo-user",
		JWTAudience:   "rugo-api",
		AccessTTL:     15 * time.Minute,
		RefreshTTL:    24 * time.Hour,
		CookieSecure:  false,
		Mailer:        "log",
		InternalToken: testInternalToken,
		RateLimit:     false,
		LogLevel:      slog.LevelError,
	}

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	tokens, err := session.NewTokenManager(privateKey, cfg.JWTKeyID, cfg.JWTIssuer, cfg.JWTAudience, cfg.AccessTTL)
	if err != nil {
		pool.Close()
		store.Close()
		t.Fatal(err)
	}

	sessionService := session.NewService(store, tokens, cfg.RefreshTTL, store, logger)

	learningURL := strings.TrimSpace(os.Getenv("COCKROACH_TEST_URL"))
	var learning *cockroach.Store
	var lpool *pgxpool.Pool
	if learningURL != "" {
		if err := cockroach.Up(ctx, learningURL); err != nil {
			pool.Close()
			store.Close()
			t.Fatalf("apply cockroach migrations: %v", err)
		}
		lpool, err = pgxpool.New(ctx, learningURL)
		if err != nil {
			pool.Close()
			store.Close()
			t.Fatalf("open cockroach pool: %v", err)
		}
		if _, err := lpool.Exec(ctx, `TRUNCATE TABLE level_progress, carried_totals, progress_daily, attempts, activity_days`); err != nil {
			lpool.Close()
			pool.Close()
			store.Close()
			t.Fatalf("truncate cockroach progress: %v", err)
		}
		learning, err = cockroach.New(ctx, learningURL)
		if err != nil {
			lpool.Close()
			pool.Close()
			store.Close()
			t.Fatalf("open cockroach store: %v", err)
		}
	}

	var cognitoService *cognito.Service
	if settings.cognitoVerifier != nil {
		cognitoService = cognito.NewService(store, settings.cognitoVerifier, sessionService, store, logger)
	}

	registerService := register.NewService(store, cfg.PublicAppURL, logger)
	loginService := login.NewService(store, sessionService, store, logger)
	accountService := account.NewService(store, logger)
	var progressService *progress.Service
	var profileService *profile.Service
	if learning != nil {
		progressService = progress.NewService(learning)
		profileService = profile.NewService(store, learning)
	} else {
		progressService = progress.NewService(nil)
		profileService = profile.NewService(store, emptyReader{})
	}
	leagueService := league.NewService(profileService, progressService)
	recoveryService := recovery.NewService(store, cfg.PublicAppURL, revocations, logger)
	authorizationService := authorization.NewService(store, revocations, logger)
	supportService := support.NewService(store, cfg.SupportEmail, logger)

	metrics := observability.NewPrometheus()
	api := httpapi.New(cfg, logger, store, metrics, registerService, loginService, sessionService, accountService, profileService, progressService, leagueService, recoveryService, authorizationService, nil, tokens, revocations, cognitoService, supportService)
	server := httptest.NewServer(api.Routes())

	jar, err := cookiejar.New(nil)
	if err != nil {
		server.Close()
		pool.Close()
		store.Close()
		t.Fatal(err)
	}

	h := &harness{
		server:      server,
		store:       store,
		pool:        pool,
		learning:    learning,
		lpool:       lpool,
		client:      &http.Client{Jar: jar},
		plain:       &http.Client{},
		config:      cfg,
		logger:      logger,
		revocations: revocations,
	}
	t.Cleanup(func() {
		server.Close()
		store.Close()
		pool.Close()
		if learning != nil {
			learning.Close()
		}
		if lpool != nil {
			lpool.Close()
		}
	})
	return h
}

func (h *harness) request(t *testing.T, method, path string, body any, accessToken string) response {
	t.Helper()
	return h.requestWithHeaders(t, method, path, body, map[string]string{
		"Authorization": bearer(accessToken),
	})
}

func (h *harness) requestWithHeaders(t *testing.T, method, path string, body any, headers map[string]string) response {
	t.Helper()
	var reader io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		reader = bytes.NewReader(encoded)
	}

	request, err := http.NewRequest(method, h.server.URL+path, reader)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Origin", h.config.AppOrigin)
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	for key, value := range headers {
		if value != "" {
			request.Header.Set(key, value)
		}
	}

	result, err := h.client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer result.Body.Close()
	payload, err := io.ReadAll(result.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response{status: result.StatusCode, header: result.Header, body: payload}
}

func (h *harness) rawRequest(t *testing.T, method, path, contentType string, body []byte, headers map[string]string) response {
	t.Helper()
	request, err := http.NewRequest(method, h.server.URL+path, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Origin", h.config.AppOrigin)
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	for key, value := range headers {
		request.Header.Set(key, value)
	}
	result, err := h.client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer result.Body.Close()
	payload, err := io.ReadAll(result.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response{status: result.StatusCode, header: result.Header, body: payload}
}

func (h *harness) refresh(t *testing.T, rawCookie string) response {
	t.Helper()
	request, err := http.NewRequest(http.MethodPost, h.server.URL+"/v1/auth/refresh", nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Origin", h.config.AppOrigin)
	request.AddCookie(&http.Cookie{Name: "rugo_refresh", Value: rawCookie})
	result, err := h.plain.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer result.Body.Close()
	payload, err := io.ReadAll(result.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response{status: result.StatusCode, header: result.Header, body: payload}
}

func (h *harness) refreshCookie(t *testing.T) string {
	t.Helper()
	target, err := url.Parse(h.server.URL + "/v1/auth/refresh")
	if err != nil {
		t.Fatal(err)
	}
	for _, cookie := range h.client.Jar.Cookies(target) {
		if cookie.Name == "rugo_refresh" {
			return cookie.Value
		}
	}
	t.Fatal("refresh cookie missing from jar")
	return ""
}

func (h *harness) latestEmail(t *testing.T) mailer.Message {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var payload []byte
	if err := h.pool.QueryRow(ctx, `
		SELECT payload
		FROM outbox_events
		WHERE topic = 'email.send'
		ORDER BY created_at DESC
		LIMIT 1
	`).Scan(&payload); err != nil {
		t.Fatal(err)
	}
	var message mailer.Message
	if err := json.Unmarshal(payload, &message); err != nil {
		t.Fatal(err)
	}
	return message
}

func (h *harness) latestEmailContaining(t *testing.T, subject string) mailer.Message {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var payload []byte
	if err := h.pool.QueryRow(ctx, `
		SELECT payload
		FROM outbox_events
		WHERE topic = 'email.send'
		  AND payload->>'subject' ILIKE '%' || $1 || '%'
		ORDER BY created_at DESC
		LIMIT 1
	`, subject).Scan(&payload); err != nil {
		t.Fatal(err)
	}
	var message mailer.Message
	if err := json.Unmarshal(payload, &message); err != nil {
		t.Fatal(err)
	}
	return message
}

var tokenPattern = regexp.MustCompile(`token=([A-Za-z0-9_-]+)`)

// tokenFromStoredEmail reads the one-time token from the outbox payload as
// stored for retry. The stored token is locked; the harness unlocks it with
// the test cipher so tests keep the raw token their flows need.
func tokenFromStoredEmail(t *testing.T, message mailer.Message) string {
	t.Helper()
	if message.Token == "" {
		t.Fatalf("stored email has no token: %q", message.Text)
	}
	plain, err := testOutboxCipher.Decrypt(message.Token)
	if err != nil {
		t.Fatalf("unlock stored token: %v", err)
	}
	return plain
}

// tokenFromMessage keeps its old name for unit-test helpers that read the
// sent message body, where the link is still present.
func tokenFromSentMessage(t *testing.T, message mailer.Message) string {
	t.Helper()
	match := tokenPattern.FindStringSubmatch(message.Text)
	if len(match) != 2 {
		t.Fatalf("token not found in sent message: %q", message.Text)
	}
	return match[1]
}

func (h *harness) registerAndVerify(t *testing.T, email, password string) userPayload {
	t.Helper()
	result := h.request(t, http.MethodPost, "/v1/auth/register", map[string]string{
		"email":    email,
		"password": password,
	}, "")
	if result.status != http.StatusAccepted {
		t.Fatalf("register status = %d: %s", result.status, result.body)
	}
	rawToken := tokenFromStoredEmail(t, h.latestEmail(t))

	result = h.request(t, http.MethodPost, "/v1/auth/email/verify", map[string]string{"token": rawToken}, "")
	if result.status != http.StatusOK {
		t.Fatalf("verify status = %d: %s", result.status, result.body)
	}
	var body struct {
		User userPayload `json:"user"`
	}
	decode(t, result.body, &body)
	return body.User
}

func (h *harness) login(t *testing.T, email, password string) tokenPayload {
	t.Helper()
	result := h.request(t, http.MethodPost, "/v1/auth/login", map[string]string{
		"email":    email,
		"password": password,
	}, "")
	if result.status != http.StatusOK {
		t.Fatalf("login status = %d: %s", result.status, result.body)
	}
	var body tokenPayload
	decode(t, result.body, &body)
	return body
}

func (h *harness) grantAdmin(t *testing.T, userID string) {
	t.Helper()
	id, err := uuid.Parse(userID)
	if err != nil {
		t.Fatal(err)
	}
	event := audit.Event{SubjectID: &id, Action: "admin.role_granted", Metadata: map[string]any{"role": "admin"}}
	if err := h.store.GrantRole(context.Background(), id, "admin", event); err != nil {
		t.Fatal(err)
	}
}

func (h *harness) adminToken(t *testing.T, email, password string) tokenPayload {
	t.Helper()
	user := h.registerAndVerify(t, email, password)
	h.grantAdmin(t, user.ID)
	return h.login(t, email, password)
}

// mintAccessToken issues a token directly for an account, bypassing login, so a
// test can model a token minted after a ban (for example by a Cognito refresh).
func (h *harness) mintAccessToken(t *testing.T, userID uuid.UUID) string {
	t.Helper()
	tokens, err := session.NewTokenManager(h.config.JWTPrivateKey, h.config.JWTKeyID, h.config.JWTIssuer, h.config.JWTAudience, h.config.AccessTTL)
	if err != nil {
		t.Fatal(err)
	}
	token, _, err := tokens.Issue(userID, uuid.Must(uuid.NewV7()), []string{"user"}, []string{"account.read"})
	if err != nil {
		t.Fatal(err)
	}
	return token
}

func decode(t *testing.T, payload []byte, target any) {
	t.Helper()
	if err := json.Unmarshal(payload, target); err != nil {
		t.Fatalf("decode %q: %v", string(payload), err)
	}
}

func bearer(token string) string {
	if token == "" {
		return ""
	}
	return "Bearer " + token
}

// emptyReader stands in for progress when no CockroachDB test URL is set:
// profile stats read as an account with no rows. Progress routes come from
// progress.NewService(nil) and answer 503.
type emptyReader struct{}

func (emptyReader) ProgressLevels(_ context.Context, _ uuid.UUID) ([]progress.Level, error) {
	return nil, nil
}

func (emptyReader) ProgressTotals(_ context.Context, _ uuid.UUID) (progress.Totals, error) {
	return progress.Totals{}, nil
}

func (emptyReader) ProgressDailySince(_ context.Context, _ uuid.UUID, _ time.Time) (progress.DailyTotals, error) {
	return progress.DailyTotals{}, nil
}

func (emptyReader) ProgressLevelsForPublic(ctx context.Context, userID uuid.UUID) ([]progress.Level, error) {
	return emptyReader{}.ProgressLevels(ctx, userID)
}

func (emptyReader) ProgressTotalsForPublic(ctx context.Context, userID uuid.UUID) (progress.Totals, error) {
	return emptyReader{}.ProgressTotals(ctx, userID)
}

func (emptyReader) ProgressDailySinceForPublic(ctx context.Context, userID uuid.UUID, since time.Time) (progress.DailyTotals, error) {
	return emptyReader{}.ProgressDailySince(ctx, userID, since)
}

// requireLearning skips a progress test when COCKROACH_TEST_URL is unset.
func (h *harness) requireLearning(t *testing.T) {
	t.Helper()
	if h.learning == nil {
		t.Skip("COCKROACH_TEST_URL not set; skipping CockroachDB progress test")
	}
}
