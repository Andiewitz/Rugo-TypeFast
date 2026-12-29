package observability

import (
	"net/http"
	"strconv"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

type prometheusMetrics struct {
	scalingMetrics
	registry                 *prometheus.Registry
	httpRequestsTotal        *prometheus.CounterVec
	httpRequestDuration      *prometheus.HistogramVec
	panicsTotal              prometheus.Counter
	revocationEvents         *prometheus.CounterVec
	auditWriteFailedTotal    prometheus.Counter
	outboxDeadTotal          prometheus.Counter
	emailDeliveryFailedTotal prometheus.Counter
	revocationRefreshFailed  prometheus.Counter
	retentionDeletedTotal    *prometheus.CounterVec
	learningReadsTotal       *prometheus.CounterVec
	buildInfo                *prometheus.GaugeVec
}

func NewPrometheus() *prometheusMetrics {
	httpRequestsTotal := prometheus.NewCounterVec(
		prometheus.CounterOpts{
			Namespace: "rugo",
			Subsystem: "user",
			Name:      "http_requests_total",
			Help:      "Total number of user service HTTP requests.",
		},
		[]string{"method", "path", "status"},
	)
	httpRequestDuration := prometheus.NewHistogramVec(
		prometheus.HistogramOpts{
			Namespace: "rugo",
			Subsystem: "user",
			Name:      "http_request_duration_seconds",
			Help:      "User service HTTP request latency.",
			Buckets:   []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10},
		},
		[]string{"method", "path"},
	)
	panicsTotal := prometheus.NewCounter(
		prometheus.CounterOpts{
			Namespace: "rugo",
			Subsystem: "user",
			Name:      "panics_total",
			Help:      "Total number of recovered panics in the user service.",
		},
	)

	revocationEvents := prometheus.NewCounterVec(
		prometheus.CounterOpts{
			Namespace: "rugo",
			Subsystem: "user",
			Name:      "revocation_events_total",
			Help:      "Revocation bus events handled, by outcome.",
		},
		[]string{"result"},
	)
	// The failure counters (I7). They turn log-only failures into signals an
	// external checker can alert on (Stage 7). Each is registered, so it is
	// present at zero before anything fails.
	auditWriteFailedTotal := prometheus.NewCounter(prometheus.CounterOpts{
		Namespace: "rugo", Subsystem: "user", Name: "audit_write_failed_total",
		Help: "Best-effort audit writes that failed; the request still succeeded.",
	})
	outboxDeadTotal := prometheus.NewCounter(prometheus.CounterOpts{
		Namespace: "rugo", Subsystem: "user", Name: "outbox_dead_total",
		Help: "Outbox messages retired as dead (poison rows, bad tokens, exhausted retries).",
	})
	emailDeliveryFailedTotal := prometheus.NewCounter(prometheus.CounterOpts{
		Namespace: "rugo", Subsystem: "user", Name: "email_delivery_failed_total",
		Help: "Email sends that failed and will be retried.",
	})
	revocationRefreshFailed := prometheus.NewCounter(prometheus.CounterOpts{
		Namespace: "rugo", Subsystem: "user", Name: "revocation_refresh_failed_total",
		Help: "Revocation snapshot refreshes that failed; the previous snapshot is kept.",
	})
	retentionDeletedTotal := prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "rugo", Subsystem: "user", Name: "retention_deleted_total",
		Help: "Rows deleted by the retention sweeper, by table.",
	}, []string{"table"})
	for _, table := range []string{"one_time_tokens", "sessions", "outbox_events", "audit_events"} {
		retentionDeletedTotal.WithLabelValues(table)
	}
	// Learning reads (Stage 5): course and public-profile reads run on
	// follower replicas, own-snapshot reads stay strong. The label is the
	// read kind, so the split shows up in the scrape.
	learningReadsTotal := prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "rugo", Subsystem: "user", Name: "learning_reads_total",
		Help: "Learning-database reads by kind: strong, follower.",
	}, []string{"kind"})
	for _, kind := range []string{"strong", "follower"} {
		learningReadsTotal.WithLabelValues(kind)
	}

	buildInfo := prometheus.NewGaugeVec(
		prometheus.GaugeOpts{
			Namespace: "rugo",
			Subsystem: "user",
			Name:      "build_info",
			Help:      "Build information for the running user service binary.",
		},
		[]string{"version"},
	)
	buildInfo.WithLabelValues(Version).Set(1)

	// Create the known outcomes up front so the family is present at zero
	// instead of appearing only after the first event.
	for _, result := range []string{"published", "received", "failed", "malformed", "gap"} {
		revocationEvents.WithLabelValues(result)
	}

	registry := prometheus.NewRegistry()
	registry.MustRegister(httpRequestsTotal, httpRequestDuration, panicsTotal, revocationEvents, buildInfo, auditWriteFailedTotal, outboxDeadTotal, emailDeliveryFailedTotal, revocationRefreshFailed, retentionDeletedTotal, learningReadsTotal)

	return &prometheusMetrics{
		scalingMetrics:           registerScaling(registry),
		registry:                 registry,
		httpRequestsTotal:        httpRequestsTotal,
		httpRequestDuration:      httpRequestDuration,
		panicsTotal:              panicsTotal,
		revocationEvents:         revocationEvents,
		auditWriteFailedTotal:    auditWriteFailedTotal,
		outboxDeadTotal:          outboxDeadTotal,
		emailDeliveryFailedTotal: emailDeliveryFailedTotal,
		revocationRefreshFailed:  revocationRefreshFailed,
		retentionDeletedTotal:    retentionDeletedTotal,
		learningReadsTotal:       learningReadsTotal,
		buildInfo:                buildInfo,
	}
}

func (m *prometheusMetrics) ObserveHTTP(method string, path string, status int, elapsed time.Duration) {
	route := RouteLabel(path)
	switch method {
	case "GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD":
	default:
		method = "OTHER"
	}
	m.httpRequestsTotal.WithLabelValues(method, route, strconv.Itoa(status)).Inc()
	m.httpRequestDuration.WithLabelValues(method, route).Observe(elapsed.Seconds())
}

func (m *prometheusMetrics) AddPanic() {
	m.panicsTotal.Inc()
}

func (m *prometheusMetrics) AddRevocationEvent(result string) {
	m.revocationEvents.WithLabelValues(result).Inc()
}

func (m *prometheusMetrics) AddAuditWriteFailed() {
	if m.auditWriteFailedTotal != nil {
		m.auditWriteFailedTotal.Inc()
	}
}

func (m *prometheusMetrics) AddOutboxDead() {
	if m.outboxDeadTotal != nil {
		m.outboxDeadTotal.Inc()
	}
}

func (m *prometheusMetrics) AddEmailDeliveryFailed() {
	if m.emailDeliveryFailedTotal != nil {
		m.emailDeliveryFailedTotal.Inc()
	}
}

func (m *prometheusMetrics) AddRevocationRefreshFailed() {
	if m.revocationRefreshFailed != nil {
		m.revocationRefreshFailed.Inc()
	}
}

func (m *prometheusMetrics) AddRetentionDeleted(table string, n int64) {
	if m.retentionDeletedTotal != nil && n > 0 {
		m.retentionDeletedTotal.WithLabelValues(table).Add(float64(n))
	}
}

func (m *prometheusMetrics) AddLearningRead(kind string) {
	if m.learningReadsTotal != nil {
		m.learningReadsTotal.WithLabelValues(kind).Inc()
	}
}

func (m *prometheusMetrics) SetBuildInfo(version string) {
	if version == "" {
		version = Version
	}
	m.buildInfo.Reset()
	m.buildInfo.WithLabelValues(version).Set(1)
}

func (m *prometheusMetrics) Handler() http.Handler {
	return promhttp.HandlerFor(m.registry, promhttp.HandlerOpts{})
}

// MetricsHandler serves the registry at /metrics for a dedicated listener. The
// API mux deliberately does not route it, so the public port carries no scrape
// surface even when authentication is misconfigured.
func MetricsHandler(m Metrics) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /metrics", m.Handler())
	return mux
}
