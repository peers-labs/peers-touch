package persistence

import (
	"encoding/json"
	"time"
)

// ContextWindow is the Context Assembly owner's atomically published effective
// history. Original messages remain the history owner; the window never edits
// or deletes them. Its ID and epoch identify the summary's ledger source.
type ContextWindow struct {
	ID                        string          `gorm:"primaryKey;type:varchar(36)"`
	ConversationID            string          `gorm:"not null;type:varchar(36);uniqueIndex:idx_context_window_branch,priority:1"`
	BranchID                  string          `gorm:"not null;type:varchar(36);uniqueIndex:idx_context_window_branch,priority:2"`
	Epoch                     uint64          `gorm:"not null"`
	Summary                   string          `gorm:"not null;type:text"`
	CoveredRefsJSON           json.RawMessage `gorm:"not null;type:jsonb"`
	RetainedRefsJSON          json.RawMessage `gorm:"not null;type:jsonb"`
	SourceConversationVersion uint64          `gorm:"not null"`
	SourceHeadMessageID       string          `gorm:"not null;type:varchar(36)"`
	GeneratedTurnID           string          `gorm:"not null;type:varchar(36)"`
	ContentHash               string          `gorm:"not null;type:varchar(64)"`
	CreatedAt                 time.Time       `gorm:"not null;autoCreateTime"`
	UpdatedAt                 time.Time       `gorm:"not null;autoUpdateTime"`
}

func (ContextWindow) TableName() string { return "agent_context_windows" }
