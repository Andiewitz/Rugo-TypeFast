package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"golang.org/x/time/rate"

	"typefast/services/user/internal/account"
	"typefast/services/user/internal/authorization"
	"typefast/services/user/internal/cognito"
	"typefast/services/user/internal/config"
	"typefast/services/user/internal/course"
	"typefast/services/user/internal/league"
	"typefast/services/user/internal/login"
	"typefast/services/user/internal/observability"
	"typefast/services/user/internal/profile"
	"typefast/services/user/internal/progress"
	"typefast/services/user/internal/recovery"
	"typefast/services/user/internal/register"
	"typefast/services/user/internal/revocation"
	"typefast/services/user/internal/session"
	"typefast/services/user/internal/support"
)

type Pinger interface {
	Ping(ctx context.Context) error
}

type Server struct {
	config         config.Config
	logger         *slog.Logger
	pinger         Pinger
	metrics        observability.Metrics
	register       *register.Service
	login          *login.Service
	sessions       *session.Service
	account        *account.Service
	profile        *profile.Service
	progress       *progress.Service
	league         *league.Service
	courses        course.Reader
	recovery       *recovery.Service
	authorization  *authorization.Service
	cognito        *cognito.Service
	supportTickets *support.Service
	tokens         *session.TokenManager
	revocations    *revocation.Registry
	limiter        *Limiter
	loginLimiter   *Limiter
}

func New(
	cfg config.Config,
	logger *slog.Logger,
	pinger Pinger,
	metrics observability.Metrics,
	registerService *register.Service,
	loginService *login.Service,
	sessionService *session.Service,
	accountService *account.Service,
	profileService *profile.Service,
	progressService *progress.Service,
	leagueService *league.Service,
	recoveryService *recovery.Service,
	authorizationService *authorization.Service,
	courseReader course.Reader,
	tokens *session.TokenManager,
	revocations *revocation.Registry,
	cognitoService *cognito.Service,
	supportService *support.Service,
) *Server {
	if metrics == nil {
		metrics = observability.NoopMetrics{}
	}

	return &Server{
		config:         cfg,
		logger:         logger,
		pinger:         pinger,
		metrics:        metrics,
		register:       registerService,
		login:          loginService,
		sessions:       sessionService,
		account:        accountService,
		profile:        profileService,
		progress:       progressService,
		league:         leagueService,
		courses:        courseReader,
		recovery:       recoveryService,
		authorization:  authorizationService,
		cognito:        cognitoService,
		supportTickets: supportService,
		tokens:         tokens,
		revocations:    revocations,
		limiter:        newLimiter(cfg.RateLimit),
		loginLimiter:   newLimiter(cfg.RateLimit),
	}
}

func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /healthz", s.handleHealth)
	mux.HandleFunc("GET /readyz", s.handleReady)

	mux.Handle("POST /v1/auth/register", s.rateLimit(rate.Every(12*time.Second), 5, http.HandlerFunc(s.handleRegister)))
	mux.Handle("POST /v1/auth/email/verify", s.rateLimit(rate.Every(3*time.Second), 10, http.HandlerFunc(s.handleVerifyEmail)))
	mux.Handle("POST /v1/auth/email/resend", s.rateLimit(rate.Every(12*time.Second), 5, http.HandlerFunc(s.handleResendVerification)))
	mux.Handle("POST /v1/auth/login", s.rateLimit(rate.Every(6*time.Second), 10, http.HandlerFunc(s.handleLogin)))
	mux.Handle("POST /v1/auth/refresh", s.rateLimit(rate.Every(time.Second), 30, http.HandlerFunc(s.handleRefresh)))
	mux.Handle("POST /v1/auth/logout", s.requireAuth(http.HandlerFunc(s.handleLogout)))
	mux.Handle("POST /v1/auth/password/forgot", s.rateLimit(rate.Every(12*time.Second), 5, http.HandlerFunc(s.handleForgotPassword)))
	mux.Handle("POST /v1/auth/password/reset", s.rateLimit(rate.Every(6*time.Second), 5, http.HandlerFunc(s.handleResetPassword)))

	// Support tickets are public, rate limited, and emailed to the support inbox
	// through the outbox so a mail failure never loses a ticket silently.
	mux.Handle("POST /v1/support/tickets", s.rateLimit(rate.Every(6*time.Second), 10, http.HandlerFunc(s.handleSupportTicket)))

	// Sign-in through the identity provider. The id token is a credential, so
	// these share the login limiter's shape rather than being unlimited.
	mux.Handle("POST /v1/auth/cognito/session", s.rateLimit(rate.Every(6*time.Second), 10, http.HandlerFunc(s.handleCognitoSession)))
	mux.Handle("POST /v1/auth/cognito/link", s.requireAuth(http.HandlerFunc(s.handleCognitoLink)))

	mux.Handle("GET /v1/account", s.requirePermission(permissionAccountRead, http.HandlerFunc(s.handleGetAccount)))
	mux.Handle("PATCH /v1/account", s.requirePermission(permissionAccountUpdate, http.HandlerFunc(s.handleUpdateAccount)))
	mux.Handle("GET /v1/account/sessions", s.requirePermission(permissionSessionsRead, http.HandlerFunc(s.handleListSessions)))
	mux.Handle("DELETE /v1/account/sessions/{id}", s.requirePermission(permissionSessionsRevoke, http.HandlerFunc(s.handleRevokeSession)))
	mux.Handle("GET /v1/account/events", s.requirePermission(permissionAccountRead, http.HandlerFunc(s.handleAccountEvents)))

	// Progress is its own write path: one upsert per cleared level, limited so a
	// stuck client retrying cannot flood the hottest table.
	mux.Handle("GET /v1/progress", s.requirePermission(permissionProgressRead, http.HandlerFunc(s.handleGetProgress)))
	mux.Handle("POST /v1/progress/completions", s.rateLimit(rate.Every(2*time.Second), 10, s.requirePermission(permissionProgressWrite, http.HandlerFunc(s.handleRecordProgress))))
	mux.Handle("PUT /v1/progress", s.rateLimit(rate.Every(2*time.Second), 5, s.requirePermission(permissionProgressWrite, http.HandlerFunc(s.handleImportProgress))))

	// The daily league is signed in, rate limited like public profiles, and
	// uses the existing progress read permission so issued tokens keep
	// working.
	mux.Handle("GET /v1/leagues/daily", s.rateLimit(rate.Every(200*time.Millisecond), 20, s.requirePermission(permissionProgressRead, http.HandlerFunc(s.handleDailyLeague))))

	// Course content is public and edition-addressed; lesson assembly is the
	// hot read, so it carries its own limiter.
	mux.Handle("GET /v1/courses/current", s.rateLimit(rate.Every(200*time.Millisecond), 20, http.HandlerFunc(s.handleCurrentCourse)))
	mux.Handle("GET /v1/courses/{edition_id}/lessons/{level_key}", s.rateLimit(rate.Every(200*time.Millisecond), 20, http.HandlerFunc(s.handleLesson)))

	// A profile handle is public; the signed-in view and edits are not.
	mux.Handle("GET /v1/profile", s.requirePermission(permissionProfileRead, http.HandlerFunc(s.handleGetProfile)))
	mux.Handle("PATCH /v1/profile", s.requirePermission(permissionProfileWrite, http.HandlerFunc(s.handleUpdateProfile)))
	mux.Handle("GET /v1/profiles/{handle}", s.rateLimit(rate.Every(200*time.Millisecond), 20, http.HandlerFunc(s.handlePublicProfile)))

	mux.Handle("GET /v1/admin/users", s.requirePermission(permissionUsersRead, http.HandlerFunc(s.handleAdminListUsers)))
	mux.Handle("PATCH /v1/admin/users/{id}/status", s.requirePermission(permissionUsersManage, http.HandlerFunc(s.handleAdminSetStatus)))
	mux.Handle("POST /v1/admin/users/{id}/roles", s.requirePermission(permissionRolesManage, http.HandlerFunc(s.handleAdminGrantRole)))
	mux.Handle("DELETE /v1/admin/users/{id}/roles/{role}", s.requirePermission(permissionRolesManage, http.HandlerFunc(s.handleAdminRevokeRole)))
	mux.Handle("GET /v1/admin/roles", s.requirePermission(permissionRolesManage, http.HandlerFunc(s.handleAdminListRoles)))

	mux.Handle("POST /internal/v1/authz/check", s.rateLimit(rate.Every(50*time.Millisecond), 20, http.HandlerFunc(s.handleInternalAuthz)))

	handler := s.withRailwayEdgeIP(s.withRequestID(
		s.recoverer(
			s.logRequests(
				s.cors(
					s.securityHeaders(
						s.limitBody(mux),
					),
				),
			),
		),
	))
	return handler
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleReady(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.pinger.Ping(ctx); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}
