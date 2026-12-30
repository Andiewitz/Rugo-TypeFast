package config

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"time"
)

// developmentInternalToken is the value published in .env.example and Compose.
// A deployment that keeps it has a shared secret anyone can read.
const developmentInternalToken = "dev-internal-token-change-me"

const (
	RoleMonolith = "monolith"
	RoleCore     = "core"
	RoleCourses  = "courses"
)

type Config struct {
	Role        string
	Env         string
	Port        string
	MetricsAddr string
	DatabaseURL string
	// LearningDatabaseURL is the CockroachDB learning database. Progress,
	// course content, and profile stats read and write it. Required in
	// production; empty in development keeps the API booting for identity
	// work, with progress routes answering 503 (see cmd/api).
	LearningDatabaseURL string
	LearningEditionID   string
	LearningAutoMigrate bool
	PostgresMaxConns    int32
	LearningMaxConns    int32
	AppOrigin           string
	PublicAppURL        string
	JWTPrivateKey       ed25519.PrivateKey
	JWTKeyID            string
	JWTIssuer           string
	JWTAudience         string
	JWTKeyIsRandom      bool
	AccessTTL           time.Duration
	RefreshTTL          time.Duration
	CookieSecure        bool
	CookieDomain        string
	Mailer              string
	SMTPAddr            string
	MailFrom            string
	SMTPTLS             string
	SMTPUsername        string
	SMTPPassword        string
	OutboxEncryptionKey []byte
	OutboxKeyIsRandom   bool
	InternalToken       string
	CognitoRegion       string
	CognitoUserPoolID   string
	CognitoClientID     string
	RateLimit           bool
	RateLimitBackend    string
	ReplicaCount        int
	RevocationBus       string
	RedisURL            string
	RevocationChannel   string
	LogLevel            slog.Level
	AutoMigrate         bool
	TrustProxy          bool
	TrustedProxies      []netip.Prefix
	// RailwayEdgeIP turns on the X-Real-IP edge path (RAILWAY_REQUEST_IP).
	// Railway publishes no stable proxy CIDR, so named-proxy trust cannot
	// cover its edge; this opt-in reads the edge-set header instead.
	RailwayEdgeIP         bool
	RevocationRefresh     time.Duration
	RetentionInterval     time.Duration
	RetentionOutboxWindow time.Duration
	AuditRetention        time.Duration
}

func Load() (Config, error) {
	env := strings.ToLower(getenv("APP_ENV", "development"))
	switch env {
	case "development", "test", "production":
	default:
		return Config{}, fmt.Errorf("APP_ENV must be development, test, or production, got %q", env)
	}

	cfg := Config{
		Role:                getenv("APP_ROLE", RoleMonolith),
		Env:                 env,
		Port:                getenv("PORT", "3001"),
		MetricsAddr:         strings.TrimSpace(getenv("METRICS_ADDR", "127.0.0.1:9091")),
		LearningDatabaseURL: strings.TrimSpace(os.Getenv("LEARNING_DATABASE_URL")),
		LearningEditionID:   getenv("LEARNING_EDITION_ID", "typing-v4"),
		AppOrigin:           strings.TrimRight(getenv("APP_ORIGIN", "http://localhost:5173"), "/"),
	}

	// Metrics get their own listener so the internet-facing port exposes no
	// scrape surface. "off" disables the listener entirely.
	if strings.EqualFold(cfg.MetricsAddr, "off") {
		cfg.MetricsAddr = ""
	}

	if cfg.Role != RoleMonolith && cfg.Role != RoleCore && cfg.Role != RoleCourses {
		return Config{}, errors.New("APP_ROLE must be monolith, core or courses")
	}
	var err error
	secureDefault := env == "production"
	cfg.CookieSecure, err = boolEnv("COOKIE_SECURE", secureDefault)
	if err != nil {
		return Config{}, err
	}
	cfg.RateLimit, err = boolEnv("RATE_LIMIT_ENABLED", true)
	if err != nil {
		return Config{}, err
	}
	cfg.TrustProxy, err = boolEnv("TRUST_PROXY", false)
	if err != nil {
		return Config{}, err
	}
	cfg.RailwayEdgeIP, err = boolEnv("RAILWAY_REQUEST_IP", false)
	if err != nil {
		return Config{}, err
	}
	cfg.TrustedProxies, err = trustedProxies(os.Getenv("TRUSTED_PROXIES"))
	if err != nil {
		return Config{}, err
	}
	if cfg.TrustProxy && len(cfg.TrustedProxies) == 0 {
		return Config{}, errors.New("TRUSTED_PROXIES is required when TRUST_PROXY is true; trusting unnamed proxies trusts everyone")
	}

	cfg.RedisURL = strings.TrimSpace(os.Getenv("REDIS_URL"))
	cfg.ReplicaCount, err = boundedCount("REPLICA_COUNT", 1)
	if err != nil {
		return Config{}, err
	}
	cfg.RateLimitBackend = getenv("RATE_LIMIT_BACKEND", "local")
	switch cfg.RateLimitBackend {
	case "local":
		if cfg.RateLimit && cfg.ReplicaCount > 1 {
			return Config{}, errors.New("multiple replicas require RATE_LIMIT_BACKEND=redis")
		}
	case "redis":
		if cfg.RedisURL == "" {
			return Config{}, errors.New("shared rate limits require REDIS_URL")
		}
	default:
		return Config{}, errors.New("RATE_LIMIT_BACKEND must be local or redis")
	}
	level, err := logLevel(getenv("LOG_LEVEL", "info"))
	if err != nil {
		return Config{}, err
	}
	cfg.LogLevel = level

	crMax, err := boundedCount("LEARNING_MAX_CONNS", 10)
	if err != nil {
		return Config{}, err
	}

	cfg.LearningMaxConns = int32(crMax)
	// A standalone public reader has no identity, worker or migration duties.
	if cfg.Role == RoleCourses {
		if cfg.LearningDatabaseURL == "" {
			return Config{}, errors.New("LEARNING_DATABASE_URL is required for courses")
		}
		for _, key := range []string{"AUTO_MIGRATE", "LEARNING_AUTO_MIGRATE"} {
			enabled, err := boolEnv(key, false)
			if err != nil {
				return Config{}, err
			}
			if enabled {
				return Config{}, errors.New("courses cannot run migrations")
			}
		}
		return cfg, nil
	}

	cfg.DatabaseURL = strings.TrimSpace(os.Getenv("DATABASE_URL"))
	cfg.PublicAppURL = strings.TrimRight(getenv("PUBLIC_APP_URL", "http://localhost:5173"), "/")
	cfg.JWTKeyID = getenv("JWT_KEY_ID", "dev-1")
	cfg.JWTIssuer = getenv("JWT_ISSUER", "rugo-user")
	cfg.JWTAudience = getenv("JWT_AUDIENCE", "rugo-api")
	cfg.CookieDomain = strings.TrimSpace(os.Getenv("COOKIE_DOMAIN"))
	cfg.Mailer = getenv("MAILER", "log")
	cfg.SMTPAddr = getenv("SMTP_ADDR", "localhost:1025")
	cfg.MailFrom = getenv("MAIL_FROM", "no-reply@rugo.local")
	cfg.InternalToken = strings.TrimSpace(os.Getenv("INTERNAL_SERVICE_TOKEN"))
	cfg.CognitoRegion = strings.TrimSpace(os.Getenv("COGNITO_REGION"))
	cfg.CognitoUserPoolID = strings.TrimSpace(os.Getenv("COGNITO_USER_POOL_ID"))
	cfg.CognitoClientID = strings.TrimSpace(os.Getenv("COGNITO_CLIENT_ID"))

	// Sign-in through a user pool needs all three settings; a partial set is
	// almost always a deployment that lost one variable, so it stops startup
	// instead of silently leaving sign-in off.
	cognitoSettings := 0
	for _, value := range []string{cfg.CognitoRegion, cfg.CognitoUserPoolID, cfg.CognitoClientID} {
		if value != "" {
			cognitoSettings++
		}
	}
	if cognitoSettings != 0 && cognitoSettings != 3 {
		return Config{}, errors.New("COGNITO_REGION, COGNITO_USER_POOL_ID, and COGNITO_CLIENT_ID must be set together")
	}

	smtpTLSDefault := "none"
	if env == "production" {
		smtpTLSDefault = "starttls"
	}
	cfg.SMTPTLS = strings.ToLower(strings.TrimSpace(getenv("SMTP_TLS", smtpTLSDefault)))
	switch cfg.SMTPTLS {
	case "none", "opportunistic", "starttls":
	default:
		return Config{}, fmt.Errorf("SMTP_TLS must be none, opportunistic, or starttls, got %q", cfg.SMTPTLS)
	}

	if env == "production" && cfg.InternalToken == developmentInternalToken {
		return Config{}, errors.New("INTERNAL_SERVICE_TOKEN still has the development default; set a unique secret or leave it empty to disable internal authorization")
	}

	if cfg.DatabaseURL == "" {
		if env == "production" {
			return Config{}, errors.New("DATABASE_URL is required")
		}
		cfg.DatabaseURL = "postgres://rugo:rugo_dev_password@localhost:5432/rugo?sslmode=disable"
	}

	learningAutoMigrate, err := boolEnv("LEARNING_AUTO_MIGRATE", false)
	if err != nil {
		return Config{}, err
	}
	cfg.LearningAutoMigrate = learningAutoMigrate
	if cfg.LearningAutoMigrate && cfg.LearningDatabaseURL == "" {
		return Config{}, errors.New("LEARNING_AUTO_MIGRATE needs LEARNING_DATABASE_URL; there is no learning database to migrate")
	}
	if env == "production" && cfg.LearningDatabaseURL == "" {
		return Config{}, errors.New("LEARNING_DATABASE_URL is required in production; progress storage has no PostgreSQL fallback (run cmd/progress-import first, then set it)")
	}

	accessTTL, err := durationEnv("ACCESS_TOKEN_TTL", 15*time.Minute)
	if err != nil {
		return Config{}, err
	}
	cfg.AccessTTL = accessTTL

	refreshTTL, err := durationEnv("REFRESH_TOKEN_TTL", 30*24*time.Hour)
	if err != nil {
		return Config{}, err
	}
	cfg.RefreshTTL = refreshTTL

	if cfg.RefreshTTL <= cfg.AccessTTL {
		return Config{}, errors.New("REFRESH_TOKEN_TTL must be greater than ACCESS_TOKEN_TTL")
	}

	cfg.AutoMigrate, err = boolEnv("AUTO_MIGRATE", false)
	if err != nil {
		return Config{}, err
	}
	// Rate limiting and revocation events can use Redis independently.
	cfg.RevocationBus = strings.ToLower(strings.TrimSpace(getenv("REVOCATION_BUS", "none")))
	cfg.RevocationChannel = getenv("REVOCATION_CHANNEL", "rugo:revocations")
	switch cfg.RevocationBus {
	case "none":
	case "redis":
		if cfg.RedisURL == "" {
			return Config{}, errors.New("REDIS_URL is required when REVOCATION_BUS is redis")
		}
	default:
		return Config{}, fmt.Errorf("REVOCATION_BUS must be none or redis, got %q", cfg.RevocationBus)
	}

	cfg.RevocationRefresh, err = durationEnv("REVOCATION_REFRESH_INTERVAL", 5*time.Second)
	if err != nil {
		return Config{}, err
	}
	if cfg.RevocationRefresh <= 0 {
		return Config{}, errors.New("REVOCATION_REFRESH_INTERVAL must be positive")
	}

	cfg.RetentionInterval, err = durationEnv("RETENTION_INTERVAL", time.Hour)
	if err != nil {
		return Config{}, err
	}
	if cfg.RetentionInterval < 0 {
		return Config{}, errors.New("RETENTION_INTERVAL must not be negative; use 0 to disable the sweep")
	}

	cfg.RetentionOutboxWindow, err = durationEnv("RETENTION_OUTBOX_WINDOW", 7*24*time.Hour)
	if err != nil {
		return Config{}, err
	}
	if cfg.RetentionOutboxWindow <= 0 {
		return Config{}, errors.New("RETENTION_OUTBOX_WINDOW must be positive")
	}

	// The audit table is history, not working storage, so it is kept far
	// longer than the other swept tables: a year by default. 0 turns its
	// sweep off; there is no other way to turn the table's bound off.
	cfg.AuditRetention, err = durationEnv("AUDIT_RETENTION", 365*24*time.Hour)
	if err != nil {
		return Config{}, err
	}
	if cfg.AuditRetention < 0 {
		return Config{}, errors.New("AUDIT_RETENTION must not be negative; use 0 to disable the audit sweep")
	}

	if cfg.Mailer != "log" && cfg.Mailer != "smtp" {
		return Config{}, fmt.Errorf("MAILER must be log or smtp, got %q", cfg.Mailer)
	}

	cfg.SMTPUsername = strings.TrimSpace(os.Getenv("SMTP_USERNAME"))
	cfg.SMTPPassword = strings.TrimSpace(os.Getenv("SMTP_PASSWORD"))
	if (cfg.SMTPUsername == "") != (cfg.SMTPPassword == "") {
		return Config{}, errors.New("SMTP_USERNAME and SMTP_PASSWORD must be set together")
	}
	if cfg.SMTPPassword != "" && cfg.SMTPTLS == "none" && !isLocalhostSMTP(cfg.SMTPAddr) {
		return Config{}, errors.New("SMTP_PASSWORD must not be sent with SMTP_TLS=none outside localhost; use starttls or opportunistic, or a localhost relay in development")
	}

	// The outbox key locks one-time tokens at rest. Production requires it;
	// development generates an ephemeral one and says so at startup, like
	// the JWT key.
	if raw := strings.TrimSpace(os.Getenv("OUTBOX_ENCRYPTION_KEY")); raw != "" {
		decoded, err := decodeBase64(raw)
		if err != nil {
			return Config{}, fmt.Errorf("OUTBOX_ENCRYPTION_KEY: %w", err)
		}
		if len(decoded) != 32 {
			return Config{}, fmt.Errorf("OUTBOX_ENCRYPTION_KEY must decode to 32 bytes, got %d", len(decoded))
		}
		cfg.OutboxEncryptionKey = decoded
	} else if env == "production" {
		return Config{}, errors.New("OUTBOX_ENCRYPTION_KEY is required in production")
	} else {
		key := make([]byte, 32)
		if _, err := rand.Read(key); err != nil {
			return Config{}, err
		}
		cfg.OutboxEncryptionKey = key
		cfg.OutboxKeyIsRandom = true
	}

	cfg.JWTPrivateKey, cfg.JWTKeyIsRandom, err = loadPrivateKey(cfg.Env, os.Getenv("JWT_PRIVATE_KEY"))
	if err != nil {
		return Config{}, err
	}

	if cfg.ReplicaCount > 1 {
		if cfg.JWTKeyIsRandom || cfg.OutboxKeyIsRandom {
			return Config{}, errors.New("replicas require shared JWT_PRIVATE_KEY and OUTBOX_ENCRYPTION_KEY")
		}
		if cfg.AutoMigrate || cfg.LearningAutoMigrate {
			return Config{}, errors.New("run migrations once before starting replicas")
		}
	}
	pgMax, err := boundedCount("POSTGRES_MAX_CONNS", 10)
	if err != nil {
		return Config{}, err
	}
	cfg.PostgresMaxConns = int32(pgMax)
	return cfg, nil
}

// CognitoEnabled reports whether identity tokens can be verified. Sign-in
// through a user pool is off unless the pool and app client are configured.
func (c Config) CognitoEnabled() bool {
	return c.CognitoRegion != "" && c.CognitoUserPoolID != "" && c.CognitoClientID != ""
}

// isLocalhostSMTP reports whether addr points at this machine. A password
// over clear text is tolerated only there, in development.
func isLocalhostSMTP(addr string) bool {
	value := strings.TrimSpace(addr)
	if value == "" {
		return false
	}
	host := value
	if i := strings.LastIndex(value, ":"); i > 0 {
		host = value[:i]
	}
	host = strings.Trim(host, "[]")
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

// IsTrustedProxy reports whether addr is a proxy the deployment named in
// TRUSTED_PROXIES. It is only consulted when TrustProxy is true.
func (c Config) IsTrustedProxy(addr netip.Addr) bool {
	for _, prefix := range c.TrustedProxies {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

// trustedProxies parses the TRUSTED_PROXIES list: comma-separated IPs (one
// host each) or CIDRs. A malformed entry fails startup rather than being
// silently dropped, because a dropped entry can turn into a spoofable hop.
func trustedProxies(value string) ([]netip.Prefix, error) {
	var proxies []netip.Prefix
	for _, entry := range strings.Split(value, ",") {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if strings.Contains(entry, "/") {
			prefix, err := netip.ParsePrefix(entry)
			if err != nil {
				return nil, fmt.Errorf("TRUSTED_PROXIES: %w", err)
			}
			proxies = append(proxies, prefix.Masked())
			continue
		}
		addr, err := netip.ParseAddr(entry)
		if err != nil {
			return nil, fmt.Errorf("TRUSTED_PROXIES: %w", err)
		}
		proxies = append(proxies, netip.PrefixFrom(addr, addr.BitLen()))
	}
	return proxies, nil
}

func getenv(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func boundedCount(name string, fallback int) (int, error) {
	n, err := strconv.Atoi(getenv(name, strconv.Itoa(fallback)))
	if err != nil || n < 1 || n > 1000 {
		return 0, fmt.Errorf("%s must be between 1 and 1000", name)
	}
	return n, nil
}

func durationEnv(key string, fallback time.Duration) (time.Duration, error) {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback, nil
	}
	parsed, err := time.ParseDuration(value)
	if err != nil {
		return 0, fmt.Errorf("%s: %w", key, err)
	}
	return parsed, nil
}

func boolEnv(key string, fallback bool) (bool, error) {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.ParseBool(value)
	if err != nil {
		return false, fmt.Errorf("%s: %w", key, err)
	}
	return parsed, nil
}

func logLevel(value string) (slog.Level, error) {
	switch strings.ToLower(value) {
	case "debug":
		return slog.LevelDebug, nil
	case "info":
		return slog.LevelInfo, nil
	case "warn":
		return slog.LevelWarn, nil
	case "error":
		return slog.LevelError, nil
	default:
		return 0, fmt.Errorf("unknown LOG_LEVEL %q", value)
	}
}

func loadPrivateKey(env, value string) (ed25519.PrivateKey, bool, error) {
	if strings.TrimSpace(value) == "" {
		if env == "production" {
			return nil, false, errors.New("JWT_PRIVATE_KEY is required in production")
		}
		_, privateKey, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return nil, false, err
		}
		return privateKey, true, nil
	}

	decoded, err := decodeBase64(strings.TrimSpace(value))
	if err != nil {
		return nil, false, fmt.Errorf("JWT_PRIVATE_KEY: %w", err)
	}

	switch len(decoded) {
	case ed25519.SeedSize:
		return ed25519.NewKeyFromSeed(decoded), false, nil
	case ed25519.PrivateKeySize:
		return ed25519.PrivateKey(decoded), false, nil
	default:
		return nil, false, fmt.Errorf("JWT_PRIVATE_KEY must decode to %d-byte seed or %d-byte key", ed25519.SeedSize, ed25519.PrivateKeySize)
	}
}

func decodeBase64(value string) ([]byte, error) {
	encodings := []*base64.Encoding{
		base64.StdEncoding,
		base64.RawStdEncoding,
		base64.URLEncoding,
		base64.RawURLEncoding,
	}
	var lastErr error
	for _, encoding := range encodings {
		decoded, err := encoding.DecodeString(value)
		if err == nil {
			return decoded, nil
		}
		lastErr = err
	}
	return nil, lastErr
}
