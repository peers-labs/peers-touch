package db

import "time"

// ActorProfileMutationReceipt belongs to the original Actor profile aggregate.
// It is not an Agent command, ToolCall, permission or continuation store.
type ActorProfileMutationReceipt struct {
	ActorPTID      string    `gorm:"column:actor_ptid;size:255;primaryKey"`
	CommandKey     string    `gorm:"column:command_key;size:200;primaryKey"`
	RequestSHA256  []byte    `gorm:"column:request_sha256;not null"`
	ResponseBytes  []byte    `gorm:"column:response_bytes;not null"`
	ResponseSHA256 []byte    `gorm:"column:response_sha256;not null"`
	ExpiresAt      time.Time `gorm:"index"`
	CreatedAt      time.Time
}

func (ActorProfileMutationReceipt) TableName() string {
	return "actor_profile_mutation_receipts"
}
