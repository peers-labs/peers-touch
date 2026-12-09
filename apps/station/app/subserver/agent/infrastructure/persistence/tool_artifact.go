package persistence

import "time"

// ToolArtifact is the durable bundle produced by the lightweight
// `artifact_create` tool. It stores a bounded multi-file UTF-8 artifact as a
// JSON file map. This is distinct from the task-scoped versioned
// LogicalArtifact system: ToolArtifact is a simple, actor-scoped renderable
// bundle (for example a generated HTML page) created directly in a DM turn.
type ToolArtifact struct {
	ID             string    `gorm:"primaryKey;type:varchar(64)"`
	ActorPTID      string    `gorm:"column:actor_ptid;not null;type:text;index:idx_tool_artifact_actor"`
	ConversationID string    `gorm:"not null;type:varchar(64);index:idx_tool_artifact_conversation"`
	AgentID        string    `gorm:"column:agent_id;not null;type:varchar(64);default:''"`
	Title          string    `gorm:"not null;type:varchar(200);default:''"`
	Entry          string    `gorm:"not null;type:varchar(512)"`
	FilesJSON      string    `gorm:"column:files_json;not null;type:text"`
	TotalBytes     int       `gorm:"not null;default:0"`
	CreatedAt      time.Time `gorm:"not null;autoCreateTime;index"`
}

// TableName returns the agent tool artifact table name.
func (ToolArtifact) TableName() string { return "agent_tool_artifacts" }
