package httpapi

import (
	"crypto/ed25519"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/google/uuid"

	"typefast/services/user/internal/session"
)

// Exercise the actual permission and limit chain with a fixed Redis clock.
// Distinct signed subjects share an address and alternate between replicas.
type classroom struct {
	routes [2]http.Handler
	tokens *session.TokenManager
	db     *miniredis.Miniredis
	now    time.Time
}

func newClassroom(t *testing.T, replicas int) *classroom {
	t.Helper()
	_, private, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	tokens, err := session.NewTokenManager(private, "test", "test", "test", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	c := &classroom{tokens: tokens, db: miniredis.RunT(t), now: time.Now()}
	c.db.SetTime(c.now)
	for i := range c.routes {
		l, err := NewSharedLimiter("redis://"+c.db.Addr(), replicas, discardLogger())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { l.Close() })
		l.now = func() time.Time { return c.now }
		l.fallback.(*localLimiter).now = l.now
		s := &Server{tokens: tokens, logger: discardLogger(), limiter: l}
		mux := http.NewServeMux()
		ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
		mux.Handle("POST /v1/progress/completions", s.completionRoute(ok))
		mux.Handle("GET /v1/leagues/daily", s.leagueRoute(ok))
		c.routes[i] = mux
	}
	return c
}

func (c *classroom) token(t *testing.T, permissions ...string) string {
	t.Helper()
	token, _, err := c.tokens.Issue(uuid.New(), uuid.New(), nil, permissions)
	if err != nil {
		t.Fatal(err)
	}
	return token
}

func (c *classroom) request(t *testing.T, i int, token string, league bool, want int) {
	t.Helper()
	method, path := "POST", "/v1/progress/completions"
	if league {
		method, path = "GET", "/v1/leagues/daily?view=standing"
	}
	req := httptest.NewRequest(method, path, nil)
	req.RemoteAddr = "192.0.2.1:8012"
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	c.routes[i%2].ServeHTTP(rec, req)
	if rec.Code != want || (want == 429 && rec.Header().Get("Retry-After") == "") {
		t.Fatalf("request %d to %s: status %d, want %d, retry %q", i, path, rec.Code, want, rec.Header().Get("Retry-After"))
	}
}

func TestClassroomAllowsThirtySavesAndStandings(t *testing.T) {
	c := newClassroom(t, 2)
	for i := range 30 {
		token := c.token(t, permissionProgressWrite, permissionProgressRead)
		c.request(t, i, token, false, 204)
		c.request(t, i+1, token, true, 204)
	}
}

func TestClassroomRetainsAccountBudget(t *testing.T) {
	c := newClassroom(t, 2)
	token := c.token(t, permissionProgressWrite)
	for i := range 10 {
		c.request(t, i, token, false, 204)
	}
	c.request(t, 10, token, false, 429)
	c.request(t, 11, c.token(t, permissionProgressWrite), false, 204)
	c.db.SetTime(c.now.Add(2 * time.Second))
	c.request(t, 12, token, false, 204)
}

func TestOnlyAuthorizedWritesConsumeClassroomBudget(t *testing.T) {
	c := newClassroom(t, 2)
	for i := range 15 {
		c.request(t, i, "malformed", false, 401)
	}
	c.request(t, 15, c.token(t, permissionProgressRead), false, 403)
	for i := range 40 {
		c.request(t, i, c.token(t, permissionProgressWrite), false, 204)
	}
	c.request(t, 40, c.token(t, permissionProgressWrite), false, 429)
	c.db.SetTime(c.now.Add(500 * time.Millisecond))
	c.request(t, 41, c.token(t, permissionProgressWrite), false, 204)
}

func TestClassroomIngressStillBoundsInvalidRequests(t *testing.T) {
	c := newClassroom(t, 2)
	for i := range 80 {
		c.request(t, i, "malformed", false, 401)
	}
	c.request(t, 80, "malformed", false, 429)
}

func TestClassroomDegradedBudgetsArePerInstance(t *testing.T) {
	c := newClassroom(t, 7)
	c.db.Close()
	// The rollout divisor of seven leaves one local account token and
	// five verified saves per address on each process.
	token := c.token(t, permissionProgressWrite)
	c.request(t, 0, token, false, 204)
	c.request(t, 0, token, false, 429)
	for range 4 {
		c.request(t, 0, c.token(t, permissionProgressWrite), false, 204)
	}
	c.request(t, 0, c.token(t, permissionProgressWrite), false, 429)
	c.request(t, 1, c.token(t, permissionProgressWrite), false, 204)
}
