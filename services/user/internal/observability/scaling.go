package observability

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
)

// Replica identity comes from the scrape target. Never attach account,
// cursor, resource path or bucket keys to these metrics.
type scalingMetrics struct {
	limits  *prometheus.CounterVec
	cache   *prometheus.CounterVec
	loads   prometheus.Histogram
	pages   *prometheus.CounterVec
	retries prometheus.Counter
	mail    *prometheus.GaugeVec
}

func registerScaling(r *prometheus.Registry) scalingMetrics {
	m := scalingMetrics{
		limits:  prometheus.NewCounterVec(prometheus.CounterOpts{Name: "rugo_user_limit_decisions_total", Help: "Individual bucket decisions and fallback activity."}, []string{"mode", "result"}),
		cache:   prometheus.NewCounterVec(prometheus.CounterOpts{Name: "rugo_user_course_cache_total", Help: "Lookups of immutable lesson inputs or course metadata."}, []string{"result"}),
		loads:   prometheus.NewHistogram(prometheus.HistogramOpts{Name: "rugo_user_course_load_seconds", Help: "Time to load uncached course inputs."}),
		pages:   prometheus.NewCounterVec(prometheus.CounterOpts{Name: "rugo_user_league_pages_total", Help: "Score page reads and joined callers."}, []string{"result"}),
		retries: prometheus.NewCounter(prometheus.CounterOpts{Name: "rugo_user_serialization_retries_total", Help: "Learning transactions retried after a conflict."}),
		mail:    prometheus.NewGaugeVec(prometheus.GaugeOpts{Name: "rugo_user_mail_rows", Help: "Shared outbox state. Aggregate replicas using max."}, []string{"state"}),
	}
	r.MustRegister(m.limits, m.cache, m.loads, m.pages, m.retries, m.mail, collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}), collectors.NewGoCollector())
	for _, mode := range []string{"normal", "fallback"} {
		for _, result := range []string{"allowed", "denied"} {
			m.limits.WithLabelValues(mode, result)
		}
	}
	return m
}

func (m scalingMetrics) ObserveLimit(fallback, denied bool) {
	mode, result := "normal", "allowed"
	if fallback {
		mode = "fallback"
	}
	if denied {
		result = "denied"
	}
	m.limits.WithLabelValues(mode, result).Inc()
}

func (m scalingMetrics) CourseCache(result string)  { m.cache.WithLabelValues(result).Inc() }
func (m scalingMetrics) CourseLoad(d time.Duration) { m.loads.Observe(d.Seconds()) }
func (m scalingMetrics) LeaguePage(joined bool) {
	if joined {
		m.pages.WithLabelValues("joined").Inc()
		return
	}
	m.pages.WithLabelValues("read").Inc()
}
func (m scalingMetrics) SerializationRetry() { m.retries.Inc() }

// ObservePool reads local counters only. Scrapes never reach a database.
func (m *prometheusMetrics) ObservePool(name string, read func() *pgxpool.Stat) {
	labels := prometheus.Labels{"database": name}
	m.registry.MustRegister(
		prometheus.NewGaugeFunc(prometheus.GaugeOpts{Name: "rugo_user_pool_in_use", ConstLabels: labels, Help: "Checked out database connections."}, func() float64 { return float64(read().AcquiredConns()) }),
		prometheus.NewGaugeFunc(prometheus.GaugeOpts{Name: "rugo_user_pool_max", ConstLabels: labels, Help: "Configured connection budget."}, func() float64 { return float64(read().MaxConns()) }),
		prometheus.NewCounterFunc(prometheus.CounterOpts{Name: "rugo_user_pool_wait_seconds_total", ConstLabels: labels, Help: "Cumulative wait for an empty pool."}, func() float64 { return read().EmptyAcquireWaitTime().Seconds() }),
	)
}

func (m scalingMetrics) SampleOutbox(ctx context.Context, read func(context.Context) (int64, int64, error)) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		query, cancel := context.WithTimeout(ctx, time.Second)
		pending, expired, err := read(query)
		cancel()
		if err == nil {
			m.mail.WithLabelValues("pending").Set(float64(pending))
			m.mail.WithLabelValues("expired").Set(float64(expired))
		} else {
			m.mail.Reset()
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
