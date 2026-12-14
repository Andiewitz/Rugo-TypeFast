package userint

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/google/uuid"

	"typefast/services/user/internal/audit"
	"typefast/services/user/internal/identity"
)

// TestPrivilegedAuditInTransaction proves I1: a privileged change and its
// audit row commit together or not at all. The failure case passes an audit
// event whose actor is not a real user, so the audit insert fails its foreign
// key inside the transaction; the status change must roll back with it.
func TestPrivilegedAuditInTransaction(t *testing.T) {
	h := newHarness(t)
	password := "correct horse battery staple"

	admin := h.adminToken(t, "admin@example.com", password)
	user := h.registerAndVerify(t, "member@example.com", password)

	actorID, err := uuid.Parse(admin.User.ID)
	if err != nil {
		t.Fatal(err)
	}
	targetID, err := uuid.Parse(user.ID)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	// Failure: fake actor makes the audit insert fail inside SetUserStatus.
	ghost := uuid.Must(uuid.NewV7())
	badEvent := audit.Event{
		ActorID:   &ghost,
		SubjectID: &targetID,
		Action:    "admin.user_status_changed",
		Metadata:  map[string]any{"status": "suspended"},
	}
	if _, err := h.store.SetUserStatus(ctx, targetID, identity.StatusSuspended, badEvent); err == nil {
		t.Fatal("expected the audit insert failure to fail the status change")
	}
	after, err := h.store.GetUserByID(ctx, targetID)
	if err != nil {
		t.Fatal(err)
	}
	if after.Status != identity.StatusActive {
		t.Fatalf("status after failed audit = %q, want active (change rolled back)", after.Status)
	}
	var badAudit int
	if err := h.pool.QueryRow(ctx, `SELECT count(*) FROM audit_events WHERE action = 'admin.user_status_changed' AND subject_id = $1`, targetID).Scan(&badAudit); err != nil {
		t.Fatal(err)
	}
	if badAudit != 0 {
		t.Fatalf("audit rows after failed insert = %d, want 0", badAudit)
	}

	// Failure for role grant: same rolled-back guarantee.
	badGrant := audit.Event{
		ActorID:   &ghost,
		SubjectID: &targetID,
		Action:    "admin.role_granted",
		Metadata:  map[string]any{"role": "admin"},
	}
	if err := h.store.GrantRole(ctx, targetID, "admin", badGrant); err == nil {
		t.Fatal("expected the audit insert failure to fail the role grant")
	}
	roles, _, err := h.store.UserAuthorization(ctx, targetID)
	if err != nil {
		t.Fatal(err)
	}
	for _, role := range roles {
		if role == "admin" {
			t.Fatal("role grant committed despite the failed audit insert")
		}
	}

	// Positive path through the API: exactly one audit row with actor,
	// subject, action, and metadata.
	suspended := h.request(t, http.MethodPatch, "/v1/admin/users/"+user.ID+"/status", map[string]string{"status": "suspended"}, admin.AccessToken)
	if suspended.status != http.StatusOK {
		t.Fatalf("suspend status = %d: %s", suspended.status, suspended.body)
	}
	var actorPtr, subjectPtr *uuid.UUID
	var ip, action string
	var metadata []byte
	err = h.pool.QueryRow(ctx, `
		SELECT actor_id, subject_id, ip, action, metadata
		FROM audit_events
		WHERE subject_id = $1 AND action = 'admin.user_status_changed'
		ORDER BY created_at DESC
		LIMIT 1
	`, targetID).Scan(&actorPtr, &subjectPtr, &ip, &action, &metadata)
	if err != nil {
		t.Fatal(err)
	}
	if actorPtr == nil || *actorPtr != actorID {
		t.Fatalf("audit actor = %v, want %s", actorPtr, actorID)
	}
	if subjectPtr == nil || *subjectPtr != targetID {
		t.Fatalf("audit subject = %v, want %s", subjectPtr, targetID)
	}
	if action != "admin.user_status_changed" {
		t.Fatalf("audit action = %q", action)
	}
	var meta map[string]any
	if err := json.Unmarshal(metadata, &meta); err != nil {
		t.Fatal(err)
	}
	if meta["status"] != "suspended" {
		t.Fatalf("audit metadata = %v, want status suspended", meta)
	}
	var count int
	if err := h.pool.QueryRow(ctx, `SELECT count(*) FROM audit_events WHERE subject_id = $1 AND action = 'admin.user_status_changed'`, targetID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("audit rows for suspend = %d, want exactly 1", count)
	}
}
