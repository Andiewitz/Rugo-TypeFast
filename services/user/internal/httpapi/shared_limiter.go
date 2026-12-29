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
	fallback Limiter
	replicas int
	logger   *slog.Logger
	retryAt  atomic.Int64
}

// NewSharedLimiter uses a separate connection pool from the revocation bus.
// A lost response may already have consumed a token, so never retry writes.
func NewSharedLimiter(rawURL string, replicas int, logger *slog.Logger) (*SharedLimiter, error) {
	opts, err := redis.ParseURL(rawURL)
	if err != nil || replicas < 1 {
		return nil, errors.New("invalid Redis rate limit configuration")
	}
	opts.DialTimeout = 100 * time.Millisecond
	opts.ReadTimeout = 100 * time.Millisecond
	opts.WriteTimeout = 100 * time.Millisecond
	opts.ContextTimeoutEnabled = true
	opts.MaxRetries = -1
	return &SharedLimiter{client: redis.NewClient(opts), fallback: newLimiter(true), replicas: replicas, logger: logger}, nil
}

func (l *SharedLimiter) Close() error { return l.client.Close() }

func (l *SharedLimiter) Take(ctx context.Context, key string, p Policy) Decision {
	now := time.Now()
	retryAt := l.retryAt.Load()
	if now.UnixNano() >= retryAt {
		// Keep raw email addresses, IPs and subjects out of Redis keys.
		sum := sha256.Sum256([]byte(key))
		bucketKey := "rugo:limit:v1:" + hex.EncodeToString(sum[:])
		read, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
		wait, err := consume.Run(read, l.client, []string{bucketKey}, p.Every.Microseconds(), p.Burst).Int64()
		cancel()
		if err == nil {
			if retryAt != 0 && l.retryAt.CompareAndSwap(retryAt, 0) {
				l.logger.Info("shared rate limiting restored")
			}
			return Decision{RetryAfter: time.Duration(wait) * time.Microsecond}
		}
		if ctx.Err() == nil && l.retryAt.CompareAndSwap(retryAt, time.Now().Add(time.Second).UnixNano()) && retryAt == 0 {
			l.logger.Warn("shared rate limiter unavailable, using per-replica limits")
		}
	}
	local := l.fallback.Take(ctx, key, Policy{Every: p.Every * time.Duration(l.replicas), Burst: max(1, p.Burst/l.replicas)})
	local.Degraded = true
	return local
}
