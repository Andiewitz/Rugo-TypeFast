package observability

import (
	"net/http"
	"time"
)

type Metrics interface {
	ObserveHTTP(method string, path string, status int, elapsed time.Duration)
	ObserveLimit(fallback, denied bool)
	AddPanic()
	AddRevocationEvent(result string)
	AddAuditWriteFailed()
	AddOutboxDead()
	AddEmailDeliveryFailed()
	AddRevocationRefreshFailed()
	AddRetentionDeleted(table string, n int64)
	AddLearningRead(kind string)
	SetBuildInfo(version string)
	Handler() http.Handler
}
