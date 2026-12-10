package service

import (
	"fmt"
	"time"

	"gorm.io/gorm"
)

// Rotate through ordered, bounded windows even when earlier rows keep failing.
// The timestamp/ID key survives deletion of the boundary row. A restart begins
// at the oldest row; each transaction still rechecks the original live owner.
// All cursor access is serialized by ScheduledJobService.scanMu.
type scheduledScanCursor struct {
	at      time.Time
	id      string
	through time.Time
}

func (c *scheduledScanCursor) window(query *gorm.DB, timeColumn, idColumn string, now time.Time) *gorm.DB {
	if c.through.IsZero() {
		c.through = now
	}
	// A fixed cycle horizon allows retrying old failures even if new work
	// arrives faster than the bounded worker can drain it.
	query = query.Where(timeColumn+" <= ?", c.through)
	if c.id == "" {
		return query
	}
	// Columns are fixed internal identifiers, never request input.
	return query.Where(fmt.Sprintf("(%s > ? OR (%s = ? AND %s > ?))",
		timeColumn, timeColumn, idColumn), c.at, c.at, c.id)
}

func (c *scheduledScanCursor) advance(at time.Time, id string) {
	c.at, c.id = at, id
}
