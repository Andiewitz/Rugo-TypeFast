package support

import (
	"context"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"time"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/mailer"
)

const (
	// SchemaVersion is the support ticket JSON schema the Support page exports.
	SchemaVersion = 1
	// DefaultSupportEmail is the inbox that receives support tickets unless
	// SUPPORT_EMAIL overrides it.
	DefaultSupportEmail = "galletoandre94@gmail.com"
)

var ticketIDPattern = regexp.MustCompile(`^RUGO-(BUG|FEAT|ACCT)-[0-9]{8}-[A-Z0-9]{6}$`)

var categoryPrefixes = map[string]string{
	"bug":     "BUG",
	"feature": "FEAT",
	"account": "ACCT",
}

var categoryLabels = map[string]string{
	"bug":     "Bug",
	"feature": "Feature request",
	"account": "Account issue",
}

type Progress struct {
	Completed    int `json:"completed"`
	Lessons      int `json:"lessons"`
	BestWPM      int `json:"best_wpm"`
	XP           int `json:"xp"`
	Streak       int `json:"streak"`
	TodayLessons int `json:"today_lessons"`
}

type Context struct {
	App              string    `json:"app"`
	AppVersion       string    `json:"app_version"`
	Page             string    `json:"page"`
	Route            string    `json:"route"`
	Locale           string    `json:"locale"`
	UserAgent        string    `json:"user_agent"`
	Viewport         string    `json:"viewport"`
	StorageAvailable bool      `json:"storage_available"`
	KeyboardLayout   *string   `json:"keyboard_layout"`
	Progress         *Progress `json:"progress"`
}

type Reporter struct {
	SignedIn bool    `json:"signed_in"`
	Handle   *string `json:"handle"`
}

type Agent struct {
	Kind         string   `json:"kind"`
	Instructions []string `json:"instructions"`
	Checks       []string `json:"checks"`
}

// Ticket is the Support page JSON ticket shape that the API accepts and emails
// to the support inbox.
type Ticket struct {
	SchemaVersion int      `json:"schema_version"`
	ID            string   `json:"id"`
	Category      string   `json:"category"`
	Title         string   `json:"title"`
	Description   string   `json:"description"`
	Steps         []string `json:"steps"`
	Expected      *string  `json:"expected"`
	Priority      string   `json:"priority"`
	CreatedAt     string   `json:"created_at"`
	Reporter      Reporter `json:"reporter"`
	Context       Context  `json:"context"`
	Agent         Agent    `json:"agent"`
}

type Store interface {
	EnqueueEmail(ctx context.Context, message mailer.Message) error
}

type Service struct {
	store        Store
	supportEmail string
	logger       *slog.Logger
}

func NewService(store Store, supportEmail string, logger *slog.Logger) *Service {
	return &Service{
		store:        store,
		supportEmail: strings.TrimSpace(supportEmail),
		logger:       logger,
	}
}

// Submit validates a ticket and queues an email to the support inbox. It does
// not store the ticket anywhere else.
func (s *Service) Submit(ctx context.Context, ticket Ticket) error {
	normalized, err := validate(ticket)
	if err != nil {
		return err
	}
	if s.supportEmail == "" {
		return apperr.Unavailable("support_email_unavailable")
	}
	if s.store == nil {
		return fmt.Errorf("support store is not configured")
	}

	message := mailer.Message{
		To:      s.supportEmail,
		Subject: supportSubject(normalized),
		Text:    supportBody(normalized),
	}
	if err := s.store.EnqueueEmail(ctx, message); err != nil {
		return fmt.Errorf("enqueue support email: %w", err)
	}
	if s.logger != nil {
		s.logger.Info("support ticket queued", "ticket_id", normalized.ID, "category", normalized.Category, "priority", normalized.Priority)
	}
	return nil
}

func validate(ticket Ticket) (Ticket, error) {
	if ticket.SchemaVersion != SchemaVersion {
		return Ticket{}, apperr.Invalid("schema_version must be 1.")
	}
	category := strings.ToLower(strings.TrimSpace(ticket.Category))
	prefix, ok := categoryPrefixes[category]
	if !ok {
		return Ticket{}, apperr.Invalid("category must be bug, feature, or account.")
	}
	id := strings.TrimSpace(ticket.ID)
	if len(id) > 64 || !ticketIDPattern.MatchString(id) {
		return Ticket{}, apperr.Invalid("id must be a Rugo ticket id.")
	}
	if !strings.HasPrefix(id, "RUGO-"+prefix+"-") {
		return Ticket{}, apperr.Invalid("id does not match the ticket category.")
	}

	title := strings.TrimSpace(ticket.Title)
	if len(title) < 3 || len(title) > 120 {
		return Ticket{}, apperr.Invalid("title must be between 3 and 120 characters.")
	}
	description := strings.TrimSpace(ticket.Description)
	if len(description) < 10 || len(description) > 2000 {
		return Ticket{}, apperr.Invalid("description must be between 10 and 2000 characters.")
	}

	if len(ticket.Steps) > 50 {
		return Ticket{}, apperr.Invalid("steps must contain at most 50 lines.")
	}
	steps := make([]string, 0, len(ticket.Steps))
	totalSteps := 0
	for _, raw := range ticket.Steps {
		step := strings.TrimSpace(raw)
		if step == "" {
			continue
		}
		if len(step) > 500 {
			return Ticket{}, apperr.Invalid("each step must contain at most 500 characters.")
		}
		totalSteps += len(step)
		steps = append(steps, step)
	}
	if totalSteps > 1500 {
		return Ticket{}, apperr.Invalid("steps must contain at most 1500 characters.")
	}

	var expected *string
	if ticket.Expected != nil {
		value := strings.TrimSpace(*ticket.Expected)
		if len(value) > 500 {
			return Ticket{}, apperr.Invalid("expected behavior must contain at most 500 characters.")
		}
		if value != "" {
			expected = &value
		}
	}

	priority := strings.ToLower(strings.TrimSpace(ticket.Priority))
	if priority != "low" && priority != "normal" && priority != "high" {
		return Ticket{}, apperr.Invalid("priority must be low, normal, or high.")
	}

	createdAt := strings.TrimSpace(ticket.CreatedAt)
	if _, err := time.Parse(time.RFC3339, createdAt); err != nil {
		return Ticket{}, apperr.Invalid("created_at must be an RFC 3339 timestamp.")
	}

	handle := ticket.Reporter.Handle
	if handle != nil {
		value := strings.ToLower(strings.TrimSpace(*handle))
		if len(value) > 64 {
			return Ticket{}, apperr.Invalid("reporter handle must contain at most 64 characters.")
		}
		if value == "" {
			handle = nil
		} else {
			handle = &value
		}
	}

	contextValue := ticket.Context
	boundedFields := []struct {
		name  string
		value string
		max   int
	}{
		{"context.app", contextValue.App, 64},
		{"context.app_version", contextValue.AppVersion, 64},
		{"context.page", contextValue.Page, 64},
		{"context.route", contextValue.Route, 256},
		{"context.locale", contextValue.Locale, 64},
		{"context.user_agent", contextValue.UserAgent, 512},
		{"context.viewport", contextValue.Viewport, 32},
	}
	for _, field := range boundedFields {
		if len(strings.TrimSpace(field.value)) > field.max {
			return Ticket{}, apperr.Invalid(field.name + " is too long.")
		}
	}
	if contextValue.KeyboardLayout != nil {
		value := strings.TrimSpace(*contextValue.KeyboardLayout)
		if len(value) > 32 {
			return Ticket{}, apperr.Invalid("context.keyboard_layout is too long.")
		}
		if value == "" {
			contextValue.KeyboardLayout = nil
		} else {
			contextValue.KeyboardLayout = &value
		}
	}
	if contextValue.Progress != nil {
		progress := *contextValue.Progress
		progress.Completed = clampCount(progress.Completed)
		progress.Lessons = clampCount(progress.Lessons)
		progress.BestWPM = clampCount(progress.BestWPM)
		progress.XP = clampCount(progress.XP)
		progress.Streak = clampCount(progress.Streak)
		progress.TodayLessons = clampCount(progress.TodayLessons)
		contextValue.Progress = &progress
	}

	agent := ticket.Agent
	if strings.TrimSpace(agent.Kind) == "" {
		agent.Kind = "code-agent"
	}
	agent.Instructions, ok = boundedList(agent.Instructions, 20, 1000)
	if !ok {
		return Ticket{}, apperr.Invalid("agent instructions are too long.")
	}
	agent.Checks, ok = boundedList(agent.Checks, 20, 1000)
	if !ok {
		return Ticket{}, apperr.Invalid("agent checks are too long.")
	}

	return Ticket{
		SchemaVersion: SchemaVersion,
		ID:            id,
		Category:      category,
		Title:         title,
		Description:   description,
		Steps:         steps,
		Expected:      expected,
		Priority:      priority,
		CreatedAt:     createdAt,
		Reporter:      Reporter{SignedIn: ticket.Reporter.SignedIn, Handle: handle},
		Context:       contextValue,
		Agent:         agent,
	}, nil
}

func clampCount(value int) int {
	if value < 0 {
		return 0
	}
	if value > 1_000_000_000 {
		return 1_000_000_000
	}
	return value
}

func boundedList(values []string, maxCount, maxLength int) ([]string, bool) {
	if len(values) > maxCount {
		return nil, false
	}
	out := make([]string, 0, len(values))
	for _, raw := range values {
		value := strings.TrimSpace(raw)
		if value == "" {
			continue
		}
		if len(value) > maxLength {
			return nil, false
		}
		out = append(out, value)
	}
	return out, true
}

func supportSubject(ticket Ticket) string {
	return fmt.Sprintf("[Rugo support] %s %s: %s", categoryLabels[ticket.Category], ticket.ID, ticket.Title)
}

func supportBody(ticket Ticket) string {
	var b strings.Builder
	b.WriteString("A new Rugo support ticket was submitted from the Support page.\n\n")
	fmt.Fprintf(&b, "Ticket: %s\n", ticket.ID)
	fmt.Fprintf(&b, "Category: %s (%s)\n", categoryLabels[ticket.Category], ticket.Category)
	fmt.Fprintf(&b, "Priority: %s\n", ticket.Priority)
	fmt.Fprintf(&b, "Created: %s\n", ticket.CreatedAt)
	if ticket.Reporter.SignedIn {
		if ticket.Reporter.Handle != nil {
			fmt.Fprintf(&b, "Reporter: signed in (handle %s)\n", *ticket.Reporter.Handle)
		} else {
			b.WriteString("Reporter: signed in\n")
		}
	} else {
		b.WriteString("Reporter: guest\n")
	}

	fmt.Fprintf(&b, "\nTitle: %s\n", ticket.Title)
	fmt.Fprintf(&b, "\nDescription:\n%s\n", ticket.Description)
	if len(ticket.Steps) > 0 {
		b.WriteString("\nSteps:\n")
		for i, step := range ticket.Steps {
			fmt.Fprintf(&b, "%d. %s\n", i+1, step)
		}
	}
	if ticket.Expected != nil {
		fmt.Fprintf(&b, "\nExpected behavior:\n%s\n", *ticket.Expected)
	}

	c := ticket.Context
	b.WriteString("\nContext:\n")
	fmt.Fprintf(&b, "- app: %s %s\n", c.App, c.AppVersion)
	fmt.Fprintf(&b, "- page: %s (%s)\n", c.Page, c.Route)
	fmt.Fprintf(&b, "- locale: %s\n", c.Locale)
	fmt.Fprintf(&b, "- viewport: %s\n", c.Viewport)
	fmt.Fprintf(&b, "- user agent: %s\n", c.UserAgent)
	fmt.Fprintf(&b, "- storage available: %t\n", c.StorageAvailable)
	if c.KeyboardLayout != nil {
		fmt.Fprintf(&b, "- keyboard layout: %s\n", *c.KeyboardLayout)
	}
	if c.Progress != nil {
		fmt.Fprintf(&b, "- progress: completed=%d lessons=%d best_wpm=%d xp=%d streak=%d today_lessons=%d\n",
			c.Progress.Completed, c.Progress.Lessons, c.Progress.BestWPM, c.Progress.XP, c.Progress.Streak, c.Progress.TodayLessons)
	}

	if len(ticket.Agent.Instructions) > 0 {
		b.WriteString("\nAgent instructions:\n")
		for _, line := range ticket.Agent.Instructions {
			fmt.Fprintf(&b, "- %s\n", line)
		}
	}
	if len(ticket.Agent.Checks) > 0 {
		b.WriteString("\nAgent checks:\n")
		for _, line := range ticket.Agent.Checks {
			fmt.Fprintf(&b, "- %s\n", line)
		}
	}
	return b.String()
}
