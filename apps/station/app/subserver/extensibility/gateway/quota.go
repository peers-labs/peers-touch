package gateway

import (
	"sync"
	"time"
)

// FixedWindowQuota is a minimal per-(installation, scope) fixed-window rate
// limiter. It is the in-process default for the D15 quota step; a distributed
// deployment replaces QuotaGuard with a shared-store implementation without
// changing the authoriser.
type FixedWindowQuota struct {
	mu       sync.Mutex
	limit    int
	window   time.Duration
	now      func() time.Time
	counters map[string]*windowCounter
}

type windowCounter struct {
	start time.Time
	count int
}

// NewFixedWindowQuota creates a limiter allowing `limit` requests per `window`
// for each installation+scope key.
func NewFixedWindowQuota(limit int, window time.Duration) *FixedWindowQuota {
	if limit <= 0 {
		limit = 1
	}
	if window <= 0 {
		window = time.Minute
	}
	return &FixedWindowQuota{
		limit:    limit,
		window:   window,
		now:      time.Now,
		counters: make(map[string]*windowCounter),
	}
}

// WithClock overrides the clock (tests).
func (q *FixedWindowQuota) WithClock(now func() time.Time) *FixedWindowQuota {
	q.now = now
	return q
}

func quotaKey(claims *Claims, scope string) string {
	if claims == nil {
		return "anonymous:" + scope
	}
	return claims.Installation + ":" + scope
}

// Allow implements QuotaGuard.
func (q *FixedWindowQuota) Allow(claims *Claims, req AccessRequest) bool {
	scope := req.Scope
	if scope == "" {
		scope = req.Capability
	}
	key := quotaKey(claims, scope)
	now := q.now()

	q.mu.Lock()
	defer q.mu.Unlock()
	counter, ok := q.counters[key]
	if !ok || now.Sub(counter.start) >= q.window {
		q.counters[key] = &windowCounter{start: now, count: 1}
		return true
	}
	if counter.count >= q.limit {
		return false
	}
	counter.count++
	return true
}
