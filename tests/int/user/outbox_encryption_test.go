package userint

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"

	"typefast/services/user/internal/mailer"
	"typefast/services/user/internal/outbox"
)

// The raw one-time token must not sit in the stored outbox payload: anyone
// with read access to that table would otherwise hold working links. The
// worker still unlocks it and the sent link activates the account.
func TestOutboxPayloadNeverStoresRawToken(t *testing.T) {
	h := newHarness(t)
	const email = "locked@example.com"
	const password = "correct-horse-battery-staple"

	result := h.request(t, "POST", "/v1/auth/register", map[string]string{
		"email": email, "password": password,
	}, "")
	if result.status != 202 {
		t.Fatalf("register status = %d: %s", result.status, result.body)
	}

	raw := tokenFromStoredEmail(t, h.latestEmail(t))
	ctx := context.Background()
	var payloadText string
	if err := h.pool.QueryRow(ctx, `
		SELECT payload::text FROM outbox_events WHERE topic = 'email.send' ORDER BY created_at DESC LIMIT 1
	`).Scan(&payloadText); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(payloadText, raw) {
		t.Fatal("raw token found in stored outbox payload")
	}
	if !strings.Contains(payloadText, outbox.EncryptedTokenPrefix) {
		t.Fatalf("stored payload does not carry a locked token: %s", payloadText)
	}

	// The worker unlocks the token, sends the real link, and the account
	// verifies with that token.
	sent := runWorkerOnce(t, h)[0]
	if !strings.Contains(sent.Link, "#token="+raw) {
		t.Fatalf("sent link = %q, want the real token", sent.Link)
	}
	result = h.request(t, "POST", "/v1/auth/email/verify", map[string]string{"token": raw}, "")
	if result.status != 200 {
		t.Fatalf("verify status = %d: %s", result.status, result.body)
	}
}

// A legacy plain row is delivered once, unchanged.
func TestLegacyPlainOutboxRowIsDeliveredOnce(t *testing.T) {
	h := newHarness(t)
	const raw = "legacy-plain-token-123"
	stored := mailer.Message{
		To: "legacy@example.com", Subject: "Verify your Type Fast email",
		Text: "Confirm your email.", Token: raw, LinkPath: "/verify-email",
	}
	encoded, err := json.Marshal(stored)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.pool.Exec(context.Background(), `
		INSERT INTO outbox_events (id, topic, payload, created_at)
		VALUES ($1, 'email.send', $2::jsonb, now())
	`, uuid.Must(uuid.NewV7()), string(encoded)); err != nil {
		t.Fatal(err)
	}
	sent := runWorkerOnce(t, h)[0]
	if !strings.Contains(sent.Link, "#token="+raw) {
		t.Fatalf("sent link = %q, want the legacy token", sent.Link)
	}
}

// A row locked with a different key is retired unsent; the mailer spy gets
// nothing and the row is marked dead.
func TestWrongKeyOutboxRowIsRetiredUnsent(t *testing.T) {
	h := newHarness(t)
	key, err := outbox.GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	other, err := outbox.NewTokenCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	locked, err := other.Encrypt("token-from-another-key")
	if err != nil {
		t.Fatal(err)
	}
	stored := mailer.Message{
		To: "wrong@example.com", Subject: "Verify your Type Fast email",
		Text: "Confirm your email.", Token: locked, LinkPath: "/verify-email",
	}
	encoded, err := json.Marshal(stored)
	if err != nil {
		t.Fatal(err)
	}
	id := uuid.Must(uuid.NewV7())
	if _, err := h.pool.Exec(context.Background(), `
		INSERT INTO outbox_events (id, topic, payload, created_at)
		VALUES ($1, 'email.send', $2::jsonb, now())
	`, id, string(encoded)); err != nil {
		t.Fatal(err)
	}

	sent := runWorkerOnce(t, h)
	if len(sent) != 0 {
		t.Fatalf("mail spy must get nothing, got %+v", sent)
	}
	var processedAt any
	var reason string
	if err := h.pool.QueryRow(context.Background(), `
		SELECT processed_at, COALESCE(last_error, '')
		FROM outbox_events WHERE id = $1
	`, id).Scan(&processedAt, &reason); err != nil {
		t.Fatal(err)
	}
	if processedAt == nil {
		t.Fatalf("row was not retired: processed_at is null, reason %q", reason)
	}
}

type spyMailer struct{ messages []mailer.Message }

func (s *spyMailer) Send(_ context.Context, message mailer.Message) error {
	s.messages = append(s.messages, message)
	return nil
}

func runWorkerOnce(t *testing.T, h *harness) []mailer.Message {
	t.Helper()
	spy := &spyMailer{}
	worker := &outbox.Worker{
		Store: h.store, Mailer: spy, Logger: h.logger,
		PublicAppURL: h.config.PublicAppURL, Cipher: testOutboxCipher,
	}
	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	return spy.messages
}
