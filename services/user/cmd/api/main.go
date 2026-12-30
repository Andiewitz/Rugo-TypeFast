package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"typefast/services/user/internal/account"
	"typefast/services/user/internal/authorization"
	"typefast/services/user/internal/cognito"
	"typefast/services/user/internal/config"
	"typefast/services/user/internal/course"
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
	"typefast/services/user/internal/retention"
	"typefast/services/user/internal/revocation"
	"typefast/services/user/internal/revocation/bus"
	"typefast/services/user/internal/session"
	"typefast/services/user/internal/storage/cockroach"
	"typefast/services/user/internal/storage/migrations"
	"typefast/services/user/internal/storage/postgres"
)

func main() {
	if err := run(); err != nil {
		slog.Error("api stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	addr := flag.String("addr", "", "listen address (defaults to :$PORT)")
	flag.Parse()

	cfg, err := config.Load()
	if err != nil {
		return err
	}

	logger := observability.NewLogger(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}), "user", observability.Version)
	logger.Info("starting user api", "env", cfg.Env, "role", cfg.Role)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if cfg.Role == config.RoleCourses {
		return runCourses(ctx, cfg, *addr, logger)
	}

	outboxCipher, err := outbox.NewTokenCipher(cfg.OutboxEncryptionKey)
	if err != nil {
		return err
	}
	if cfg.JWTKeyIsRandom {
		logger.Warn("JWT_PRIVATE_KEY is not set; using an ephemeral signing key")
	}
	if cfg.Env == "production" && cfg.InternalToken == "" {
		logger.Warn("INTERNAL_SERVICE_TOKEN is not set; internal authorization checks are disabled")
	}
	if cfg.Env == "production" && cfg.Mailer != "smtp" {
		logger.Warn("MAILER is not smtp; production email will only be logged")
	}
	if cfg.Env == "production" && !cfg.CookieSecure {
		logger.Warn("COOKIE_SECURE is false in production")
	}
	if !cfg.RateLimit {
		logger.Warn("rate limiting is disabled")
	}
	if cfg.TrustProxy {
		logger.Info("trusted proxy handling enabled", "trusted_proxies", len(cfg.TrustedProxies))
	}
	if cfg.Env == "production" && cfg.MetricsAddr == "" {
		logger.Warn("METRICS_ADDR is off; no metrics listener is running")
	}
	if cfg.OutboxKeyIsRandom {
		logger.Warn("OUTBOX_ENCRYPTION_KEY is not set; using an ephemeral outbox key")
	}

	if cfg.AutoMigrate {
		if err := migrations.Up(ctx, cfg.DatabaseURL); err != nil {
			return err
		}
		logger.Info("migrations applied")
	}

	store, err := postgres.NewWithPool(ctx, cfg.DatabaseURL, outboxCipher, cfg.PostgresMaxConns)
	if err != nil {
		return err
	}
	defer store.Close()

	if err := store.Ping(ctx); err != nil {
		return err
	}

	// Progress lives only on the learning database (CockroachDB). Identity
	// (profiles included) stays on PostgreSQL. Without
	// LEARNING_DATABASE_URL the API still boots for identity work, but
	// progress routes answer 503 and course routes answer 404
	// course_unavailable; production startup refuses the empty value.
	var progressStore progress.Store
	var courseReader course.Reader
	var learningStore *cockroach.Store
	if cfg.LearningDatabaseURL != "" {
		if cfg.LearningAutoMigrate {
			if err := cockroach.Up(ctx, cfg.LearningDatabaseURL); err != nil {
				return err
			}
			logger.Info("learning migrations applied")
		}
		learning, err := cockroach.NewWithPool(ctx, cfg.LearningDatabaseURL, cfg.LearningEditionID, cfg.LearningMaxConns)
		if err != nil {
			return err
		}
		defer learning.Close()
		if err := learning.Ping(ctx); err != nil {
			return err
		}
		learningStore = learning
		progressStore = learning
		logger.Info("progress storage uses the learning database", "edition", learning.Edition())
	} else {
		logger.Warn("LEARNING_DATABASE_URL is empty; progress and course routes are unavailable")
	}

	// The counters exist before the first refresh, so a failed load at startup
	// is counted, not only logged.
	metrics := observability.NewPrometheus()
	metrics.SetBuildInfo(observability.Version)
	metrics.ObservePool("identity", store.PoolStats)
	if cfg.MetricsAddr != "" {
		go metrics.SampleOutbox(ctx, store.OutboxCounts)
	}
	if learningStore != nil {
		learningStore.SetReadRecorder(metrics.AddLearningRead)
		learningStore.SetCheckoutRecorder(metrics.StartLearningPhase)
		learningStore.SetRetryRecorder(metrics.SerializationRetry)
		metrics.ObservePool("learning", learningStore.PoolStats)
		cache := course.NewCachedReader(learningStore, metrics.CourseCache)
		cache.SetLoadRecorder(metrics.CourseLoad)
		courseReader = cache
	}

	// Load bans recorded before startup, then keep the snapshot fresh. A failed
	// initial load fails startup rather than serving with unknown revocations.
	revocations := revocation.NewRegistry(store, logger)
	revocations.SetMetrics(metrics)
	if err := revocations.Refresh(ctx); err != nil {
		return err
	}
	go revocations.Run(ctx, cfg.RevocationRefresh)

	// The bus only makes bans travel faster. Storage is still the truth, so a
	// broker that is down delays propagation and nothing else.
	if cfg.RevocationBus == "redis" {
		redisBus, err := bus.NewRedis(cfg.RedisURL, cfg.RevocationChannel, logger)
		if err != nil {
			logger.Warn("revocation bus disabled", "error", err)
		} else {
			defer redisBus.Close()
			redisBus.SetMetrics(metrics)
			revocations.SetPublisher(redisBus)
			go redisBus.Listen(ctx, revocations.Apply, func() {
				if err := revocations.Refresh(ctx); err != nil {
					logger.Warn("revocation reload after bus gap failed", "error", err)
				}
			})
			logger.Info("revocation bus enabled", "channel", cfg.RevocationChannel)
		}
	}

	tokens, err := session.NewTokenManager(cfg.JWTPrivateKey, cfg.JWTKeyID, cfg.JWTIssuer, cfg.JWTAudience, cfg.AccessTTL)
	if err != nil {
		return err
	}

	sessionService := session.NewService(store, tokens, cfg.RefreshTTL, store, logger)
	sessionService.SetMetrics(metrics)

	// Identity-provider sign-in is optional: without a pool the two routes
	// answer cognito_disabled and everything else works exactly as before.
	var cognitoService *cognito.Service
	if cfg.CognitoEnabled() {
		verifier, err := cognito.NewVerifier(cognito.Config{
			Region:     cfg.CognitoRegion,
			UserPoolID: cfg.CognitoUserPoolID,
			ClientID:   cfg.CognitoClientID,
		})
		if err != nil {
			return err
		}
		cognitoService = cognito.NewService(store, verifier, sessionService, store, logger)
		cognitoService.SetMetrics(metrics)
		logger.Info("cognito sign-in enabled", "issuer", verifier.Issuer(), "client_id", cfg.CognitoClientID)
	}

	registerService := register.NewService(store, cfg.PublicAppURL, logger)
	loginService := login.NewService(store, sessionService, store, logger)
	loginService.SetMetrics(metrics)
	accountService := account.NewService(store, logger)
	progressService := progress.NewService(progressStore)
	profileService := profile.NewService(store, progressService)
	leagueService := league.NewService(profileService, progressService)
	leagueService.SetPageRecorder(metrics.LeaguePage)
	recoveryService := recovery.NewService(store, cfg.PublicAppURL, revocations, logger)
	authorizationService := authorization.NewService(store, revocations, logger)

	var sender mailer.Mailer = &mailer.Log{Logger: logger}
	if cfg.Mailer == "smtp" {
		sender = &mailer.SMTP{Addr: cfg.SMTPAddr, From: cfg.MailFrom, TLSMode: cfg.SMTPTLS, Username: cfg.SMTPUsername, Password: cfg.SMTPPassword}
	}

	worker := &outbox.Worker{
		Store:        store,
		Mailer:       sender,
		Logger:       logger,
		Interval:     time.Second,
		PublicAppURL: cfg.PublicAppURL,
		Cipher:       outboxCipher,
		Metrics:      metrics,
	}
	mailDone := make(chan struct{})
	go func() { defer close(mailDone); worker.Run(ctx) }()

	// Expired tokens and sessions are dead the moment they expire, but nothing
	// else ever removes them, so the sweep is what keeps those tables bounded.
	if cfg.RetentionInterval > 0 {
		sweeper := &retention.Sweeper{
			Coordinate:     store.WithSweepLock,
			Store:          store,
			Logger:         logger,
			Interval:       cfg.RetentionInterval,
			OutboxWindow:   cfg.RetentionOutboxWindow,
			AuditRetention: cfg.AuditRetention,
			Metrics:        metrics,
		}
		go sweeper.Run(ctx)
	} else if cfg.Env == "production" {
		logger.Warn("RETENTION_INTERVAL is 0; expired tokens, expired sessions, and delivered outbox rows will accumulate")
	}

	ready := httpapi.Dependencies{store}
	if learningStore != nil {
		ready = append(ready, learningStore)
	}
	server := httpapi.New(
		cfg,
		logger,
		ready,
		metrics,
		registerService,
		loginService,
		sessionService,
		accountService,
		profileService,
		progressService,
		leagueService,
		recoveryService,
		authorizationService,
		courseReader,
		tokens,
		revocations,
		cognitoService,
	)

	return serve(ctx, cfg, *addr, logger, server, metrics, mailDone)
}

func runCourses(ctx context.Context, cfg config.Config, addr string, logger *slog.Logger) error {
	db, err := cockroach.NewWithPool(ctx, cfg.LearningDatabaseURL, cfg.LearningEditionID, cfg.LearningMaxConns)
	if err != nil {
		return err
	}
	defer db.Close()
	metrics := observability.NewPrometheus()
	metrics.SetBuildInfo(observability.Version)
	metrics.ObservePool("learning", db.PoolStats)
	db.SetReadRecorder(metrics.AddLearningRead)
	db.SetCheckoutRecorder(metrics.StartLearningPhase)
	reader := course.NewCachedReader(db, metrics.CourseCache)
	reader.SetLoadRecorder(metrics.CourseLoad)
	// Ensure the read-only role can see this edition before accepting traffic.
	startup, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if _, err := reader.CurrentEdition(startup); err != nil {
		return err
	}
	server := httpapi.NewCourses(cfg, logger, db, metrics, reader)
	return serve(ctx, cfg, addr, logger, server, metrics, nil)
}

func serve(ctx context.Context, cfg config.Config, listenAddr string, logger *slog.Logger, server *httpapi.Server, metrics observability.Metrics, mailDone <-chan struct{}) error {
	if cfg.RateLimit && cfg.RateLimitBackend == "redis" {
		limiter, err := httpapi.NewSharedLimiter(cfg.RedisURL, cfg.ReplicaCount, logger)
		if err != nil {
			return err
		}
		defer limiter.Close()
		server.SetLimiter(limiter)
	}
	if listenAddr == "" {
		listenAddr = ":" + cfg.Port
	}

	type listener struct {
		name   string
		addr   string
		server *http.Server
	}

	listeners := []listener{{
		name: "api",
		addr: listenAddr,
		server: &http.Server{
			Addr:              listenAddr,
			Handler:           server.Routes(),
			ReadHeaderTimeout: 5 * time.Second,
			ReadTimeout:       15 * time.Second,
			WriteTimeout:      30 * time.Second,
			IdleTimeout:       60 * time.Second,
		},
	}}

	// Prometheus scrapes a listener of its own. Keeping metrics off the API port
	// means the internet-facing routes never serve them.
	if cfg.MetricsAddr != "" {
		listeners = append(listeners, listener{
			name: "metrics",
			addr: cfg.MetricsAddr,
			server: &http.Server{
				Addr:              cfg.MetricsAddr,
				Handler:           observability.MetricsHandler(metrics),
				ReadHeaderTimeout: 5 * time.Second,
				ReadTimeout:       10 * time.Second,
				WriteTimeout:      10 * time.Second,
				IdleTimeout:       30 * time.Second,
			},
		})
	}

	errCh := make(chan error, len(listeners))
	for _, l := range listeners {
		go func(l listener) {
			logger.Info("listening", "service", l.name, "addr", l.addr)
			errCh <- l.server.ListenAndServe()
		}(l)
	}

	select {
	case err := <-errCh:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		logger.Info("shutting down")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for _, l := range listeners {
		if err := l.server.Shutdown(shutdownCtx); err != nil {
			return err
		}
	}
	if mailDone == nil {
		return nil
	}
	// Allow a send accepted by SMTP to acknowledge its lease on shutdown.
	select {
	case <-mailDone:
	case <-time.After(40 * time.Second):
		logger.Warn("timed out draining email worker")
	}
	return nil
}
