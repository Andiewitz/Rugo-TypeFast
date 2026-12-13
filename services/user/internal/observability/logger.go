package observability

import (
	"context"
	"log/slog"
)

type requestIDContextKey struct{}

// WithRequestID returns a context carrying the request id. The httpapi
// middleware is the usual caller; tests and workers without a request simply
// omit it and their log lines carry no request_id.
func WithRequestID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, requestIDContextKey{}, id)
}

// RequestIDFrom extracts the request id stored by WithRequestID.
func RequestIDFrom(ctx context.Context) string {
	value, _ := ctx.Value(requestIDContextKey{}).(string)
	return value
}

// LoggerFor returns logger bound to ctx's request id service and version.
// Services call it at each log site that has a request context so service
// logs carry the same request_id as the HTTP middleware logs.
func LoggerFor(ctx context.Context, logger *slog.Logger) *slog.Logger {
	if logger == nil {
		return nil
	}
	if id := RequestIDFrom(ctx); id != "" {
		return logger.With("request_id", id)
	}
	return logger
}

// RequestIDHandler wraps a handler and adds request_id from context to every
// record handled through it, plus constant service/version fields. Use it as
// the root handler so any logger derived from it (including the httpapi
// request logger) is covered even when the call site used the base logger.
type RequestIDHandler struct {
	next    slog.Handler
	service string
	version string
}

func NewRequestIDHandler(next slog.Handler, service, version string) *RequestIDHandler {
	return &RequestIDHandler{next: next, service: service, version: version}
}

func (h *RequestIDHandler) Enabled(ctx context.Context, level slog.Level) bool {
	return h.next.Enabled(ctx, level)
}

func (h *RequestIDHandler) Handle(ctx context.Context, record slog.Record) error {
	if h.service != "" {
		record.AddAttrs(slog.String("service", h.service))
	}
	if h.version != "" {
		record.AddAttrs(slog.String("version", h.version))
	}
	if id := RequestIDFrom(ctx); id != "" {
		record.AddAttrs(slog.String("request_id", id))
	}
	return h.next.Handle(ctx, record)
}

func (h *RequestIDHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &RequestIDHandler{next: h.next.WithAttrs(attrs), service: h.service, version: h.version}
}

func (h *RequestIDHandler) WithGroup(name string) slog.Handler {
	return &RequestIDHandler{next: h.next.WithGroup(name), service: h.service, version: h.version}
}

// NewLogger builds the root service logger: JSON-friendly handler supplied by
// the caller, wrapped so every line carries service and version, and
// request_id whenever the record's context carries one.
func NewLogger(handler slog.Handler, service, version string) *slog.Logger {
	if handler == nil {
		handler = slog.NewJSONHandler(discardWriter{}, nil)
	}
	return slog.New(NewRequestIDHandler(handler, service, version))
}

type discardWriter struct{}

func (discardWriter) Write(p []byte) (int, error) { return len(p), nil }
