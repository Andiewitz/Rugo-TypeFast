package observability

import (
	"net/http"
	"time"
)

type NoopMetrics struct{}

func NewNoopMetrics() Metrics {
	return NoopMetrics{}
}

func (NoopMetrics) ObserveHTTP(string, string, int, time.Duration) {}
func (NoopMetrics) ObserveLimit(bool, bool)                        {}
func (NoopMetrics) AddPanic()                                      {}
func (NoopMetrics) AddRevocationEvent(string)                      {}
func (NoopMetrics) AddAuditWriteFailed()                           {}
func (NoopMetrics) AddOutboxDead()                                 {}
func (NoopMetrics) AddEmailDeliveryFailed()                        {}
func (NoopMetrics) AddRevocationRefreshFailed()                    {}
func (NoopMetrics) AddRetentionDeleted(string, int64)              {}
func (NoopMetrics) AddLearningRead(string)                         {}
func (NoopMetrics) SetBuildInfo(string)                            {}
func (NoopMetrics) Handler() http.Handler                          { return http.NotFoundHandler() }
