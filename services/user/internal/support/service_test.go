package support

import (
	"context"
	"errors"
	"strings"
	"testing"

	"typefast/services/user/internal/mailer"
)

type fakeStore struct {
	messages []mailer.Message
	err      error
}

func (f *fakeStore) EnqueueEmail(_ context.Context, message mailer.Message) error {
	if f.err != nil {
		return f.err
	}
	f.messages = append(f.messages, message)
	return nil
}

func validTicket() Ticket {
	handle := "alice_1"
	expected := "The timer stops at zero."
	layout := "qwerty"
	return Ticket{
		SchemaVersion: 1,
		ID:            "RUGO-BUG-20261217-ABC123",
		Category:      "bug",
		Title:         "Sprint timer does not stop",
		Description:   "The sprint timer keeps counting after the text ends.",
		Steps:         []string{"Open Practice", "Start sprint", "Finish the text"},
		Expected:      &expected,
		Priority:      "high",
		CreatedAt:     "2026-12-17T23:30:00Z",
		Reporter:      Reporter{SignedIn: true, Handle: &handle},
		Context: Context{
			App:              "Rugo",
			AppVersion:       "1.1.1",
			Page:             "Support",
			Route:            "/",
			Locale:           "en-US",
			UserAgent:        "TestAgent/1.0",
			Viewport:         "1280x720",
			StorageAvailable: true,
			KeyboardLayout:   &layout,
			Progress:         &Progress{Completed: 4, Lessons: 7, BestWPM: 52, XP: 180, Streak: 3, TodayLessons: 2},
		},
		Agent: Agent{
			Kind:         "code-agent",
			Instructions: []string{"Reproduce the bug."},
			Checks:       []string{"A regression test covers the bug."},
		},
	}
}

func TestSubmitQueuesEmailToSupportInbox(t *testing.T) {
	store := &fakeStore{}
	service := NewService(store, "support@example.com", nil)

	ticket := validTicket()
	ticket.Title = "  Sprint timer  "
	if err := service.Submit(context.Background(), ticket); err != nil {
		t.Fatal(err)
	}
	if len(store.messages) != 1 {
		t.Fatalf("messages = %d, want 1", len(store.messages))
	}
	message := store.messages[0]
	if message.To != "support@example.com" {
		t.Fatalf("To = %q", message.To)
	}
	if !strings.Contains(message.Subject, "RUGO-BUG-20261217-ABC123") || !strings.Contains(message.Subject, "Sprint timer") {
		t.Fatalf("Subject = %q", message.Subject)
	}
	for _, want := range []string{"Sprint timer", "The sprint timer keeps counting", "Open Practice", "alice_1", "regression test", "The timer stops at zero."} {
		if !strings.Contains(message.Text, want) {
			t.Fatalf("email body missing %q:\n%s", want, message.Text)
		}
	}
	if message.Token != "" || message.LinkPath != "" || message.Link != "" {
		t.Fatal("support email must not carry one-time link fields")
	}
}

func TestSubmitRejectsInvalidTickets(t *testing.T) {
	tests := []struct {
		name   string
		change func(*Ticket)
	}{
		{"wrong schema", func(t *Ticket) { t.SchemaVersion = 2 }},
		{"bad category", func(t *Ticket) { t.Category = "other" }},
		{"id category mismatch", func(t *Ticket) { t.ID = "RUGO-FEAT-20261217-ABC123" }},
		{"bad id", func(t *Ticket) { t.ID = "ticket-1" }},
		{"short title", func(t *Ticket) { t.Title = "ab" }},
		{"long title", func(t *Ticket) { t.Title = strings.Repeat("t", 121) }},
		{"short description", func(t *Ticket) { t.Description = "short" }},
		{"long description", func(t *Ticket) { t.Description = strings.Repeat("d", 2001) }},
		{"too many steps", func(t *Ticket) { t.Steps = make([]string, 51) }},
		{"long steps", func(t *Ticket) { t.Steps = []string{strings.Repeat("s", 501)} }},
		{"total steps too long", func(t *Ticket) {
			t.Steps = []string{strings.Repeat("s", 500), strings.Repeat("s", 500), strings.Repeat("s", 500), strings.Repeat("s", 1)}
		}},
		{"long expected", func(t *Ticket) { value := strings.Repeat("e", 501); t.Expected = &value }},
		{"bad priority", func(t *Ticket) { t.Priority = "urgent" }},
		{"bad created_at", func(t *Ticket) { t.CreatedAt = "yesterday" }},
		{"long handle", func(t *Ticket) { value := strings.Repeat("h", 65); t.Reporter.Handle = &value }},
		{"long context route", func(t *Ticket) { t.Context.Route = strings.Repeat("r", 257) }},
		{"too many instructions", func(t *Ticket) { t.Agent.Instructions = make([]string, 21) }},
		{"long check", func(t *Ticket) { t.Agent.Checks = []string{strings.Repeat("c", 1001)} }},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			store := &fakeStore{}
			service := NewService(store, "support@example.com", nil)
			ticket := validTicket()
			test.change(&ticket)
			if err := service.Submit(context.Background(), ticket); err == nil {
				t.Fatal("expected validation error")
			}
			if len(store.messages) != 0 {
				t.Fatal("invalid ticket must not queue an email")
			}
		})
	}
}

func TestSubmitFailsWithoutSupportEmailOrStore(t *testing.T) {
	if err := NewService(&fakeStore{}, "", nil).Submit(context.Background(), validTicket()); err == nil {
		t.Fatal("expected error without support email")
	}
	failing := &fakeStore{err: errors.New("db down")}
	if err := NewService(failing, "support@example.com", nil).Submit(context.Background(), validTicket()); err == nil {
		t.Fatal("expected enqueue error")
	}
}
