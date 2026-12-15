package observability

import (
	"net/http"
	"time"
)

type Metrics interface {
	ObserveHTTP(method string, path string, status int, elapsed time.Duration)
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
