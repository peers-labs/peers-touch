package model

import "time"

// FileCommand retains the original OSS mutation's immutable readback. Agent
// receipts live separately; retrying one command never edits a newer file.
type FileCommand struct {
	OwnerPTID   string `gorm:"column:owner_ptid;primaryKey;type:varchar(255)"`
	CommandID   string `gorm:"primaryKey;type:varchar(128)"`
	RequestHash string `gorm:"type:varchar(64);not null"`
	FileID      string `gorm:"type:varchar(64);not null"`
	FileKey     string `gorm:"type:varchar(255);not null"`
	Revision    uint64 `gorm:"not null"`
	Result      []byte `gorm:"not null"`
	ResultHash  string `gorm:"type:varchar(64);not null"`
	CreatedAt   time.Time
}

func (FileCommand) TableName() string { return "oss_file_commands" }
