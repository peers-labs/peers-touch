package infrastructure

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/apps/applets/note/service/domain"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Note owns these receipts; an Agent receipt cannot replace this resource transaction.
type NoteCommandReceipt struct {
	OwnerPTID  string    `gorm:"column:owner_ptid;primaryKey;size:255"`
	CommandKey string    `gorm:"primaryKey;size:160"`
	InputHash  string    `gorm:"size:64;not null"`
	InputType  string    `gorm:"size:160;not null"`
	ResultType string    `gorm:"size:160;not null"`
	Result     []byte    `gorm:"not null"`
	ResultHash string    `gorm:"size:64;not null"`
	CreatedAt  time.Time `gorm:"not null;index"`
}

func (*NoteCommandReceipt) TableName() string { return "official_applet_note_commands" }

func (r *GormRepository) RunCommand(
	ctx context.Context, ownerPtid, key string, input, output proto.Message, apply func(domain.Repository) error,
) error {
	if strings.TrimSpace(ownerPtid) == "" || len(key) > 160 || strings.TrimSpace(key) != key ||
		strings.ContainsAny(key, "\x00\r\n") || input == nil || output == nil || apply == nil {
		return domain.ErrCommandInvalid
	}
	bytes, err := (proto.MarshalOptions{Deterministic: true}).Marshal(input)
	if err != nil || len(bytes) > 128<<10 {
		return domain.ErrCommandInvalid
	}
	hash := noteCommandHash(bytes)
	inputType := string(input.ProtoReflect().Descriptor().FullName())
	resultType := string(output.ProtoReflect().Descriptor().FullName())
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if key != "" {
			// A ToolCall cannot execute beyond its original deadline. Retention exceeds
			// that deadline; pruning never determines whether an active call may replay.
			if err := tx.Where("owner_ptid = ? AND created_at < ?", ownerPtid, time.Now().UTC().Add(-7*24*time.Hour)).
				Delete(&NoteCommandReceipt{}).Error; err != nil {
				return err
			}
			seed := NoteCommandReceipt{OwnerPTID: ownerPtid, CommandKey: key, InputHash: hash,
				InputType: inputType, ResultType: resultType, Result: []byte{}, CreatedAt: time.Now().UTC()}
			inserted := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&seed)
			if inserted.Error != nil {
				return inserted.Error
			}
			var receipt NoteCommandReceipt
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				First(&receipt, "owner_ptid = ? AND command_key = ?", ownerPtid, key).Error; err != nil {
				return err
			}
			if receipt.InputHash != hash || receipt.InputType != inputType || receipt.ResultType != resultType {
				return domain.ErrCommandConflict
			}
			if receipt.ResultHash != "" {
				if len(receipt.Result) > 256<<10 || noteCommandHash(receipt.Result) != receipt.ResultHash ||
					proto.Unmarshal(receipt.Result, output) != nil {
					return domain.ErrCommandInvalid
				}
				return nil
			}
			if inserted.RowsAffected != 1 || len(receipt.Result) != 0 {
				return domain.ErrCommandInvalid
			}
		}
		if err := apply(NewGormRepository(tx)); err != nil {
			return err
		}
		if key == "" {
			return nil
		}
		result, err := (proto.MarshalOptions{Deterministic: true}).Marshal(output)
		if err != nil || len(result) > 256<<10 {
			return domain.ErrCommandInvalid
		}
		updated := tx.Model(&NoteCommandReceipt{}).
			Where("owner_ptid = ? AND command_key = ? AND result_hash = ''", ownerPtid, key).
			Updates(map[string]interface{}{"result": result, "result_hash": noteCommandHash(result)})
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != 1 {
			return domain.ErrCommandInvalid
		}
		return nil
	})
}

func noteCommandHash(bytes []byte) string {
	hash := sha256.Sum256(bytes)
	return hex.EncodeToString(hash[:])
}
