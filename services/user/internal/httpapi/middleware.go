package httpapi

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"runtime/debug"
	"strings"
	"time"

	"github.com/google/uuid"
	"golang.org/x/time/rate"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/config"
	"typefast/services/user/internal/observability"
	"typefast/services/user/internal/session"
)

type contextKey string

const requestIDKey contextKey = "request_id"

func requestIDFrom(ctx context.Context) string {
	if id := observability.RequestIDFrom(ctx); id != "" {
		return id
	}
	value, _ := ctx.Value(requestIDKey).(string)
	return value
}

// loggerFor returns the request-scoped logger: every line it emits carries
// the current request_id. Middleware uses it so request logs and service
// logs share the id the client saw in X-Request-ID.
func (s *Server) loggerFor(ctx context.Context) *slog.Logger {
	return observability.LoggerFor(ctx, s.logger)
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if recovered := recover(); recovered != nil {
				if s.metrics != nil {
					s.metrics.AddPanic()
				}
				s.loggerFor(r.Context()).Error(
					"panic recovered",
					"panic", fmt.Sprint(recovered),
					"stack_trace", string(debug.Stack()),
				)
				writeError(w, r, apperr.New(apperr.KindInternal, "internal_error", ""), s.loggerFor(r.Context()))
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func (s *Server) withRequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestID := strings.TrimSpace(r.Header.Get("X-Request-ID"))
		if requestID == "" || len(requestID) > 128 {
			requestID = uuid.Must(uuid.NewV7()).String()
		}
		w.Header().Set("X-Request-ID", requestID)
		ctx := context.WithValue(r.Context(), requestIDKey, requestID)
		ctx = observability.WithRequestID(ctx, requestID)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
	bytes  int
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusWriter) Write(data []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	n, err := w.ResponseWriter.Write(data)
	w.bytes += n
	return n, err
}

func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		recorder := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(recorder, r)
		status := recorder.status
		if status == 0 {
			status = http.StatusOK
		}
		if s.metrics != nil {
			s.metrics.ObserveHTTP(r.Method, r.URL.Path, status, time.Since(start))
		}
		s.loggerFor(r.Context()).Info("request",
			"method", r.Method,
			"path", r.URL.Path,
			"status", status,
			"bytes", recorder.bytes,
			"duration_ms", time.Since(start).Milliseconds(),
			"ip", clientIP(r, s.config),
		)
	})
}

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		w.Header().Set("Cache-Control", "no-store")
		// COOKIE_SECURE marks a deployment that is served over HTTPS.
		if s.config.CookieSecure {
			w.Header().Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		w.Header().Add("Vary", "Origin")
		if origin != "" && origin == s.config.AppOrigin {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Credentials", "true")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Request-ID")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Max-Age", "600")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) limitBody(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header := r.Header.Get("Authorization")
		if !strings.HasPrefix(header, "Bearer ") {
			writeError(w, r, apperr.Unauthorized("invalid_token"), s.logger)
			return
		}
		token := strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
		claims, err := s.tokens.Parse(token)
		if err != nil {
			writeError(w, r, err, s.logger)
			return
		}

		// A signed token cannot be recalled, so bans are enforced by comparing
		// its issue time against the account's revocation marker.
		if s.revocations != nil {
			if userID, parseErr := uuid.Parse(claims.Subject); parseErr == nil {
				issuedAt := time.Time{}
				if claims.IssuedAt != nil {
					issuedAt = claims.IssuedAt.Time
				}
				if s.revocations.TokenRevoked(userID, issuedAt) {
					writeError(w, r, apperr.New(apperr.KindUnauthorized, "token_revoked", "This session has been revoked."), s.logger)
					return
				}
			}
		}

		next.ServeHTTP(w, r.WithContext(session.WithClaims(r.Context(), claims)))
	})
}

func (s *Server) requirePermission(permission string, next http.Handler) http.Handler {
	return s.requireAuth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, ok := session.ClaimsFromContext(r.Context())
		if !ok || !hasPermission(claims.Permissions, permission) {
			writeError(w, r, apperr.Forbidden("forbidden"), s.logger)
			return
		}
		next.ServeHTTP(w, r)
	}))
}

func hasPermission(permissions []string, required string) bool {
	for _, permission := range permissions {
		if permission == required {
			return true
		}
	}
	return false
}

func (s *Server) checkOrigin(w http.ResponseWriter, r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	if origin != s.config.AppOrigin {
		writeError(w, r, apperr.Forbidden("invalid_origin"), s.logger)
		return false
	}
	return true
}

// RailwayRequestIP is the environment knob that turns on the edge client-IP
// path. Railway's HTTP edge publishes no stable proxy CIDR and overwrites
// X-Real-IP and X-Forwarded-For on every edge request, replacing (not
// appending) caller-supplied values, so the edge path reads X-Real-IP
// directly and never names a proxy range. Requests that skip the edge
// (private networking inside the same environment) can forge that header,
// so this path is off unless the deployment opts in.
const RailwayRequestIP = "RAILWAY_REQUEST_IP"

type railwayEdgeKey struct{}

// edgeIPEnabled reports whether the X-Real-IP edge path is on for this
// request. The server stamps it from config in withRailwayEdgeIP; requests
// built outside the server (tests) default to off.
func edgeIPEnabled(r *http.Request) bool {
	enabled, _ := r.Context().Value(railwayEdgeKey{}).(bool)
	return enabled
}

// withRailwayEdgeIP stamps the config flag onto every request context.
func (s *Server) withRailwayEdgeIP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := contextWithEdge(r.Context(), s.config.RailwayEdgeIP)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// railwayEdgeIP returns the client IP Railway's edge put in X-Real-IP, or
// "" when the opt-in is off or the header is absent or malformed.
func railwayEdgeIP(r *http.Request) string {
	if !edgeIPEnabled(r) {
		return ""
	}
	value := strings.TrimSpace(r.Header.Get("X-Real-IP"))
	if value == "" {
		return ""
	}
	addr, err := netip.ParseAddr(value)
	if err != nil {
		return ""
	}
	return addr.String()
}

// contextWithEdge stamps the edge opt-in on a context. withRailwayEdgeIP
// (the middleware) and tests both use it, so the key lives in one place.
func contextWithEdge(ctx context.Context, enabled bool) context.Context {
	return context.WithValue(ctx, railwayEdgeKey{}, enabled)
}

func clientIP(r *http.Request, cfg config.Config) string {
	remote := remoteAddr(r)
	// Edge path (opt-in): Railway overwrites X-Real-IP on edge traffic, so a
	// valid value there is the client the edge saw. A malformed value falls
	// back to the peer, never to a guess.
	if ip := railwayEdgeIP(r); ip != "" {
		return ip
	}
	if !cfg.TrustProxy {
		return remote
	}
	peer, err := netip.ParseAddr(remote)
	if err != nil || !cfg.IsTrustedProxy(peer) {
		return remote
	}
	forwarded := strings.TrimSpace(r.Header.Get("X-Forwarded-For"))
	if forwarded == "" {
		return remote
	}
	entries := strings.Split(forwarded, ",")
	for i := len(entries) - 1; i >= 0; i-- {
		entry := strings.TrimSpace(entries[i])
		addr, err := netip.ParseAddr(entry)
		if err != nil {
			return remote
		}
		if cfg.IsTrustedProxy(addr) {
			continue
		}
		return addr.String()
	}
	leftmost, err := netip.ParseAddr(strings.TrimSpace(entries[0]))
	if err != nil {
		return remote
	}
	return leftmost.String()
}

func remoteAddr(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (s *Server) rateLimit(limit rate.Limit, burst int, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.limiter.Allow(clientIP(r, s.config)+"|"+r.URL.Path, limit, burst) {
			writeError(w, r, apperr.New(apperr.KindRateLimited, "rate_limited", "Too many requests. Try again later."), s.logger)
			return
		}
		next.ServeHTTP(w, r)
	})
}
