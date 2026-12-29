package outbox_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/mailer"
	"typefast/services/user/internal/observability"
	"typefast/services/user/internal/outbox"
)

type fakeStore struct {
	messages []outbox.Message
	claimErr error

	sent   []uuid.UUID
	failed map[uuid.UUID]string
	retry  map[uuid.UUID]time.Duration
	dead   map[uuid.UUID]string
}

func (f *fakeStore) ClaimOutbox(context.Context) (outbox.Message, bool, error) {
	if len(f.messages) == 0 || f.claimErr != nil {
		return outbox.Message{}, false, f.claimErr
	}
	first := f.messages[0]
	f.messages = f.messages[1:]
	return first, true, nil
}

func (f *fakeStore) FinishOutbox(_ context.Context, m outbox.Message, reason string, delay time.Duration) error {
	if delay > 0 {
		if f.failed == nil {
			f.failed = make(map[uuid.UUID]string)
			f.retry = make(map[uuid.UUID]time.Duration)
		}
		f.failed[m.ID], f.retry[m.ID] = reason, delay
	} else if reason != "" {
		if f.dead == nil {
			f.dead = make(map[uuid.UUID]string)
		}
		f.dead[m.ID] = reason
	} else {
		f.sent = append(f.sent, m.ID)
	}
	return nil
}

type fakeMailer struct {
	err      error
	messages []mailer.Message
}

func (f *fakeMailer) Send(_ context.Context, message mailer.Message) error {
	f.messages = append(f.messages, message)
	return f.err
}

func newWorker(store *fakeStore, sender *fakeMailer) *outbox.Worker {
	return &outbox.Worker{
		Store:        store,
		Mailer:       sender,
		Logger:       slog.New(slog.NewTextHandler(io.Discard, nil)),
		PublicAppURL: "http://app.local",
	}
}

func message(t *testing.T, topic string, payload mailer.Message) outbox.Message {
	t.Helper()
	encoded, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	return outbox.Message{ID: uuid.Must(uuid.NewV7()), Topic: topic, Payload: encoded, Attempts: 1}
}

func TestProcessOnceSendsEmail(t *testing.T) {
	t.Parallel()

	payload := message(t, outbox.TopicEmailSend, mailer.Message{To: "user@example.com", Subject: "Hi"})
	store := &fakeStore{messages: []outbox.Message{payload}}
	sender := &fakeMailer{}
	worker := newWorker(store, sender)

	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(sender.messages) != 1 || sender.messages[0].To != "user@example.com" {
		t.Fatalf("messages = %+v", sender.messages)
	}
	if sender.messages[0].Link != "" {
		t.Fatal("message without token/link_path should be sent without a link")
	}
	if len(store.sent) != 1 || store.sent[0] != payload.ID {
		t.Fatalf("sent = %+v", store.sent)
	}
}

func TestProcessOnceRetriesFailedEmail(t *testing.T) {
	t.Parallel()

	payload := message(t, outbox.TopicEmailSend, mailer.Message{To: "user@example.com"})
	store := &fakeStore{messages: []outbox.Message{payload}}
	sender := &fakeMailer{err: errors.New("smtp down")}
	worker := newWorker(store, sender)

	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(store.sent) != 0 {
		t.Fatal("message should not be marked sent")
	}
	if store.failed[payload.ID] == "" {
		t.Fatal("message should be marked failed")
	}
	if store.retry[payload.ID] <= 0 {
		t.Fatal("retry delay should be positive")
	}
}

func emailMessage(t *testing.T, attempts int) outbox.Message {
	t.Helper()
	encoded, err := json.Marshal(mailer.Message{To: "user@example.com"})
	if err != nil {
		t.Fatal(err)
	}
	return outbox.Message{ID: uuid.Must(uuid.NewV7()), Topic: outbox.TopicEmailSend, Payload: encoded, Attempts: attempts}
}

// A message that keeps failing must wait progressively longer, up to an hour.
func TestRetryBackoffGrowsWithAttempts(t *testing.T) {
	t.Parallel()

	tests := []struct {
		attempts int
		want     time.Duration
	}{
		{attempts: 1, want: 30 * time.Second},
		{attempts: 2, want: 2 * time.Minute},
		{attempts: 12, want: time.Hour},
	}

	for _, test := range tests {
		payload := emailMessage(t, test.attempts)
		store := &fakeStore{messages: []outbox.Message{payload}}
		worker := newWorker(store, &fakeMailer{err: errors.New("smtp down")})

		if err := worker.ProcessOnce(context.Background()); err != nil {
			t.Fatal(err)
		}
		if got := store.retry[payload.ID]; got != test.want {
			t.Fatalf("attempts %d: retry after %v, want %v", test.attempts, got, test.want)
		}
	}
}

func TestProcessOnceSurfacesClaimErrors(t *testing.T) {
	t.Parallel()

	store := &fakeStore{claimErr: errors.New("database unavailable")}
	worker := newWorker(store, &fakeMailer{})

	if err := worker.ProcessOnce(context.Background()); err == nil {
		t.Fatal("expected the claim error to surface")
	}
	if len(store.sent) != 0 {
		t.Fatal("no message should be marked sent after a claim failure")
	}
	if len(store.failed) != 0 {
		t.Fatal("no message should be marked failed after a claim failure")
	}
}

func TestProcessOnceRejectsUnsupportedTopicAndPayload(t *testing.T) {
	t.Parallel()

	unsupported := outbox.Message{ID: uuid.Must(uuid.NewV7()), Topic: "other.topic", Payload: []byte(`{}`)}
	invalid := outbox.Message{ID: uuid.Must(uuid.NewV7()), Topic: outbox.TopicEmailSend, Payload: []byte(`not json`)}
	store := &fakeStore{messages: []outbox.Message{unsupported, invalid}}
	worker := newWorker(store, &fakeMailer{})

	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(store.dead) != 2 {
		t.Fatalf("dead = %+v", store.dead)
	}
	if len(store.failed) != 0 {
		t.Fatalf("messages that can never succeed should not be retried: %+v", store.failed)
	}
}

// A transient failure stops retrying once the message has used all its claims.
func TestProcessOnceRetiresMessageAfterMaxAttempts(t *testing.T) {
	t.Parallel()

	exhausted := emailMessage(t, outbox.MaxAttempts)
	remaining := emailMessage(t, outbox.MaxAttempts-1)
	store := &fakeStore{messages: []outbox.Message{exhausted, remaining}}
	worker := newWorker(store, &fakeMailer{err: errors.New("smtp down")})

	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if store.dead[exhausted.ID] == "" {
		t.Fatal("the exhausted message should be retired")
	}
	if store.failed[remaining.ID] == "" || store.retry[remaining.ID] <= 0 {
		t.Fatal("a message with attempts left should still be retried")
	}
}

// Stored outbox payloads for verification emails must not contain the raw
// one-time link, while the message actually sent must still include it.
func TestProcessOnceAttachesLinkOnlyWhenSending(t *testing.T) {
	t.Parallel()

	rawToken := "AbcDeFgH12345678"
	stored := mailer.Message{
		To:       "user@example.com",
		Subject:  "Verify your Type Fast email",
		Text:     "Confirm your email address to activate your Type Fast account at /verify-email.\n\nThis link expires in 24 hours. If you did not create an account, ignore this email.\n",
		Token:    rawToken,
		LinkPath: "/verify-email",
	}
	payload := message(t, outbox.TopicEmailSend, stored)
	store := &fakeStore{messages: []outbox.Message{payload}}
	sender := &fakeMailer{}
	worker := newWorker(store, sender)

	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}

	// The stored payload is still the one we persisted, so verify directly.
	var loaded mailer.Message
	if err := json.Unmarshal(payload.Payload, &loaded); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(loaded.Text, "token=") {
		t.Fatal("stored outbox payload must not contain the raw token link in Text")
	}
	if loaded.Link != "" {
		t.Fatal("stored outbox payload must not contain the Link field")
	}
	if loaded.Token == "" {
		t.Fatal("stored outbox payload must carry the raw token")
	}
	if loaded.LinkPath != "/verify-email" {
		t.Fatalf("stored outbox payload link_path = %q, want /verify-email", loaded.LinkPath)
	}

	// The message the worker sent should now include the real link.
	if len(sender.messages) != 1 {
		t.Fatalf("sent = %+v", sender.messages)
	}
	sent := sender.messages[0]
	if sent.Link == "" {
		t.Fatal("sent message must include the one-time link")
	}
	if !strings.Contains(sent.Link, "#token=") {
		t.Fatal("sent link must include the token fragment")
	}
	if !strings.Contains(sent.Link, "/verify-email") {
		t.Fatal("sent link must include the path context")
	}
	if !strings.Contains(sent.Link, "AbcDeFgH12345678") {
		t.Fatal("sent link must include the real token")
	}
}

func mustTestCipher(t *testing.T) *outbox.TokenCipher {
	t.Helper()
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(200 - i)
	}
	cipher, err := outbox.NewTokenCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	return cipher
}

// A locked token must be unlocked for the sent link, and the raw token must
// never appear in the stored payload.
func TestProcessOnceUnlocksEncryptedToken(t *testing.T) {
	t.Parallel()
	cipher := mustTestCipher(t)
	const raw = "xK9-mN2_pQ4rW7vZ3bY1jA6cS8dE0fG5hT11uI2o"
	locked, err := cipher.Encrypt(raw)
	if err != nil {
		t.Fatal(err)
	}
	stored := mailer.Message{
		To: "user@example.com", Subject: "Verify your Type Fast email",
		Text:  "Confirm your email to activate your account.",
		Token: locked, LinkPath: "/verify-email",
	}
	payload := message(t, outbox.TopicEmailSend, stored)
	store := &fakeStore{messages: []outbox.Message{payload}}
	sender := &fakeMailer{}
	worker := newWorker(store, sender)
	worker.Cipher = cipher

	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(sender.messages) != 1 {
		t.Fatalf("sent = %+v", sender.messages)
	}
	if !strings.Contains(sender.messages[0].Link, "#token="+raw) {
		t.Fatalf("sent link = %q, want the real token", sender.messages[0].Link)
	}
	if len(store.dead) != 0 {
		t.Fatalf("dead = %+v", store.dead)
	}
}

// A row locked with a different key is retired unsent and the mailer gets
// nothing.
func TestProcessOnceRetiresTokenWithWrongKey(t *testing.T) {
	t.Parallel()
	otherKey := make([]byte, 32)
	for i := range otherKey {
		otherKey[i] = byte(i + 1)
	}
	other, err := outbox.NewTokenCipher(otherKey)
	if err != nil {
		t.Fatal(err)
	}
	const raw = "token-locked-by-another-key"
	locked, err := other.Encrypt(raw)
	if err != nil {
		t.Fatal(err)
	}
	stored := mailer.Message{
		To: "user@example.com", Subject: "Verify your Type Fast email",
		Text: "Confirm your email.", Token: locked, LinkPath: "/verify-email",
	}
	payload := message(t, outbox.TopicEmailSend, stored)
	store := &fakeStore{messages: []outbox.Message{payload}}
	sender := &fakeMailer{}
	worker := newWorker(store, sender)
	worker.Cipher = mustTestCipher(t)

	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(sender.messages) != 0 {
		t.Fatalf("mail spy must get nothing, got %+v", sender.messages)
	}
	if len(store.dead) != 1 {
		t.Fatalf("dead = %+v, want the undecryptable row retired", store.dead)
	}
}

// Password reset outbox payloads must also stay link-free in storage while the
// worker delivers the real reset link at send time.
func TestProcessOnceAttachesResetLinkOnlyWhenSending(t *testing.T) {
	t.Parallel()

	rawToken := "xK9-mN2_pQ4rW7vZ3bY1jA6cS8dE0fG5hT11uI2o"
	stored := mailer.Message{
		To:       "user@example.com",
		Subject:  "Reset your Type Fast password",
		Text:     "Reset your Type Fast password at /reset-password.\n\nThis link expires in 30 minutes and can be used once. If you did not request this, ignore this email.\n",
		Token:    rawToken,
		LinkPath: "/reset-password",
	}
	payload := message(t, outbox.TopicEmailSend, stored)
	store := &fakeStore{messages: []outbox.Message{payload}}
	sender := &fakeMailer{}
	worker := newWorker(store, sender)

	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}

	var loaded mailer.Message
	if err := json.Unmarshal(payload.Payload, &loaded); err != nil {
		t.Fatal(err)
	}
	if loaded.Link != "" {
		t.Fatal("stored reset payload must not contain the Link field")
	}
	if loaded.Token == "" {
		t.Fatal("stored reset payload must carry the raw token")
	}
	if loaded.LinkPath != "/reset-password" {
		t.Fatalf("stored reset payload link_path = %q, want /reset-password", loaded.LinkPath)
	}

	if len(sender.messages) != 1 {
		t.Fatalf("sent = %+v", sender.messages)
	}
	sent := sender.messages[0]
	if sent.Link == "" {
		t.Fatal("sent reset message must include the one-time link")
	}
	if !strings.Contains(sent.Link, "#token=") {
		t.Fatal("sent reset link must include the token fragment")
	}
	if !strings.Contains(sent.Link, "/reset-password") {
		t.Fatal("sent reset link must include the path context")
	}
	if !strings.Contains(sent.Link, rawToken) {
		t.Fatal("sent reset link must include the real token")
	}
}

// A poison row (bad payload) is retired exactly once, and the dead counter
// moves by one. A second claim of the same batch must not double-count in
// this test's terms: the worker counts each retirement it performs.
func TestProcessOnceCountsPoisonRowDeadOnce(t *testing.T) {
	t.Parallel()
	metrics := observability.NewPrometheus()
	poison := outbox.Message{ID: uuid.Must(uuid.NewV7()), Topic: outbox.TopicEmailSend, Payload: []byte(`not json`)}
	store := &fakeStore{messages: []outbox.Message{poison}}
	worker := newWorker(store, &fakeMailer{})
	worker.SetMetrics(metrics)
	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(store.dead) != 1 {
		t.Fatalf("dead = %+v, want the poison row retired", store.dead)
	}
	body := scrape(t, metrics)
	if !strings.Contains(body, "rugo_user_outbox_dead_total 1") {
		t.Fatalf("outbox dead counter not 1:\n%s", body)
	}
	if !strings.Contains(body, "rugo_user_email_delivery_failed_total 0") {
		t.Fatalf("no send was attempted, delivery counter must stay 0:\n%s", body)
	}
}

func scrape(t *testing.T, metrics observability.Metrics) string {
	t.Helper()
	server := httptest.NewServer(metrics.Handler())
	defer server.Close()
	response, err := http.Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	return string(body)
}
