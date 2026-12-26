package persistence

import (
	"encoding/json"
	"time"
)

// MarshalStringList encodes an order list as a JSON array. A nil slice is
// stored as "[]" so the column never reads back as JSON null.
func MarshalStringList(values []string) ([]byte, error) {
	if values == nil {
		values = []string{}
	}
	return json.Marshal(values)
}

// UnmarshalStringList decodes a JSON string array. Empty/null payloads yield
// an empty (non-nil) slice.
func UnmarshalStringList(raw []byte) ([]string, error) {
	out := []string{}
	if len(raw) == 0 {
		return out, nil
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	if out == nil {
		out = []string{}
	}
	return out, nil
}

// AgentRailOrder is the actor-scoped manual ordering of the unified work rail.
// At most one row exists per actor. TaskKeys and AgentIDs are JSON-encoded
// string arrays so the wire shape stays additive and order-preserving. The
// single Revision guards optimistic concurrency for both perspectives.
type AgentRailOrder struct {
	ID        uint64    `gorm:"column:id;primaryKey;autoIncrement:true" json:"id"`
	ActorPTID string    `gorm:"column:actor_ptid;size:255;not null;uniqueIndex" json:"actor_ptid"`
	TaskKeys  []byte    `gorm:"column:task_keys;type:bytea;not null;default:'[]'" json:"-"`
	AgentIDs  []byte    `gorm:"column:agent_ids;type:bytea;not null;default:'[]'" json:"-"`
	Revision  int64     `gorm:"column:revision;not null;default:1" json:"revision"`
	CreatedAt time.Time `gorm:"column:created_at" json:"created_at"`
	UpdatedAt time.Time `gorm:"column:updated_at" json:"updated_at"`
}

func (AgentRailOrder) TableName() string { return "agent_rail_orders" }
