package httpapi

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"typefast/services/user/internal/config"
	"typefast/services/user/internal/mailer"
	"typefast/services/user/internal/support"
)

type supportMailStore struct {
	messages []mailer.Message
}

func (s *supportMailStore) EnqueueEmail(_ context.Context, message mailer.Message) error {
	s.messages = append(s.messages, message)
	return nil
}

func supportTicketBody(title string) string {
	return `{
		"schema_version": 1,
		"id": "RUGO-BUG-20261217-ABC123",
		"category": "bug",
		"title": "` + title + `",
		"description": "The sprint timer keeps counting after the text ends.",
		"steps": ["Open Practice", "Start sprint"],
		"expected": "The timer stops at zero.",
		"priority": "high",
		"created_at": "2026-12-17T23:30:00Z",
		"reporter": {"signed_in": false, "handle": null},
		"context": {
			"app": "Rugo",
			"app_version": "1.1.1",
			"page": "Support",
			"route": "/",
			"locale": "en-US",
			"user_agent": "TestAgent/1.0",
			"viewport": "1280x720",
			"storage_available": true,
			"keyboard_layout": null,
			"progress": null
		},
		"agent": {"kind": "code-agent", "instructions": [], "checks": []}
	}`
}

func TestSupportTicketRouteQueuesEmail(t *testing.T) {
	store := &supportMailStore{}
	server := &Server{
		config:         config.Config{AppOrigin: "http://app.local"},
		logger:         discardLogger(),
		limiter:        newLimiter(false),
		supportTickets: support.NewService(store, "galletoandre94@gmail.com", nil),
	}

	request := httptest.NewRequest(http.MethodPost, "/v1/support/tickets", bytes.NewBufferString(supportTicketBody("Sprint timer bug")))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Origin", "http://app.local")
	recorder := httptest.NewRecorder()
	server.Routes().ServeHTTP(recorder, request)

	if recorder.Code != http.StatusAccepted {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	if !strings.Contains(recorder.Body.String(), `"status":"accepted"`) {
		t.Fatalf("body = %s", recorder.Body.String())
	}
	if len(store.messages) != 1 {
		t.Fatalf("messages = %d, want 1", len(store.messages))
	}
	if store.messages[0].To != "galletoandre94@gmail.com" {
		t.Fatalf("support inbox = %q", store.messages[0].To)
	}
	if !strings.Contains(store.messages[0].Text, "Sprint timer bug") {
		t.Fatalf("email missing ticket title:\n%s", store.messages[0].Text)
	}
}

func TestSupportTicketRouteRejectsBadOriginAndInvalidTicket(t *testing.T) {
	store := &supportMailStore{}
	server := &Server{
		config:         config.Config{AppOrigin: "http://app.local"},
		logger:         discardLogger(),
		limiter:        newLimiter(false),
		supportTickets: support.NewService(store, "galletoandre94@gmail.com", nil),
	}

	badOrigin := httptest.NewRequest(http.MethodPost, "/v1/support/tickets", bytes.NewBufferString(supportTicketBody("Sprint timer bug")))
	badOrigin.Header.Set("Content-Type", "application/json")
	badOrigin.Header.Set("Origin", "http://evil.local")
	recorder := httptest.NewRecorder()
	server.Routes().ServeHTTP(recorder, badOrigin)
	if recorder.Code != http.StatusForbidden {
		t.Fatalf("bad origin status = %d", recorder.Code)
	}

	badTicket := httptest.NewRequest(http.MethodPost, "/v1/support/tickets", bytes.NewBufferString(supportTicketBody("ab")))
	badTicket.Header.Set("Content-Type", "application/json")
	recorder = httptest.NewRecorder()
	server.Routes().ServeHTTP(recorder, badTicket)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("invalid ticket status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	if len(store.messages) != 0 {
		t.Fatalf("invalid requests queued %d messages", len(store.messages))
	}
}
