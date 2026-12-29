package outbox

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/mailer"
	"typefast/services/user/internal/observability"
)

const TopicEmailSend = "email.send"

// MaxAttempts is how many claims a message gets before it is retired. Transient
// failures keep retrying with backoff; a row that never succeeds is kept with
// its error for inspection and then removed by the retention sweep.
const MaxAttempts = 24

var ErrLeaseLost = errors.New("outbox lease expired or superseded")

type Message struct {
	ClaimID  uuid.UUID
	ID       uuid.UUID
	Topic    string
	Payload  []byte
	Attempts int
}

type Store interface {
	ClaimOutbox(context.Context) (Message, bool, error)
	// A zero delay completes the row. A nonempty reason records a failure.
	FinishOutbox(ctx context.Context, message Message, reason string, retryAfter time.Duration) error
}

type Worker struct {
	Store    Store
	Mailer   mailer.Mailer
	Logger   *slog.Logger
	Interval time.Duration
	// PublicAppURL is required for email.send messages so the worker can
	// reconstruct the full one-time link at send time. It must be set before
	// Run is called; an empty value produces a link without a scheme or host.
	PublicAppURL string
	// Cipher unlocks a stored token at send time. A nil cipher sends legacy
	// plain tokens unchanged and retires locked tokens it cannot open.
	Cipher *TokenCipher
	// Metrics counts retired messages and failed sends. Nil records nothing;
	// cmd/api attaches the real counters.
	Metrics observability.Metrics
}

// SetCipher sets the token cipher. It exists for wiring that builds the
// worker before the key is loaded.
func (w *Worker) SetCipher(c *TokenCipher) { w.Cipher = c }

// SetMetrics attaches the failure counters. A nil value records nothing.
func (w *Worker) SetMetrics(metrics observability.Metrics) { w.Metrics = metrics }

func (w *Worker) Run(ctx context.Context) {
	interval := w.Interval
	if interval <= 0 {
		interval = time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := w.ProcessOnce(ctx); err != nil {
				w.Logger.Error("outbox processing failed", "error", err)
			}
		}
	}
}

func (w *Worker) ProcessOnce(ctx context.Context) error {
	for range 20 {
		claimCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		message, ok, err := w.Store.ClaimOutbox(claimCtx)
		cancel()
		if err != nil || !ok {
			return err
		}
		if message.Topic != TopicEmailSend {
			w.retire(ctx, message, "unsupported topic")
			continue
		}

		var payload mailer.Message
		if err := json.Unmarshal(message.Payload, &payload); err != nil {
			w.retire(ctx, message, "invalid payload")
			continue
		}

		// The stored payload carries the token (locked since I3, plain in
		// legacy rows) and the link path but never the full one-time link.
		// Unlock and reconstruct the link at send time. A row that cannot be
		// unlocked is retired unsent; it is never sent in the clear.
		send := payload
		plainToken := payload.Token
		if strings.HasPrefix(payload.Token, EncryptedTokenPrefix) {
			if w.Cipher == nil {
				w.retire(ctx, message, "encrypted token with no cipher")
				continue
			}
			unlocked, err := w.Cipher.Decrypt(payload.Token)
			if err != nil {
				w.retire(ctx, message, "cannot decrypt token: "+err.Error())
				continue
			}
			plainToken = unlocked
		}
		if plainToken != "" && payload.LinkPath != "" {
			send.Token = plainToken
			send.Link = w.PublicAppURL + payload.LinkPath + "#token=" + plainToken
		}

		sendCtx, cancel := context.WithTimeout(ctx, 35*time.Second)
		err = w.Mailer.Send(sendCtx, send)
		cancel()
		if err != nil {
			if w.Metrics != nil {
				w.Metrics.AddEmailDeliveryFailed()
			}
			if message.Attempts >= MaxAttempts {
				w.retire(ctx, message, err.Error())
				continue
			}
			retryAfter := time.Duration(message.Attempts*message.Attempts) * 30 * time.Second
			if retryAfter < 30*time.Second {
				retryAfter = 30 * time.Second
			}
			if retryAfter > time.Hour {
				retryAfter = time.Hour
			}
			if err := w.finish(ctx, message, err.Error(), retryAfter); err != nil {
				return err
			}
			w.Logger.Warn("email delivery failed", "outbox_id", message.ID, "error", err)
			continue
		}

		if err := w.finish(ctx, message, "", 0); err != nil {
			return fmt.Errorf("mark outbox sent: %w", err)
		}
	}

	return nil
}

// retire stops retrying a message that can never succeed and keeps its error
// until the retention sweep removes the row.
func (w *Worker) retire(ctx context.Context, message Message, reason string) {
	if err := w.finish(ctx, message, reason, 0); err != nil {
		w.Logger.Error("outbox message could not be retired", "outbox_id", message.ID, "error", err)
		return
	}
	if w.Metrics != nil {
		w.Metrics.AddOutboxDead()
	}
	w.Logger.Warn("outbox message retired", "outbox_id", message.ID, "reason", reason)
}

// Give in-flight SMTP a chance to acknowledge on graceful shutdown.
func (w *Worker) finish(ctx context.Context, m Message, reason string, delay time.Duration) error {
	ack, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	return w.Store.FinishOutbox(ack, m, reason, delay)
}
