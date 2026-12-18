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

	"github.com/google/uuid"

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
	"typefast/services/user/internal/support"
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
	logger.Info("starting user api", "env", cfg.Env, "mailer", cfg.Mailer)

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

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if cfg.AutoMigrate {
		if err := migrations.Up(ctx, cfg.DatabaseURL); err != nil {
			return err
		}
		logger.Info("migrations applied")
	}

	store, err := postgres.NewWithCipher(ctx, cfg.DatabaseURL, outboxCipher)
	if err != nil {
		return err
	}
	defer store.Close()

	// The SMTP password lives in the app_secrets table. The mailer needs it
	// before any mail is queued, so it is fetched once at startup and kept
	// in the process, not in an environment variable or the repository.

	// Progress lives only on the learning database (CockroachDB). Identity
	// (profiles included) stays on PostgreSQL. Without
	// LEARNING_DATABASE_URL the API still boots for identity work, but
	// progress routes answer 503 and course routes answer 404
	// course_unavailable; production startup refuses the empty value.
	var progressStore progress.Store
	var profileProgress profile.ProgressReader = emptyProgress{}
	var courseReader course.Reader
	var learningStore *cockroach.Store
	if cfg.LearningDatabaseURL != "" {
		if cfg.LearningAutoMigrate {
			if err := cockroach.Up(ctx, cfg.LearningDatabaseURL); err != nil {
				return err
			}
			logger.Info("learning migrations applied")
		}
		learning, err := cockroach.NewWithEdition(ctx, cfg.LearningDatabaseURL, cfg.LearningEditionID)
		if err != nil {
			return err
		}
		defer learning.Close()
		if err := learning.Ping(ctx); err != nil {
			return err
		}
		learningStore = learning
		progressStore = learning
		profileProgress = learning
		courseReader = learning
		logger.Info("progress storage uses the learning database", "edition", learning.Edition())
	} else {
		logger.Warn("LEARNING_DATABASE_URL is empty; progress and course routes are unavailable")
	}

	// The counters exist before the first refresh, so a failed load at startup
	// is counted, not only logged.
	metrics := observability.NewPrometheus()
	metrics.SetBuildInfo(observability.Version)
	if learningStore != nil {
		learningStore.SetReadRecorder(metrics.AddLearningRead)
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
	profileService := profile.NewService(store, profileProgress)
	leagueService := league.NewService(profileService, progressService)
	recoveryService := recovery.NewService(store, cfg.PublicAppURL, revocations, logger)
	authorizationService := authorization.NewService(store, revocations, logger)
	supportService := support.NewService(store, cfg.SupportEmail, logger)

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
	go worker.Run(ctx)

	// Expired tokens and sessions are dead the moment they expire, but nothing
	// else ever removes them, so the sweep is what keeps those tables bounded.
	if cfg.RetentionInterval > 0 {
		sweeper := &retention.Sweeper{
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

	server := httpapi.New(
		cfg,
		logger,
		store,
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
		supportService,
	)

	listenAddr := *addr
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
	return nil
}

// emptyProgress is the no-learning-database reader for profile stats: an
// account with no progress rows. Progress writes go through
// progress.NewService(nil), which answers 503.
type emptyProgress struct{}

func (emptyProgress) ProgressLevels(_ context.Context, _ uuid.UUID) ([]progress.Level, error) {
	return nil, nil
}

func (emptyProgress) ProgressTotals(_ context.Context, _ uuid.UUID) (progress.Totals, error) {
	return progress.Totals{}, nil
}

func (emptyProgress) ProgressDailySince(_ context.Context, _ uuid.UUID, _ time.Time) (progress.DailyTotals, error) {
	return progress.DailyTotals{}, nil
}

func (emptyProgress) ProgressLevelsForPublic(ctx context.Context, userID uuid.UUID) ([]progress.Level, error) {
	return emptyProgress{}.ProgressLevels(ctx, userID)
}

func (emptyProgress) ProgressTotalsForPublic(ctx context.Context, userID uuid.UUID) (progress.Totals, error) {
	return emptyProgress{}.ProgressTotals(ctx, userID)
}

func (emptyProgress) ProgressDailySinceForPublic(ctx context.Context, userID uuid.UUID, since time.Time) (progress.DailyTotals, error) {
	return emptyProgress{}.ProgressDailySince(ctx, userID, since)
}
