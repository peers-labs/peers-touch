package persistence

import "time"

type RecoveryRevisionModel struct {
	RevisionID             string    `gorm:"column:revision_id;size:128;primaryKey;index:idx_recovery_latest,priority:3,sort:desc"`
	PTID                   string    `gorm:"column:ptid;size:255;not null;index:idx_recovery_latest,priority:1"`
	FormatVersion          uint32    `gorm:"column:format_version;not null"`
	EncryptedArchive       []byte    `gorm:"column:encrypted_archive;type:bytea;not null"`
	EncryptedArchiveSHA256 []byte    `gorm:"column:encrypted_archive_sha256;type:bytea;not null"`
	CreatedByDeviceID      string    `gorm:"column:created_by_device_id;size:255;not null"`
	CreatedAt              time.Time `gorm:"column:created_at;not null;index:idx_recovery_latest,priority:2,sort:desc"`
	RecoveryEpoch          uint64    `gorm:"column:recovery_epoch;not null;default:0"`
	ParentRevisionID       string    `gorm:"column:parent_revision_id;size:128;not null;default:''"`
}

type RecoveryHeadModel struct {
	PTID          string `gorm:"column:ptid;size:255;primaryKey"`
	RevisionID    string `gorm:"column:revision_id;size:128;not null"`
	RecoveryEpoch uint64 `gorm:"column:recovery_epoch;not null"`
	WritesBlocked bool   `gorm:"column:writes_blocked;not null"`
}

func (*RecoveryHeadModel) TableName() string {
	return "recovery_actor_heads"
}

func (*RecoveryRevisionModel) TableName() string {
	return "recovery_revisions"
}
