package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"typefast/services/user/internal/config"
)

type readyPinger struct{}

func (readyPinger) Ping(context.Context) error { return nil }

// TestReadyzDrains pins I10: when shutdown starts, /readyz answers 503 at once
// while /healthz stays 200 until the process exits.
func TestReadyzDrains(t *testing.T) {
	t.Parallel()

	server := New(config.Config{AppOrigin: "http://app.local"}, discardLogger(), readyPinger{}, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
	handler := server.Routes()

	get := func(path string) int {
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, path, nil))
		return recorder.Code
	}

	if code := get("/healthz"); code != http.StatusOK {
		t.Fatalf("healthz before drain = %d, want 200", code)
	}
	if code := get("/readyz"); code != http.StatusOK {
		t.Fatalf("readyz before drain = %d, want 200", code)
	}

	server.SetDraining()

	if code := get("/readyz"); code != http.StatusServiceUnavailable {
		t.Fatalf("readyz during drain = %d, want 503", code)
	}
	if code := get("/healthz"); code != http.StatusOK {
		t.Fatalf("healthz during drain = %d, want 200", code)
	}
}
