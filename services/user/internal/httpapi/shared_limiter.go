package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"log/slog"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"
)

// Store the time when a bucket would be full in microseconds. A burst
// permits that timestamp to move at most Burst intervals into the future.
// Server time and one atomic operation keep all replicas on the same clock.
var consume = redis.NewScript(`
local t = redis.call("TIME")
local now = t[1] * 1000000 + t[2]
local interval = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2]) * interval
local full = math.max(now, tonumber(redis.call("GET", KEYS[1])) or now) + interval
local wait = full - now - capacity
if wait > 0 then return wait end
redis.call("SET", KEYS[1], string.format("%.0f", full), "PX", math.ceil(capacity / 1000))
return 0
`)

type SharedLimiter struct {
	client   *redis.Client
	timeout  time.Duration
	fallback Limiter
	replicas int
	logger   *slog.Logger
	retry    atomic.Pointer[redisRecovery]
	now      func() time.Time
}

// NewSharedLimiter uses a separate connection pool from the revocation bus.
// A lost response may already have consumed a token, so never retry writes.
func NewSharedLimiter(rawURL string, replicas int, logger *slog.Logger) (*SharedLimiter, error) {
	return newSharedLimiter(rawURL, replicas, logger, 100*time.Millisecond, 150*time.Millisecond)
}

func newSharedLimiter(rawURL string, replicas int, logger *slog.Logger, socketTimeout, operationTimeout time.Duration) (*SharedLimiter, error) {
	opts, err := redis.ParseURL(rawURL)
	if err != nil || replicas < 1 {
		return nil, errors.New("invalid Redis rate limit configuration")
	}
	opts.DialTimeout = socketTimeout
	opts.ReadTimeout = socketTimeout
	opts.WriteTimeout = socketTimeout
	opts.ContextTimeoutEnabled = true
	opts.MaxRetries = -1
	return &SharedLimiter{client: redis.NewClient(opts), timeout: operationTimeout, fallback: newLimiter(true), replicas: replicas, logger: logger, now: time.Now}, nil
}

func (l *SharedLimiter) Close() error { return l.client.Close() }

// A nil state is healthy. During an outage a single request per process
// probes Redis. Other requests immediately use reduced local budgets. The
// probe consumes exactly its own token and never replays a previous write.
type redisRecovery struct {
	next    time.Time
	delay   time.Duration
	probing bool
}

func (l *SharedLimiter) beginRedis() (*redisRecovery, bool) {
	state := l.retry.Load()
	if state == nil {
		return nil, true
	}
	if state.probing || l.now().Before(state.next) {
		return nil, false
	}
	claim := &redisRecovery{next: state.next, delay: state.delay, probing: true}
	return claim, l.retry.CompareAndSwap(state, claim)
}

func (l *SharedLimiter) finishRedis(state *redisRecovery, err error, canceled bool) {
	if err == nil {
		if state != nil && l.retry.CompareAndSwap(state, nil) {
			l.logger.Info("shared rate limiting restored")
		}
		return
	}
	if canceled {
		// A disconnected browser says nothing about Redis availability.
		// Release the probe so that another request can check it.
		if state != nil {
			l.retry.CompareAndSwap(state, &redisRecovery{next: state.next, delay: state.delay})
		}
		return
	}
	delay := 100 * time.Millisecond
	if state != nil {
		delay = min(2*state.delay, time.Second)
	}
	failed := &redisRecovery{next: l.now().Add(delay), delay: delay}
	if l.retry.CompareAndSwap(state, failed) && state == nil {
		l.logger.Warn("shared rate limiter unavailable, using per-replica limits")
	}
}

func (l *SharedLimiter) Take(ctx context.Context, key string, p Policy) Decision {
	if state, ok := l.beginRedis(); ok {
		// Keep raw email addresses, IPs and subjects out of Redis keys.
		sum := sha256.Sum256([]byte(key))
		bucketKey := "rugo:limit:v1:" + hex.EncodeToString(sum[:])
		read, cancel := context.WithTimeout(ctx, l.timeout)
		wait, err := consume.Run(read, l.client, []string{bucketKey}, p.Every.Microseconds(), p.Burst).Int64()
		cancel()
		l.finishRedis(state, err, ctx.Err() != nil)
		if err == nil {
			return Decision{RetryAfter: time.Duration(wait) * time.Microsecond}
		}
	}
	local := l.fallback.Take(ctx, key, Policy{Every: p.Every * time.Duration(l.replicas), Burst: max(1, p.Burst/l.replicas)})
	local.Degraded = true
	return local
}
