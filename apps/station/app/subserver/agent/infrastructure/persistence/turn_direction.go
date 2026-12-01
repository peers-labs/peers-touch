package persistence

import "time"

const (
	TurnDirectionPending   = "pending"
	TurnDirectionApplied   = "applied"
	TurnDirectionCancelled = "cancelled"
)

// AgentTurnDirection belongs to one attempt's exact tool boundary. Text and
// admission identity are immutable; applying or withdrawing it never creates
// another Turn, changes a queue entry, or rewrites an original tool receipt.
type AgentTurnDirection struct {
	ID                     string     `gorm:"primaryKey;type:varchar(64)"`
	ActorPTID              string     `gorm:"column:actor_ptid;not null;type:varchar(255);index"`
	ConversationID         string     `gorm:"not null;type:varchar(36);index"`
	TurnID                 string     `gorm:"not null;type:varchar(36);uniqueIndex:idx_turn_direction_key,priority:1;uniqueIndex:idx_turn_direction_seq,priority:1"`
	AttemptID              string     `gorm:"not null;type:varchar(36);index"`
	ToolBatchID            string     `gorm:"not null;type:varchar(64);index"`
	BoundaryIteration      uint32     `gorm:"not null"`
	Seq                    uint32     `gorm:"not null;uniqueIndex:idx_turn_direction_seq,priority:2"`
	ClientIdempotencyKey   string     `gorm:"not null;type:varchar(100);uniqueIndex:idx_turn_direction_key,priority:2"`
	PayloadHash            string     `gorm:"not null;type:varchar(64)"`
	Text                   string     `gorm:"not null;type:text"`
	Status                 string     `gorm:"not null;type:varchar(20)"`
	ConsumedContinuationID string     `gorm:"not null;type:varchar(64);default:''"`
	MessageID              string     `gorm:"not null;type:varchar(64);default:''"`
	CreatedAt              time.Time  `gorm:"not null"`
	AppliedAt              *time.Time `gorm:"type:timestamp"`
	CancelledAt            *time.Time `gorm:"type:timestamp"`
}

func (AgentTurnDirection) TableName() string { return "agent_turn_directions" }
