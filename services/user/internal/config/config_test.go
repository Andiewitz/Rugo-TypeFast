package config_test

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"net/netip"
	"testing"
	"time"

	"typefast/services/user/internal/config"
)

var envKeys = []string{
	"APP_ROLE", "APP_ENV", "PORT", "DATABASE_URL", "APP_ORIGIN", "PUBLIC_APP_URL",
	"JWT_PRIVATE_KEY", "JWT_KEY_ID", "JWT_ISSUER", "JWT_AUDIENCE",
	"ACCESS_TOKEN_TTL", "REFRESH_TOKEN_TTL", "COOKIE_SECURE", "COOKIE_DOMAIN",
	"MAILER", "SMTP_ADDR", "MAIL_FROM", "SMTP_TLS", "SMTP_USERNAME", "SMTP_PASSWORD", "OUTBOX_ENCRYPTION_KEY", "INTERNAL_SERVICE_TOKEN",
	"COGNITO_REGION", "COGNITO_USER_POOL_ID", "COGNITO_CLIENT_ID",
	"POSTGRES_MAX_CONNS", "LEARNING_MAX_CONNS", "RATE_LIMIT_BACKEND", "REPLICA_COUNT", "RATE_LIMIT_ENABLED", "AUTO_MIGRATE", "LOG_LEVEL", "METRICS_ADDR",
	"REVOCATION_BUS", "REDIS_URL", "REVOCATION_CHANNEL",
	"REVOCATION_REFRESH_INTERVAL", "RETENTION_INTERVAL", "RETENTION_OUTBOX_WINDOW", "AUDIT_RETENTION",
	"TRUST_PROXY", "TRUSTED_PROXIES",
	"LEARNING_DATABASE_URL", "LEARNING_EDITION_ID", "LEARNING_AUTO_MIGRATE",
}

func clearEnv(t *testing.T) {
	t.Helper()
	for _, key := range envKeys {
		t.Setenv(key, "")
	}
}

func TestLoadDevelopmentDefaults(t *testing.T) {
	clearEnv(t)

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Env != "development" {
		t.Fatalf("env = %q", cfg.Env)
	}
	if cfg.Port != "3001" {
		t.Fatalf("port = %q", cfg.Port)
	}
	if cfg.DatabaseURL == "" {
		t.Fatal("development database URL is empty")
	}
	if !cfg.JWTKeyIsRandom {
		t.Fatal("expected ephemeral JWT key")
	}
	if len(cfg.JWTPrivateKey) != ed25519.PrivateKeySize {
		t.Fatalf("private key length = %d", len(cfg.JWTPrivateKey))
	}
	if cfg.CookieSecure {
		t.Fatal("development cookies should not require HTTPS by default")
	}
	if cfg.MetricsAddr != "127.0.0.1:9091" {
		t.Fatalf("metrics addr = %q", cfg.MetricsAddr)
	}
	if cfg.RevocationBus != "none" {
		t.Fatalf("revocation bus = %q, want none", cfg.RevocationBus)
	}
	if cfg.RevocationChannel != "rugo:revocations" {
		t.Fatalf("revocation channel = %q", cfg.RevocationChannel)
	}
	if cfg.TrustProxy {
		t.Fatal("proxy trust should be off by default")
	}
	if len(cfg.TrustedProxies) != 0 {
		t.Fatalf("trusted proxies = %v, want empty by default", cfg.TrustedProxies)
	}
}

func TestLoadLearningDatabaseDefaults(t *testing.T) {
	clearEnv(t)

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.LearningDatabaseURL != "" {
		t.Fatalf("learning database = %q, want empty (Postgres progress)", cfg.LearningDatabaseURL)
	}
	if cfg.LearningEditionID != "typing-v4" {
		t.Fatalf("learning edition = %q, want typing-v4", cfg.LearningEditionID)
	}
	if cfg.LearningAutoMigrate {
		t.Fatal("learning auto-migrate should default to false")
	}
}

func TestLoadLearningAutoMigrateNeedsURL(t *testing.T) {
	clearEnv(t)
	t.Setenv("LEARNING_AUTO_MIGRATE", "true")

	if _, err := config.Load(); err == nil {
		t.Fatal("expected an error when LEARNING_AUTO_MIGRATE is true and LEARNING_DATABASE_URL is empty")
	}

	clearEnv(t)
	t.Setenv("LEARNING_AUTO_MIGRATE", "true")
	t.Setenv("LEARNING_DATABASE_URL", "postgres://root@127.0.0.1:26257/defaultdb?sslmode=disable")
	t.Setenv("LEARNING_EDITION_ID", "typing-v5")
	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if cfg.LearningDatabaseURL == "" || !cfg.LearningAutoMigrate || cfg.LearningEditionID != "typing-v5" {
		t.Fatalf("learning config = %+v", cfg)
	}
}

func TestLoadTrustProxyDefaultsOff(t *testing.T) {
	clearEnv(t)

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.TrustProxy {
		t.Fatal("TRUST_PROXY should default to false")
	}
	addr, err := netip.ParseAddr("203.0.113.7")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.IsTrustedProxy(addr) {
		t.Fatal("no proxy is trusted by default")
	}
}

func TestLoadTrustProxyNeedsNamedProxies(t *testing.T) {
	clearEnv(t)
	t.Setenv("TRUST_PROXY", "true")

	if _, err := config.Load(); err == nil {
		t.Fatal("expected an error when TRUST_PROXY is true and TRUSTED_PROXIES is empty")
	}
}

func TestLoadTrustProxyParsesIPsAndCIDRs(t *testing.T) {
	clearEnv(t)
	t.Setenv("TRUST_PROXY", "true")
	t.Setenv("TRUSTED_PROXIES", "10.0.0.1, 172.16.0.0/12")

	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if len(cfg.TrustedProxies) != 2 {
		t.Fatalf("trusted proxies = %v, want 2 entries", cfg.TrustedProxies)
	}
	for _, raw := range []string{"10.0.0.1", "172.16.5.5"} {
		addr := netip.MustParseAddr(raw)
		if !cfg.IsTrustedProxy(addr) {
			t.Fatalf("%s should be trusted", raw)
		}
	}
	if cfg.IsTrustedProxy(netip.MustParseAddr("203.0.113.7")) {
		t.Fatal("203.0.113.7 should not be trusted")
	}
}

func TestLoadRejectsMalformedTrustedProxies(t *testing.T) {
	for _, value := range []string{"not-an-ip", "10.0.0.1/99", "10.0.0.1, bogus"} {
		clearEnv(t)
		t.Setenv("TRUSTED_PROXIES", value)
		if _, err := config.Load(); err == nil {
			t.Fatalf("expected TRUSTED_PROXIES=%q to be rejected", value)
		}
	}
}

func TestLoadRevocationBusNeedsRedisURL(t *testing.T) {
	clearEnv(t)
	t.Setenv("REVOCATION_BUS", "redis")

	if _, err := config.Load(); err == nil {
		t.Fatal("expected an error when the bus is redis and REDIS_URL is empty")
	}

	t.Setenv("REDIS_URL", "redis://localhost:6379/0")
	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if cfg.RevocationBus != "redis" {
		t.Fatalf("revocation bus = %q", cfg.RevocationBus)
	}
}

func TestLoadRejectsUnknownRevocationBus(t *testing.T) {
	clearEnv(t)
	t.Setenv("REVOCATION_BUS", "kafka")

	if _, err := config.Load(); err == nil {
		t.Fatal("expected an error for an unknown bus type")
	}
}

func TestLoadMetricsListenerCanBeDisabled(t *testing.T) {
	clearEnv(t)
	t.Setenv("METRICS_ADDR", "off")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MetricsAddr != "" {
		t.Fatalf("metrics addr = %q", cfg.MetricsAddr)
	}
}

func TestLoadProductionRequiresSecrets(t *testing.T) {
	clearEnv(t)
	t.Setenv("APP_ENV", "production")

	if _, err := config.Load(); err == nil {
		t.Fatal("expected production without database and JWT key to fail")
	}

	t.Setenv("DATABASE_URL", "postgres://example")
	if _, err := config.Load(); err == nil {
		t.Fatal("expected production without JWT key to fail")
	}
}

// The token in .env.example is published, so a deployment that keeps it has a
// shared secret anyone can read.
func TestLoadRejectsDevelopmentInternalTokenInProduction(t *testing.T) {
	clearEnv(t)
	t.Setenv("APP_ENV", "production")
	t.Setenv("INTERNAL_SERVICE_TOKEN", "dev-internal-token-change-me")

	if _, err := config.Load(); err == nil {
		t.Fatal("expected the development internal token to be rejected in production")
	}
}

func TestLoadRejectsPartialSMTPCredentials(t *testing.T) {
	for _, test := range []struct{ name, user, pass string }{
		{name: "username only", user: "u"},
		{name: "password only", pass: "p"},
	} {
		clearEnv(t)
		t.Setenv("SMTP_USERNAME", test.user)
		t.Setenv("SMTP_PASSWORD", test.pass)
		if _, err := config.Load(); err == nil {
			t.Fatalf("%s: expected rejection", test.name)
		}
	}
}

func TestLoadRejectsCleartextSMTPPassword(t *testing.T) {
	clearEnv(t)
	t.Setenv("SMTP_ADDR", "smtp.example.com:587")
	t.Setenv("SMTP_TLS", "none")
	t.Setenv("SMTP_USERNAME", "relay")
	t.Setenv("SMTP_PASSWORD", "secret")
	if _, err := config.Load(); err == nil {
		t.Fatal("expected rejection of a password sent with SMTP_TLS=none to a remote host")
	}
	clearEnv(t)
	t.Setenv("SMTP_ADDR", "127.0.0.1:1025")
	t.Setenv("SMTP_TLS", "none")
	t.Setenv("SMTP_USERNAME", "relay")
	t.Setenv("SMTP_PASSWORD", "secret")
	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("localhost relay should load: %v", err)
	}
	if cfg.SMTPUsername != "relay" {
		t.Fatalf("username = %q", cfg.SMTPUsername)
	}
}

func TestLoadOutboxKeyRules(t *testing.T) {
	clearEnv(t)
	t.Setenv("APP_ENV", "production")
	t.Setenv("DATABASE_URL", "postgres://example")
	t.Setenv("LEARNING_DATABASE_URL", "postgres://root@127.0.0.1:26257/defaultdb?sslmode=disable")
	_, privateKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("JWT_PRIVATE_KEY", base64.StdEncoding.EncodeToString(privateKey.Seed()))
	if _, err := config.Load(); err == nil {
		t.Fatal("production without OUTBOX_ENCRYPTION_KEY must fail")
	}
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 7)
	}
	t.Setenv("OUTBOX_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(key))
	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.OutboxKeyIsRandom {
		t.Fatal("configured key should not be marked random")
	}
	if len(cfg.OutboxEncryptionKey) != 32 {
		t.Fatalf("key length = %d", len(cfg.OutboxEncryptionKey))
	}
	clearEnv(t)
	cfg, err = config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.OutboxKeyIsRandom || len(cfg.OutboxEncryptionKey) != 32 {
		t.Fatalf("dev key: random=%v len=%d", cfg.OutboxKeyIsRandom, len(cfg.OutboxEncryptionKey))
	}
	clearEnv(t)
	t.Setenv("OUTBOX_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 16)))
	if _, err := config.Load(); err == nil {
		t.Fatal("expected a short outbox key to be rejected")
	}
}

func TestLoadDefaultsSMTPToNoneOutsideProduction(t *testing.T) {
	clearEnv(t)

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.SMTPTLS != "none" {
		t.Fatalf("development smtp tls = %q, want none for a local mailpit", cfg.SMTPTLS)
	}
}

func TestLoadRetentionDefaults(t *testing.T) {
	clearEnv(t)

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.RetentionInterval != time.Hour {
		t.Fatalf("retention interval = %s, want 1h", cfg.RetentionInterval)
	}
	if cfg.RetentionOutboxWindow != 7*24*time.Hour {
		t.Fatalf("outbox window = %s, want 168h", cfg.RetentionOutboxWindow)
	}
	if cfg.AuditRetention != 365*24*time.Hour {
		t.Fatalf("audit retention = %s, want 8760h", cfg.AuditRetention)
	}
}

// Zero is the documented way to turn the sweep off, and it must be accepted.
func TestLoadAllowsDisabledRetention(t *testing.T) {
	clearEnv(t)
	t.Setenv("RETENTION_INTERVAL", "0s")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.RetentionInterval != 0 {
		t.Fatalf("retention interval = %s, want 0", cfg.RetentionInterval)
	}
}

// Zero turns only the audit sweep off; a negative value is a mistake and
// stops startup, with the variable named so the operator can find it.
func TestLoadAuditRetentionZeroDisables(t *testing.T) {
	clearEnv(t)
	t.Setenv("AUDIT_RETENTION", "0s")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.AuditRetention != 0 {
		t.Fatalf("audit retention = %s, want 0", cfg.AuditRetention)
	}
}

func TestLoadCognitoIsOptional(t *testing.T) {
	clearEnv(t)

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.CognitoEnabled() {
		t.Fatal("sign-in through a user pool should be off by default")
	}
}

func TestLoadCognitoNeedsEverySetting(t *testing.T) {
	parts := []string{"COGNITO_REGION", "COGNITO_USER_POOL_ID", "COGNITO_CLIENT_ID"}
	for _, key := range parts {
		clearEnv(t)
		t.Setenv(key, "only-one-setting")
		if _, err := config.Load(); err == nil {
			t.Fatalf("expected a partial %s to be rejected", key)
		}
	}

	clearEnv(t)
	t.Setenv("COGNITO_REGION", "eu-west-2")
	t.Setenv("COGNITO_USER_POOL_ID", "eu-west-2_example")
	t.Setenv("COGNITO_CLIENT_ID", "exampleclientid")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.CognitoEnabled() {
		t.Fatal("expected sign-in through a user pool to be enabled")
	}
}

func TestLoadPrivateKey(t *testing.T) {
	clearEnv(t)
	_, privateKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("APP_ENV", "production")
	t.Setenv("DATABASE_URL", "postgres://example")
	t.Setenv("LEARNING_DATABASE_URL", "postgres://root@127.0.0.1:26257/defaultdb?sslmode=disable")
	t.Setenv("JWT_PRIVATE_KEY", base64.StdEncoding.EncodeToString(privateKey.Seed()))
	t.Setenv("OUTBOX_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.JWTKeyIsRandom {
		t.Fatal("expected configured key")
	}
	if !cfg.JWTPrivateKey.Public().(ed25519.PublicKey).Equal(privateKey.Public()) {
		t.Fatal("loaded public key does not match")
	}
	if !cfg.CookieSecure {
		t.Fatal("production cookies should require HTTPS by default")
	}
}

func TestLoadRejectsInvalidSettings(t *testing.T) {
	tests := []struct {
		name  string
		key   string
		value string
	}{
		{name: "invalid access ttl", key: "ACCESS_TOKEN_TTL", value: "soon"},
		{name: "refresh shorter than access", key: "REFRESH_TOKEN_TTL", value: "1m"},
		{name: "invalid mailer", key: "MAILER", value: "carrier-pigeon"},
		{name: "invalid log level", key: "LOG_LEVEL", value: "verbose"},
		{name: "invalid jwt key", key: "JWT_PRIVATE_KEY", value: "not-base64!"},
		{name: "invalid secure cookie flag", key: "COOKIE_SECURE", value: "yes-please"},
		{name: "unknown app env", key: "APP_ENV", value: "staging"},
		{name: "invalid trust proxy flag", key: "TRUST_PROXY", value: "yes-please"},
		{name: "unknown smtp tls mode", key: "SMTP_TLS", value: "maybe"},
		{name: "negative retention interval", key: "RETENTION_INTERVAL", value: "-1h"},
		{name: "negative audit retention", key: "AUDIT_RETENTION", value: "-1h"},
		{name: "zero outbox window", key: "RETENTION_OUTBOX_WINDOW", value: "0s"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			clearEnv(t)
			t.Setenv(test.key, test.value)
			if _, err := config.Load(); err == nil {
				t.Fatal("expected error")
			}
		})
	}
}

func TestSharedLimitConfig(t *testing.T) {
	clearEnv(t)
	t.Setenv("REPLICA_COUNT", "2")
	t.Setenv("JWT_PRIVATE_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	t.Setenv("OUTBOX_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	if _, err := config.Load(); err == nil {
		t.Fatal("replicas with isolated limits")
	}
	t.Setenv("RATE_LIMIT_BACKEND", "redis")
	if _, err := config.Load(); err == nil {
		t.Fatal("missing Redis address")
	}
	t.Setenv("REDIS_URL", "redis://localhost:6379/0")
	if _, err := config.Load(); err != nil {
		t.Fatal(err)
	}
}

func TestReplicaSafety(t *testing.T) {
	clearEnv(t)
	t.Setenv("REPLICA_COUNT", "2")
	t.Setenv("RATE_LIMIT_BACKEND", "redis")
	t.Setenv("REDIS_URL", "redis://localhost")
	if _, err := config.Load(); err == nil {
		t.Fatal("ephemeral keys with replicas")
	}
	t.Setenv("JWT_PRIVATE_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	t.Setenv("OUTBOX_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	t.Setenv("AUTO_MIGRATE", "true")
	if _, err := config.Load(); err == nil {
		t.Fatal("startup migration with replicas")
	}
	t.Setenv("AUTO_MIGRATE", "false")
	t.Setenv("POSTGRES_MAX_CONNS", "0")
	if _, err := config.Load(); err == nil {
		t.Fatal("zero connections")
	}
	t.Setenv("POSTGRES_MAX_CONNS", "3")
	t.Setenv("LEARNING_MAX_CONNS", "7")
	cfg, err := config.Load()
	if err != nil || cfg.PostgresMaxConns != 3 || cfg.LearningMaxConns != 7 {
		t.Fatal("pool limits", err)
	}
}

func TestPublicReaderHasOnlyCourseDependencies(t *testing.T) {
	clearEnv(t)
	t.Setenv("APP_ENV", "production")
	t.Setenv("APP_ROLE", "courses")
	t.Setenv("LEARNING_DATABASE_URL", "postgres://reader@learning/rugo")
	t.Setenv("REPLICA_COUNT", "3")
	t.Setenv("RATE_LIMIT_BACKEND", "redis")
	t.Setenv("REDIS_URL", "redis://coordination")
	t.Setenv("LEARNING_MAX_CONNS", "2")
	t.Setenv("DATABASE_URL", "should-not-load")
	t.Setenv("JWT_PRIVATE_KEY", "should-not-load")
	t.Setenv("SMTP_PASSWORD", "should-not-load")
	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DatabaseURL != "" || cfg.JWTPrivateKey != nil || cfg.OutboxEncryptionKey != nil || cfg.SMTPPassword != "" || cfg.RevocationBus != "" {
		t.Fatal("private configuration reached reader")
	}
	if cfg.Role != config.RoleCourses || !cfg.CookieSecure || !cfg.RateLimit || cfg.ReplicaCount != 3 || cfg.LearningMaxConns != 2 {
		t.Fatal("missing shared HTTP or pool configuration")
	}
	for key, value := range map[string]string{
		"APP_ROLE": "course", "AUTO_MIGRATE": "true", "LEARNING_AUTO_MIGRATE": "true",
		"LEARNING_DATABASE_URL": "", "TRUST_PROXY": "true", "RATE_LIMIT_BACKEND": "local", "REDIS_URL": "", "LEARNING_MAX_CONNS": "0",
	} {
		t.Run(key, func(t *testing.T) {
			t.Setenv(key, value)
			if _, err := config.Load(); err == nil {
				t.Fatal("invalid reader configuration accepted")
			}
		})
	}
}

func TestCoreKeepsProductionRequirements(t *testing.T) {
	clearEnv(t)
	cfg, err := config.Load()
	if err != nil || cfg.Role != config.RoleMonolith {
		t.Fatal("monolith must remain default", err)
	}
	t.Setenv("APP_ENV", "production")
	t.Setenv("APP_ROLE", "core")
	t.Setenv("LEARNING_DATABASE_URL", "postgres://learning/rugo")
	if _, err := config.Load(); err == nil {
		t.Fatal("core accepted missing identity database and keys")
	}
}
