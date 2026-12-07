package persistence

import "time"

// AgentHook is a resource of the existing Agent configuration owner. Complete
// immutable rule versions travel in the original Turn runtime snapshot.
type AgentHook struct {
	ID         string     `gorm:"primaryKey;type:varchar(64)"`
	OwnerKind  string     `gorm:"not null;type:varchar(16);index:idx_agent_hooks_owner,priority:1"`
	OwnerPTID  string     `gorm:"column:owner_ptid;not null;type:text;index:idx_agent_hooks_owner,priority:2"`
	Version    uint64     `gorm:"not null;default:1"`
	Definition []byte     `gorm:"not null;type:bytea"`
	DeletedAt  *time.Time `gorm:"type:timestamp"`
	CreatedAt  time.Time  `gorm:"not null"`
	UpdatedAt  time.Time  `gorm:"not null"`
}

func (AgentHook) TableName() string { return "agent_hooks" }

// AgentHookRun shares Agent/Conversation/Turn custody. ID is the durable
// action identity; a started record cannot be reclaimed as a fresh execution.
type AgentHookRun struct {
	ID                  string     `gorm:"primaryKey;type:varchar(64)"`
	ActorPTID           string     `gorm:"column:actor_ptid;not null;type:text;index"`
	AgentID             string     `gorm:"not null;type:varchar(36);index"`
	ConversationID      string     `gorm:"not null;type:varchar(36);index"`
	SessionID           string     `gorm:"not null;type:text"`
	TurnID              string     `gorm:"type:varchar(36);index"`
	AttemptID           string     `gorm:"type:varchar(36)"`
	HookID              string     `gorm:"not null;type:varchar(64);index"`
	HookVersion         uint64     `gorm:"not null"`
	EventID             string     `gorm:"not null;type:text"`
	Event               string     `gorm:"not null;type:varchar(32)"`
	ActionIndex         uint32     `gorm:"not null"`
	ExecutionLocation   string     `gorm:"not null;type:text"`
	NativeInvocationID  string     `gorm:"type:text"`
	PayloadHash         string     `gorm:"not null;type:varchar(64)"`
	Payload             []byte     `gorm:"not null;type:bytea"`
	RuleSnapshot        []byte     `gorm:"type:bytea"`
	ReadinessSnapshotID string     `gorm:"type:varchar(100)"`
	DispatchStartedAt   *time.Time `gorm:"type:timestamp"`
	Status              string     `gorm:"not null;type:varchar(24)"`
	Outcome             []byte     `gorm:"type:bytea"`
	ErrorCode           string     `gorm:"type:varchar(100)"`
	Sequence            uint64     `gorm:"not null;default:0"`
	StartedAt           time.Time  `gorm:"not null"`
	EndedAt             *time.Time `gorm:"type:timestamp"`
}

func (AgentHookRun) TableName() string { return "agent_hook_runs" }
