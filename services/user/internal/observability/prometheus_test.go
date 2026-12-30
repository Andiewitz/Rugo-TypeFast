package observability

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestPrometheusMetricsHandler(t *testing.T) {
	t.Parallel()

	metrics := NewPrometheus()
	metrics.ObserveHTTP(http.MethodGet, "/v1/auth/login", http.StatusOK, 25*time.Millisecond)
	metrics.ObserveHTTP(http.MethodGet, "/v1/auth/login", http.StatusInternalServerError, 50*time.Millisecond)
	metrics.AddPanic()
	metrics.AddLearningRead("strong")
	metrics.AddLearningRead("follower")

	server := httptest.NewServer(metrics.Handler())
	defer server.Close()

	response, err := http.Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", response.StatusCode)
	}
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	text := string(body)
	expected := []string{
		"rugo_user_http_requests_total{method=\"GET\",path=\"auth_session\",status=\"200\"}",
		"rugo_user_http_requests_total{method=\"GET\",path=\"auth_session\",status=\"500\"}",
		"rugo_user_panics_total",
		"rugo_user_revocation_events_total",
		`rugo_user_learning_reads_total{kind="strong"} 1`,
		`rugo_user_learning_reads_total{kind="follower"} 1`,
	}
	for _, needle := range expected {
		if !strings.Contains(text, needle) {
			t.Fatalf("metrics body missing %q\n\n%s", needle, text)
		}
	}
}

// Every failure counter (I7) must be present at zero on startup, before any\n// failure happens, so an external checker can alert on a rise from zero.
func TestFailureCountersStartAtZero(t *testing.T) {
	t.Parallel()

	metrics := NewPrometheus()
	server := httptest.NewServer(metrics.Handler())
	defer server.Close()

	response, err := http.Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	text := string(body)
	expected := []string{
		"rugo_user_audit_write_failed_total 0",
		"rugo_user_outbox_dead_total 0",
		"rugo_user_email_delivery_failed_total 0",
		"rugo_user_revocation_refresh_failed_total 0",
		"rugo_user_retention_deleted_total{table=\"one_time_tokens\"} 0",
		"rugo_user_retention_deleted_total{table=\"sessions\"} 0",
		"rugo_user_retention_deleted_total{table=\"outbox_events\"} 0",
		"rugo_user_retention_deleted_total{table=\"audit_events\"} 0",
	}
	for _, needle := range expected {
		if !strings.Contains(text, needle) {
			t.Fatalf("metrics body missing %q at zero\\n\\n%s", needle, text)
		}
	}
}

func TestScalingSeriesAreBounded(t *testing.T) {
	m := NewPrometheus()
	m.ObserveLimit(true, true)
	m.CourseLoad(time.Second)
	m.CourseCache("hit")
	m.LeaguePage(true)
	m.SerializationRetry()
	m.ObserveHTTP("CUSTOM", "/v1/profiles/secret_handle", 200, time.Second)
	w := httptest.NewRecorder()
	m.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil))
	body := w.Body.String()
	for _, series := range []string{
		`rugo_user_limit_decisions_total{mode="fallback",result="denied"} 1`,
		`rugo_user_course_cache_total{result="hit"} 1`,
		`rugo_user_course_load_seconds_count 1`,
		`rugo_user_league_pages_total{result="joined"} 1`,
		`rugo_user_serialization_retries_total 1`,
		`method="OTHER",path="public_profile"`,
		"process_cpu_seconds_total", "process_resident_memory_bytes",
	} {
		if !strings.Contains(body, series) {
			t.Errorf("missing %s", series)
		}
	}
	if strings.Contains(body, "secret_handle") {
		t.Fatal("unbounded path label")
	}
}

func TestLearningPhasesExposeActiveAndFinishedMeasurements(t *testing.T) {
	m := NewPrometheus()
	scrape := func() string {
		w := httptest.NewRecorder()
		m.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil))
		return w.Body.String()
	}
	first := m.StartLearningPhase("save", "acquire")
	second := m.StartLearningPhase("save", "acquire")
	const gauge = `rugo_user_learning_in_flight{operation="save",phase="acquire"} `
	if !strings.Contains(scrape(), gauge+"2\n") {
		t.Fatal("both checkouts should be waiting")
	}
	first("canceled")
	second("acquired")
	release := m.StartLearningPhase("save", "hold")
	release("released")
	body := scrape()
	for _, want := range []string{
		gauge + "0",
		`rugo_user_learning_in_flight{operation="save",phase="hold"} 0`,
		`rugo_user_learning_phase_seconds_count{operation="save",phase="acquire",result="canceled"} 1`,
		`rugo_user_learning_phase_seconds_count{operation="save",phase="acquire",result="acquired"} 1`,
		`rugo_user_learning_phase_seconds_count{operation="save",phase="hold",result="released"} 1`,
	} {
		if !strings.Contains(body, want+"\n") {
			t.Errorf("missing %s", want)
		}
	}
}
