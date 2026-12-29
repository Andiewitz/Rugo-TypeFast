package httpapi

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
)

type probe func(context.Context) error

func (f probe) Ping(ctx context.Context) error { return f(ctx) }

func TestReadinessIncludesLearning(t *testing.T) {
	ok := probe(func(ctx context.Context) error {
		if _, set := ctx.Deadline(); !set {
			t.Error("missing shared deadline")
		}
		return nil
	})
	down := probe(func(context.Context) error { return errors.New("offline") })
	for _, tc := range []struct {
		checks Dependencies
		status int
	}{
		{Dependencies{ok}, 200}, {Dependencies{ok, ok}, 200}, {Dependencies{ok, down}, 503}, {Dependencies{down, ok}, 503},
	} {
		s := Server{pinger: tc.checks}
		w := httptest.NewRecorder()
		s.handleReady(w, httptest.NewRequest("GET", "/readyz", nil))
		if w.Code != tc.status {
			t.Fatal(w.Code)
		}
	}
}
