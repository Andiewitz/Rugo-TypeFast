package httpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strconv"
	"strings"
	"testing"
	"time"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/config"
)

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestDecodeJSON(t *testing.T) {
	t.Parallel()

	type payload struct {
		Name string `json:"name"`
	}

	tests := []struct {
		name        string
		contentType string
		body        string
		wantErr     bool
	}{
		{name: "valid", contentType: "application/json", body: `{"name":"kit"}`},
		{name: "missing content type", body: `{"name":"kit"}`, wantErr: true},
		{name: "unknown field", contentType: "application/json", body: `{"name":"kit","extra":true}`, wantErr: true},
		{name: "multiple objects", contentType: "application/json", body: `{"name":"kit"}{"name":"other"}`, wantErr: true},
		{name: "empty body", contentType: "application/json", body: ``, wantErr: true},
	}

	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			request := httptest.NewRequest(http.MethodPost, "/", bytes.NewBufferString(test.body))
			if test.contentType != "" {
				request.Header.Set("Content-Type", test.contentType)
			}
			var value payload
			err := decodeJSON(httptest.NewRecorder(), request, &value)
			if test.wantErr && err == nil {
				t.Fatal("expected error")
			}
			if !test.wantErr && err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
		})
	}
}

func TestHasPermission(t *testing.T) {
	t.Parallel()

	permissions := []string{"account.read", "sessions.read"}
	if !hasPermission(permissions, "account.read") {
		t.Fatal("expected permission")
	}
	if hasPermission(permissions, "admin.users.read") {
		t.Fatal("unexpected permission")
	}
}

func TestClientIP(t *testing.T) {
	t.Parallel()

	zero := config.Config{}
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.RemoteAddr = "127.0.0.1:4321"
	if got := clientIP(request, zero); got != "127.0.0.1" {
		t.Fatalf("got %q", got)
	}
	request.RemoteAddr = "not-a-host-port"
	if got := clientIP(request, zero); got != "not-a-host-port" {
		t.Fatalf("got %q", got)
	}
}

// TestClientIPTrustProxy pins the I5 walk: with trust on, the client is the
// first untrusted X-Forwarded-For entry from the right; spoofed entries left
// of an untrusted hop are ignored; malformed entries fall back to the peer.
func TestClientIPTrustProxy(t *testing.T) {
	t.Parallel()

	// Platform proxy is a single trusted host; every hop in the chain to its
	// left is also trusted in the multi-hop cases below via the CIDR.
	trusted := config.Config{TrustProxy: true}
	trusted.TrustedProxies = []netip.Prefix{
		netip.MustParsePrefix("10.0.0.1/32"),
		netip.MustParsePrefix("172.16.0.0/12"),
	}

	tests := []struct {
		name      string
		cfg       config.Config
		remote    string
		forwarded string
		want      string
	}{
		{
			name:      "trust off ignores spoofed header",
			cfg:       config.Config{},
			remote:    "10.0.0.1:5555",
			forwarded: "203.0.113.99",
			want:      "10.0.0.1",
		},
		{
			name:      "trusted peer with trusted proxy hop returns real client",
			cfg:       trusted,
			remote:    "10.0.0.1:5555",
			forwarded: "203.0.113.7, 172.16.2.2",
			want:      "203.0.113.7",
		},
		{
			name:      "untrusted middle hop wins and spoofed left entries are ignored",
			cfg:       trusted,
			remote:    "10.0.0.1:5555",
			forwarded: "198.51.100.1, 203.0.113.7, 172.16.2.2",
			want:      "203.0.113.7",
		},
		{
			name:      "every entry trusted returns leftmost",
			cfg:       trusted,
			remote:    "10.0.0.1:5555",
			forwarded: "172.16.1.1, 172.16.2.2",
			want:      "172.16.1.1",
		},
		{
			name:      "malformed entry falls back to peer",
			cfg:       trusted,
			remote:    "10.0.0.1:5555",
			forwarded: "bogus, 172.16.2.2",
			want:      "10.0.0.1",
		},
		{
			name:      "untrusted peer ignores header entirely",
			cfg:       trusted,
			remote:    "203.0.113.50:5555",
			forwarded: "198.51.100.9",
			want:      "203.0.113.50",
		},
		{
			name:      "no forwarded header returns peer",
			cfg:       trusted,
			remote:    "10.0.0.1:5555",
			forwarded: "",
			want:      "10.0.0.1",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			request := httptest.NewRequest(http.MethodGet, "/", nil)
			request.RemoteAddr = test.remote
			if test.forwarded != "" {
				request.Header.Set("X-Forwarded-For", test.forwarded)
			}
			if got := clientIP(request, test.cfg); got != test.want {
				t.Fatalf("clientIP = %q, want %q", got, test.want)
			}
		})
	}
}

func TestLimiter(t *testing.T) {
	ctx := t.Context()
	p := Policy{time.Second, 2}
	disabled := newLimiter(false)
	for i := 0; i < 100; i++ {
		if disabled.Take(ctx, "key", p).RetryAfter > 0 {
			t.Fatal("disabled limiter")
		}
	}
	l := newLimiter(true)
	now := time.Unix(10, 0)
	l.now = func() time.Time { return now }
	for _, want := range []time.Duration{0, 0, time.Second} {
		if got := l.Take(ctx, "key", p).RetryAfter; got != want {
			t.Fatalf("wait=%v want %v", got, want)
		}
	}
	now = now.Add(250 * time.Millisecond)
	if got := l.Take(ctx, "key", p).RetryAfter; got != 750*time.Millisecond {
		t.Fatal(got)
	}
	for i := 0; i < bucketCap; i++ {
		if l.Take(ctx, strconv.Itoa(i), p).RetryAfter > 0 {
			t.Fatal("unrelated bucket blocked")
		}
	}
	if len(l.entries) != bucketCap || l.entries["key"] != nil {
		t.Fatal("bucket memory not bounded")
	}
}

func TestDynamicRoutesShareIPBudget(t *testing.T) {
	server := &Server{logger: discardLogger(), limiter: newLimiter(true)}
	mux := http.NewServeMux()
	mux.Handle("GET /profiles/{handle}", server.rateLimit(1500*time.Millisecond, 1, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(200) })))
	for i, path := range []string{"/profiles/maya", "/profiles/leo"} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if i == 0 && w.Code != 200 || i == 1 && (w.Code != 429 || w.Header().Get("Retry-After") != "2") {
			t.Fatalf("status %d, headers %v", w.Code, w.Header())
		}
	}
}

func TestCORS(t *testing.T) {
	t.Parallel()

	server := &Server{
		config: config.Config{AppOrigin: "http://app.local"},
		logger: discardLogger(),
	}
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	handler := server.cors(next)

	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.Header.Set("Origin", "http://app.local")
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Header().Get("Access-Control-Expose-Headers") != "Retry-After" {
		t.Fatal("browser cannot read cooldown")
	}
	if recorder.Header().Get("Access-Control-Allow-Origin") != "http://app.local" {
		t.Fatal("missing allow origin")
	}
	if recorder.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatal("missing credentials header")
	}

	request = httptest.NewRequest(http.MethodGet, "/", nil)
	request.Header.Set("Origin", "http://evil.local")
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("unexpected allow origin")
	}

	request = httptest.NewRequest(http.MethodOptions, "/", nil)
	request.Header.Set("Origin", "http://app.local")
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusNoContent {
		t.Fatalf("status = %d", recorder.Code)
	}
	if methods := recorder.Header().Get("Access-Control-Allow-Methods"); !strings.Contains(methods, "PUT") {
		t.Fatalf("preflight does not allow PUT: %q", methods)
	}
}

func TestSecurityHeaders(t *testing.T) {
	t.Parallel()

	server := &Server{logger: discardLogger()}
	handler := server.securityHeaders(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))

	if recorder.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing nosniff")
	}
	if recorder.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatal("missing frame options")
	}
	if recorder.Header().Get("Strict-Transport-Security") != "" {
		t.Fatal("plaintext development should not advertise HSTS")
	}

	secure := &Server{logger: discardLogger(), config: config.Config{CookieSecure: true}}
	secureHandler := secure.securityHeaders(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	secureRecorder := httptest.NewRecorder()
	secureHandler.ServeHTTP(secureRecorder, httptest.NewRequest(http.MethodGet, "/", nil))
	if secureRecorder.Header().Get("Strict-Transport-Security") == "" {
		t.Fatal("an HTTPS deployment should send HSTS")
	}
}

func TestLoginThrottlePerAccount(t *testing.T) {
	t.Parallel()

	server := &Server{logger: discardLogger(), limiter: newLimiter(true)}
	request := httptest.NewRequest("POST", "/v1/auth/login", nil)
	for attempt := 1; attempt <= 10; attempt++ {
		if !server.allowLoginAttempt(httptest.NewRecorder(), request, "user@example.com") {
			t.Fatalf("attempt %d should be allowed", attempt)
		}
	}
	if server.allowLoginAttempt(httptest.NewRecorder(), request, "user@example.com") {
		t.Fatal("the eleventh attempt should be throttled")
	}
	if server.allowLoginAttempt(httptest.NewRecorder(), request, "  User@Example.com ") {
		t.Fatal("throttling should ignore case and surrounding spaces")
	}
	if !server.allowLoginAttempt(httptest.NewRecorder(), request, "other@example.com") {
		t.Fatal("a different account should not be throttled")
	}
	if !server.allowLoginAttempt(httptest.NewRecorder(), request, "") {
		t.Fatal("a missing email is rejected by validation, not by the throttle")
	}
}

func TestWriteError(t *testing.T) {
	t.Parallel()

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	writeError(recorder, request, apperr.NotFound("user_not_found"), discardLogger())

	if recorder.Code != http.StatusNotFound {
		t.Fatalf("status = %d", recorder.Code)
	}
	if recorder.Header().Get("Content-Type") != "application/problem+json; charset=utf-8" {
		t.Fatalf("content type = %q", recorder.Header().Get("Content-Type"))
	}
	var body problemBody
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Code != "user_not_found" || body.Status != http.StatusNotFound {
		t.Fatalf("body = %+v", body)
	}
}

func TestCheckOrigin(t *testing.T) {
	t.Parallel()

	server := &Server{config: config.Config{AppOrigin: "http://app.local"}, logger: discardLogger()}

	request := httptest.NewRequest(http.MethodPost, "/", nil)
	recorder := httptest.NewRecorder()
	if !server.checkOrigin(recorder, request) {
		t.Fatal("missing origin should be allowed")
	}

	request.Header.Set("Origin", "http://app.local")
	if !server.checkOrigin(httptest.NewRecorder(), request) {
		t.Fatal("matching origin should be allowed")
	}

	request.Header.Set("Origin", "http://evil.local")
	recorder = httptest.NewRecorder()
	if server.checkOrigin(recorder, request) {
		t.Fatal("mismatched origin should be rejected")
	}
	if recorder.Code != http.StatusForbidden {
		t.Fatalf("status = %d", recorder.Code)
	}
}

func TestRequestID(t *testing.T) {
	t.Parallel()

	server := &Server{logger: discardLogger()}
	handler := server.withRequestID(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if requestIDFrom(r.Context()) == "" {
			t.Error("request id missing from context")
		}
		w.WriteHeader(http.StatusNoContent)
	}))

	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.Header.Set("X-Request-ID", "known-id")
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Header().Get("X-Request-ID") != "known-id" {
		t.Fatalf("request id = %q", recorder.Header().Get("X-Request-ID"))
	}

	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))
	if recorder.Header().Get("X-Request-ID") == "" {
		t.Fatal("generated request id missing")
	}
}

// TestClientIPEdgePath pins the Railway edge rule: with the opt-in stamped
// on the request, a valid X-Real-IP wins; without it, the header is ignored
// like any other spoofable header; a malformed value falls back to the peer.
func TestClientIPEdgePath(t *testing.T) {
	t.Parallel()

	on := &Server{config: config.Config{RailwayEdgeIP: true}}
	off := &Server{}

	stamp := func(server *Server, request *http.Request) *http.Request {
		ctx := request.Context()
		ctx = contextWithEdge(ctx, server.config.RailwayEdgeIP)
		return request.WithContext(ctx)
	}

	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.RemoteAddr = "10.0.0.1:5555"
	request.Header.Set("X-Real-IP", "203.0.113.7")
	if got := clientIP(stamp(on, request), on.config); got != "203.0.113.7" {
		t.Fatalf("edge on: got %q, want the edge IP", got)
	}
	if got := clientIP(stamp(off, request), off.config); got != "10.0.0.1" {
		t.Fatalf("edge off: got %q, want the peer", got)
	}

	bad := httptest.NewRequest(http.MethodGet, "/", nil)
	bad.RemoteAddr = "10.0.0.1:5555"
	bad.Header.Set("X-Real-IP", "bogus")
	if got := clientIP(stamp(on, bad), on.config); got != "10.0.0.1" {
		t.Fatalf("malformed edge IP: got %q, want the peer", got)
	}
}

func TestRateLimit(t *testing.T) {
	t.Parallel()

	server := &Server{
		logger:  discardLogger(),
		limiter: newLimiter(true),
	}
	handler := server.rateLimit(time.Second, 1, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	request := httptest.NewRequest(http.MethodPost, "/v1/auth/login", nil)
	request.RemoteAddr = "127.0.0.1:1000"

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("first status = %d", recorder.Code)
	}

	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusTooManyRequests {
		t.Fatalf("second status = %d", recorder.Code)
	}
	if recorder.Header().Get("Retry-After") != "1" {
		t.Fatalf("retry-after = %q", recorder.Header().Get("Retry-After"))
	}
}
