package persistence

import "time"

// TurnArtifact is Station-owned metadata for a real file produced by a Turn.
// Immutable bytes remain in the device resource registry until OSS is linked.
type TurnArtifact struct {
	ID                 string `gorm:"primaryKey;type:varchar(64)"`
	ActorPTID          string `gorm:"column:actor_ptid;not null;type:text;index:idx_turn_artifact_actor_conversation,priority:1"`
	ConversationID     string `gorm:"not null;type:varchar(36);index:idx_turn_artifact_actor_conversation,priority:2"`
	TurnID             string `gorm:"not null;type:varchar(36);index:idx_turn_artifact_turn"`
	AgentID            string `gorm:"not null;type:varchar(36);index:idx_turn_artifact_agent"`
	ToolCallID         string `gorm:"not null;type:varchar(100);index:idx_turn_artifact_tool"`
	Kind               string `gorm:"not null;type:varchar(20)"`
	MIMEType           string `gorm:"not null;type:varchar(255);default:''"`
	BrowserSourceJSON  string `gorm:"not null;type:text;default:''"`
	ToolSourceJSON     string `gorm:"not null;type:text;default:''"`
	NativeSourceJSON   string `gorm:"not null;type:text;default:''"`
	ResourceBundleJSON string `gorm:"not null;type:text;default:''"`
	Name               string `gorm:"not null;type:varchar(255)"`
	Size               uint64 `gorm:"not null"`
	SHA256             string `gorm:"not null;type:varchar(64)"`
	ClientLocalRef     string `gorm:"not null;type:varchar(255)"`
	ClientDeviceID     string `gorm:"not null;type:varchar(255)"`
	StationObjectRef   string `gorm:"not null;type:text;default:''"`
	// TW-D4 real byte-level change facts from the device receipt.
	ChangeType    string    `gorm:"not null;type:varchar(20);default:''"`
	BeforeSHA256  string    `gorm:"not null;type:varchar(64);default:''"`
	BeforeSize    uint64    `gorm:"not null;default:0"`
	UnifiedDiff   string    `gorm:"not null;type:text;default:''"`
	DiffTruncated bool      `gorm:"not null;default:false"`
	CreatedAt     time.Time `gorm:"not null"`
	UpdatedAt     time.Time `gorm:"not null"`
}

func (TurnArtifact) TableName() string { return "agent_turn_artifacts" }
