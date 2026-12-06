package persistence

import (
	"encoding/json"
	"time"
)

// TurnAttempt is one execution attempt under an immutable AgentTurn.
type TurnAttempt struct {
	// Pinned by the original Turn owner after resolving its actual workspace.
	// This records execution provenance without rewriting RuntimeSnapshot.
	NativeExecutionLocation     []byte `gorm:"type:bytea"`
	NativeExecutionLocationHash string `gorm:"not null;type:varchar(64);default:''"`
	// Private invocation recovery capabilities stay with this original
	// attempt. They must not enter RuntimeSnapshot or public projections.
	NativeRecoveries     []byte `gorm:"type:bytea"`
	NativeRecoveriesHash string `gorm:"not null;type:varchar(64);default:''"`
	ID                   string `gorm:"primaryKey;type:varchar(36)"`
	TurnID               string `gorm:"not null;type:varchar(36);uniqueIndex:idx_turn_attempt_index,priority:1;index"`
	AttemptIndex         uint32 `gorm:"not null;uniqueIndex:idx_turn_attempt_index,priority:2"`
	Status               string `gorm:"not null;type:varchar(20)"`
	ErrorCode            string `gorm:"not null;type:varchar(100);default:''"`
	ProviderRequestRef   string `gorm:"not null;type:text;default:''"`
	ReadinessSnapshotID  string `gorm:"not null;type:varchar(100);default:''"`
	RuntimeSnapshot      []byte `gorm:"type:bytea;column:runtime_snapshot"`
	RuntimeSnapshotHash  string `gorm:"not null;type:varchar(64);default:''"`
	// ProviderConnectionFingerprint anchors effective non-secret connection
	// behavior for a later explicit credential repair on this original turn.
	ProviderConnectionFingerprint string `gorm:"not null;type:varchar(64);default:''"`
	// ContextLedger is the JSON-serialized typed ContextLedger for this attempt.
	// It contains ordered segments with source refs, content hashes, token
	// estimates, and inclusion/truncation decisions (MCA-D04).
	ContextLedger string          `gorm:"not null;type:text;default:''"`
	UsageJSON     json.RawMessage `gorm:"type:jsonb;column:usage_json"`
	StartedAt     time.Time       `gorm:"not null"`
	EndedAt       *time.Time      `gorm:"type:timestamp"`
}

func (TurnAttempt) TableName() string { return "agent_turn_attempts" }
