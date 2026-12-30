package userint

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/httpapi"
	"typefast/services/user/internal/revocation"
	"typefast/services/user/internal/revocation/bus"
	"typefast/services/user/internal/session"
	"typefast/services/user/internal/storage/cockroach"
	"typefast/services/user/internal/storage/postgres"
)

// A second newHarness would truncate the data our first replica just saved.
// Only share the browser, deployment config, and external stores. Each API
// gets its own pools, service objects, registry, limiter and HTTP listener.
func (h *harness) replica(t *testing.T, redisURL, clientIP string) *harness {
	t.Helper()
	r := *h
	ctx := t.Context()
	var err error
	r.store, err = postgres.NewWithCipher(ctx, databaseURL(), testOutboxCipher)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(r.store.Close)
	r.learning, err = cockroach.New(ctx, os.Getenv("COCKROACH_TEST_URL"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(r.learning.Close)
	r.revocations = revocation.NewRegistry(r.store, r.logger)
	if err := r.revocations.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	r.config.RateLimit = true
	cfg := r.config
	tokens, err := session.NewTokenManager(cfg.JWTPrivateKey, cfg.JWTKeyID, cfg.JWTIssuer, cfg.JWTAudience, cfg.AccessTTL)
	if err != nil {
		t.Fatal(err)
	}
	api := testAPI(cfg, r.logger, r.store, r.learning, r.revocations, tokens, harnessOptions{})
	limiter, err := httpapi.NewSharedLimiter(redisURL, 2, r.logger)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { limiter.Close() })
	api.SetLimiter(limiter)
	routes := api.Routes()
	r.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		req.RemoteAddr = net.JoinHostPort(clientIP, "44321")
		routes.ServeHTTP(w, req)
	}))
	t.Cleanup(r.server.Close)
	return &r
}

func TestReplicaHandoff(t *testing.T) {
	redisURL := os.Getenv("REDIS_TEST_URL")
	if redisURL == "" {
		t.Skip("REDIS_TEST_URL not set")
	}
	h := newHarness(t)
	h.requireLearning(t)
	seedCourse(t, h)
	password := "correct horse battery staple"
	user := h.registerAndVerify(t, "handoff@example.com", password)
	// An isolated client address keeps repeated runs independent without
	// flushing other keys, even when tests share a Redis database.
	address := uuid.New().ID()
	ip := fmt.Sprintf("2001:db8::%x:%x", address>>16, address&0xffff)
	a, b := h.replica(t, redisURL, ip), h.replica(t, redisURL, ip)
	token := a.login(t, user.Email, password).AccessToken
	ok := func(r *harness, method, path string, body any) []byte {
		t.Helper()
		res := r.request(t, method, path, body, token)
		if res.status != http.StatusOK {
			t.Fatalf("%s %s returned %d: %s", method, path, res.status, res.body)
		}
		return res.body
	}
	board := func(r *harness) dailyLeaguePayload {
		t.Helper()
		var data dailyLeaguePayload
		decode(t, ok(r, "GET", "/v1/leagues/daily", nil), &data)
		return data
	}
	ok(b, "GET", "/v1/profile", nil)
	ok(a, "PATCH", "/v1/profile", map[string]any{"handle": "handoff_user", "visibility": "public", "show_on_leaderboard": true})
	if got := board(b); len(got.Entries) != 0 || !got.Me.OptedIn {
		t.Fatalf("initial board: %+v", got)
	}
	completion := map[string]any{"level_key": "c1l1", "stars": 2, "seconds": 26, "wpm": 35, "completion_id": uuid.New().String()}
	loseCompletionResponse(t, a, token, completion)
	if got := board(b); got.Me.Lessons != 1 || got.Me.Rank != 1 || got.Me.XP != 20 || len(got.Entries) != 1 {
		t.Fatalf("board after save: %+v", got)
	}
	var replay struct {
		FirstClear bool `json:"first_clear"`
		XP         int  `json:"xp_awarded"`
	}
	decode(t, ok(b, "POST", "/v1/progress/completions", completion), &replay)
	if replay.FirstClear || replay.XP != 0 {
		t.Fatalf("replay awarded credit: %+v", replay)
	}
	verifySingleAward(t, h, uuid.MustParse(user.ID), uuid.MustParse(completion["completion_id"].(string)))
	if got := board(a); got.Me.Lessons != 1 || got.Me.XP != 20 {
		t.Fatalf("board after replay: %+v", got)
	}
	ok(b, "PATCH", "/v1/profile", map[string]any{"show_on_leaderboard": false})
	if got := board(a); len(got.Entries) != 0 || got.Me.OptedIn || got.Me.Rank != 0 {
		t.Fatalf("board after withdrawal: %+v", got)
	}

	// Malformed requests consume only the route budget. With two local
	// limiters the sixth would still be admitted.
	for i, r := range []*harness{a, b, a, b, a, b} {
		res := r.request(t, "POST", "/v1/auth/register", map[string]string{}, "")
		if i < 5 {
			if res.status < 400 || res.status >= 429 {
				t.Fatalf("registration attempt %d: %d", i+1, res.status)
			}
		} else if wait, err := strconv.Atoi(res.header.Get("Retry-After")); err != nil || wait < 1 || wait > 12 || res.status != 429 {
			t.Fatalf("expected a shared cooldown, got %d and %q", res.status, res.header.Get("Retry-After"))
		}
	}
	testRevocationDelivery(t, a, b, redisURL, uuid.MustParse(user.ID), token)
}

func testRevocationDelivery(t *testing.T, a, b *harness, redisURL string, id uuid.UUID, token string) {
	t.Helper()
	channel := "integration-" + uuid.NewString()
	pub, err := bus.NewRedis(redisURL, channel, a.logger)
	if err != nil {
		t.Fatal(err)
	}
	defer pub.Close()
	sub, err := bus.NewRedis(redisURL, channel, b.logger)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	done := make(chan struct{})
	go func() {
		defer close(done)
		sub.Listen(ctx, b.revocations.Apply, func() {})
	}()
	defer func() {
		cancel()
		sub.Close()
		select {
		case <-done:
		case <-time.After(2 * time.Second):
			t.Error("listener did not stop")
		}
	}()
	a.revocations.SetPublisher(pub)
	// Synchronize with the subscription using an unrelated marker. The actual
	// ban must reach B on its first delivery without a registry refresh.
	marker := uuid.New()
	for !b.revocations.TokenRevoked(marker, time.Now()) {
		a.revocations.Revoke(marker, time.Now())
		select {
		case <-ctx.Done():
			t.Fatal("subscription unavailable")
		case <-time.After(20 * time.Millisecond):
		}
	}
	a.revocations.Revoke(id, time.Now())
	for !b.revocations.TokenRevoked(id, time.Now()) {
		select {
		case <-ctx.Done():
			t.Fatal("ban did not reach peer")
		case <-time.After(10 * time.Millisecond):
		}
	}
	if got := b.request(t, "GET", "/v1/account", nil, token); got.status != 401 {
		t.Fatalf("revoked token returned %d", got.status)
	}
}

func TestReplicaRedisUnavailable(t *testing.T) {
	h := newHarness(t)
	h.requireLearning(t)
	seedCourse(t, h)
	// Use a closed loopback port without touching a running Redis instance.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	ln.Close()
	r := h.replica(t, "redis://"+addr, "192.0.2.71")
	for i := 0; i < 3; i++ {
		got := r.request(t, "POST", "/v1/auth/register", map[string]string{}, "")
		if (i < 2 && (got.status < 400 || got.status >= 429)) || (i == 2 && got.status != 429) {
			t.Fatalf("fallback attempt %d: %d", i+1, got.status)
		}
	}
	password := "correct horse battery staple"
	user := h.registerAndVerify(t, "degraded@example.com", password)
	token := h.login(t, user.Email, password).AccessToken
	got := r.request(t, "POST", "/v1/progress/completions", map[string]any{"level_key": "c1l1", "stars": 2, "seconds": 26, "wpm": 35, "completion_id": uuid.New().String()}, token)
	if got.status != 200 {
		t.Fatalf("save during Redis outage: %d %s", got.status, got.body)
	}
}

// The API writes into a private recorder. Terminate the client socket
// only after the real handler has completed, dropping the entire response.
func loseCompletionResponse(t *testing.T, api *harness, token string, completion any) {
	t.Helper()
	status := make(chan int, 1)
	drop := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		buffer := httptest.NewRecorder()
		api.server.Config.Handler.ServeHTTP(buffer, r)
		status <- buffer.Code
		panic(http.ErrAbortHandler)
	}))
	defer drop.Close()
	payload, err := json.Marshal(completion)
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, drop.URL+"/v1/progress/completions", bytes.NewReader(payload))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Origin", api.config.AppOrigin)
	req.Header.Set("Authorization", bearer(token))
	req.Header.Set("Content-Type", "application/json")
	res, err := drop.Client().Do(req)
	if err == nil {
		res.Body.Close()
		t.Fatal("client received the discarded response")
	}
	select {
	case code := <-status:
		if code != http.StatusOK {
			t.Fatalf("first completion returned %d", code)
		}
	default:
		t.Fatal("connection failed before the handler completed")
	}
}

func verifySingleAward(t *testing.T, h *harness, id, attempt uuid.UUID) {
	t.Helper()
	var attempts, clears, lessons, xp, seconds int
	err := h.lpool.QueryRow(t.Context(), `
		SELECT (SELECT count(*) FROM attempts WHERE user_id=$1 AND completion_id=$2),
			(SELECT sum(clears) FROM level_progress WHERE user_id=$1),
			sum(lessons),sum(xp),sum(seconds) FROM progress_daily WHERE user_id=$1
	`, id, attempt).Scan(&attempts, &clears, &lessons, &xp, &seconds)
	if err != nil {
		t.Fatal(err)
	}
	if attempts != 1 || clears != 1 || lessons != 1 || xp != 20 || seconds != 26 {
		t.Fatalf("after failover: attempts=%d clears=%d lessons=%d xp=%d seconds=%d", attempts, clears, lessons, xp, seconds)
	}
}
