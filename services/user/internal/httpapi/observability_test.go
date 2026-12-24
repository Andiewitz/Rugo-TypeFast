package httpapi

import (
	"bytes"
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/config"
	"typefast/services/user/internal/identity"
	"typefast/services/user/internal/login"
	"typefast/services/user/internal/observability"
	"typefast/services/user/internal/session"
)

func TestPanicRecoveryStackOnlyInObservabilityLogs(t *testing.T) {
	t.Parallel()

	client := &bytes.Buffer{}
	recorder := httptest.NewRecorder()

	logger := slog.New(slog.NewJSONHandler(client, nil))
	server := &Server{
		logger:  logger,
		metrics: observability.NewNoopMetrics(),
	}

	handler := server.recoverer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		panic("boom")
	}))

	// Panic stack detail must be logged for observability only. Because the final
	// response is opaque to tests, use a custom body collector.
	wrapper := &responseRecorder{ResponseWriter: recorder}
	handler.ServeHTTP(wrapper, httptest.NewRequest(http.MethodPost, "/v1/auth/login", nil))

	actual := recorder.Body.String()
	if strings.Contains(actual, "boom") {
		t.Fatalf("client leaked panic detail: %s", actual)
	}
	if strings.Contains(actual, "stack_trace") {
		t.Fatalf("client leaked traceback: %s", actual)
	}

	logs := client.String()
	if logs == "" {
		t.Fatal("expected panic log")
	}
	if !strings.Contains(logs, "boom") || !strings.Contains(logs, "stack_trace") {
		t.Fatalf("missing detailed error logs: %s", logs)
	}
}

type responseRecorder struct {
	http.ResponseWriter
}

func (w *responseRecorder) Header() http.Header {
	return w.ResponseWriter.Header()
}

func (w *responseRecorder) Write(p []byte) (int, error) {
	return w.ResponseWriter.Write(p)
}

func (w *responseRecorder) WriteHeader(status int) {
	w.ResponseWriter.WriteHeader(status)
}

func TestAPIPortDoesNotServeMetrics(t *testing.T) {
	t.Parallel()

	logger := slog.New(slog.NewJSONHandler(&bytes.Buffer{}, nil))
	server := &Server{
		logger:  logger,
		metrics: observability.NewPrometheus(),
	}

	recorder := httptest.NewRecorder()
	server.Routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/metrics", nil))

	if recorder.Code != http.StatusNotFound {
		t.Fatalf("expected the API port to reject /metrics, got %d", recorder.Code)
	}
}

func TestMetricsListenerExposesPrometheus(t *testing.T) {
	t.Parallel()

	handler := observability.MetricsHandler(observability.NewPrometheus())
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/metrics", nil))

	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200 for /metrics, got %d", recorder.Code)
	}
	if !strings.Contains(recorder.Body.String(), "rugo_user_panics_total") {
		t.Fatalf("missing rugo_user metric family in /metrics output")
	}
	if !strings.Contains(recorder.Body.String(), "rugo_user_build_info") {
		t.Fatalf("missing rugo_user_build_info in /metrics output")
	}
}

// logCaptureStore is a login.Store whose UpdateLastLogin fails, which is the
// one place the login service logs through its injected logger. Driving a
// successful-credential login with a failing store therefore emits a
// service-layer Warn that must carry the request id (I6 acceptance).
type logCaptureStore struct{}

func (logCaptureStore) FindUserByEmail(context.Context, string) (identity.User, error) {
	hash, err := identity.HashPassword("a-long-enough-password")
	if err != nil {
		panic(err)
	}
	return identity.User{
		ID:           uuid.Must(uuid.NewV7()),
		Email:        "user@example.com",
		PasswordHash: hash,
		Status:       identity.StatusActive,
	}, nil
}

func (logCaptureStore) UpdateLastLogin(context.Context, uuid.UUID, time.Time) error {
	return errLogCapture
}

func (logCaptureStore) UserAuthorization(context.Context, uuid.UUID) ([]string, []string, error) {
	return []string{"user"}, []string{"account.read"}, nil
}

var errLogCapture = &captureError{}

type captureError struct{}

func (*captureError) Error() string { return "forced last-login failure" }

type captureIssuer struct{}

func (captureIssuer) Create(context.Context, uuid.UUID, []string, []string, string, string) (session.Tokens, error) {
	return session.Tokens{
		AccessToken:      "access",
		RefreshToken:     "refresh",
		SessionID:        uuid.Must(uuid.NewV7()),
		RefreshExpiresAt: time.Now().Add(time.Hour),
	}, nil
}

type noopRecorder struct{}

func (noopRecorder) Record(context.Context, audit.Event) error { return nil }

// TestServiceLogCarriesRequestID drives a login through the real handler
// middleware: the response X-Request-ID must appear in the service-layer log
// line (I6). The fake store fails UpdateLastLogin so the login service logs
// a Warn through its injected logger; the client sees 200, the log carries
// the id.
func TestServiceLogCarriesRequestID(t *testing.T) {
	t.Parallel()

	var logs bytes.Buffer
	logger := observability.NewLogger(slog.NewJSONHandler(&logs, nil), "user", "test-version")
	loginService := login.NewService(logCaptureStore{}, captureIssuer{}, noopRecorder{}, logger)
	server := &Server{
		config:       config.Config{AppOrigin: "http://app.local"},
		logger:       logger,
		login:        loginService,
		loginLimiter: newLimiter(true),
	}

	body := bytes.NewBufferString(`{"email":"user@example.com","password":"a-long-enough-password"}`)
	request := httptest.NewRequest(http.MethodPost, "/v1/auth/login", body)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Origin", "http://app.local")
	request.Header.Set("X-Request-ID", "trace-me-123")
	recorder := httptest.NewRecorder()

	handler := server.withRequestID(http.HandlerFunc(server.handleLogin))
	handler.ServeHTTP(recorder, request)

	if recorder.Code != http.StatusOK {
		t.Fatalf("login status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	if got := recorder.Header().Get("X-Request-ID"); got != "trace-me-123" {
		t.Fatalf("response X-Request-ID = %q", got)
	}
	text := logs.String()
	if !strings.Contains(text, `"request_id":"trace-me-123"`) {
		t.Fatalf("service log missing request_id matching response header:\n%s", text)
	}
	if !strings.Contains(text, "failed to update last login") {
		t.Fatalf("expected the login service Warn line:\n%s", text)
	}
	if !strings.Contains(text, `"service":"user"`) || !strings.Contains(text, `"version":"test-version"`) {
		t.Fatalf("service/version fields missing:\n%s", text)
	}
}

func TestHealthReportsBuildRevision(t *testing.T) {
	t.Parallel()
	recorder := httptest.NewRecorder()
	new(Server).handleHealth(recorder, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if revision := recorder.Header().Get("X-Rugo-Revision"); revision == "" || revision != observability.Version {
		t.Fatalf("expected build revision %q, got %q", observability.Version, revision)
	}
	if recorder.Code != http.StatusOK || !strings.Contains(recorder.Body.String(), `"status":"ok"`) {
		t.Fatalf("unexpected liveness response %d %s", recorder.Code, recorder.Body)
	}
}
