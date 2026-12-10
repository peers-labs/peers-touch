package infrastructure

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/notification/domain"
	"gorm.io/gorm"
)

// Receipts belong to the original Notification preference aggregate. Agent's
// separate database never stores or mutates these resource rows.
type PreferenceMutationReceiptModel struct {
	ActorPTID     string `gorm:"column:actor_ptid;size:255;primaryKey"`
	CommandKey    string `gorm:"column:command_key;size:200;primaryKey"`
	RequestSHA256 []byte `gorm:"column:request_sha256;not null"`
	ResponseBytes []byte `gorm:"column:response_bytes;not null"`
	ExpiresAt     time.Time
	CreatedAt     time.Time
}

func (PreferenceMutationReceiptModel) TableName() string {
	return "notification_preference_mutation_receipts"
}

func (r *GormRepo) UpdatePreferencesCommand(
	ctx context.Context, actorPTID, key string, requestSHA256 []byte,
	observedRevision uint64, updates []domain.NotificationPreferencePatch,
) (domain.NotificationPreferencesUpdateResult, error) {
	var result domain.NotificationPreferencesUpdateResult
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// All preference readers/writers and receipt replay serialize on this
		// original aggregate. A later ordinary CAS cannot alter an old receipt.
		if _, err := lockPreferenceRevision(tx, actorPTID); err != nil {
			return err
		}
		var receipt PreferenceMutationReceiptModel
		err := tx.Where("actor_ptid = ? AND command_key = ?", actorPTID, key).First(&receipt).Error
		if err == nil {
			if len(requestSHA256) != sha256.Size || !bytes.Equal(receipt.RequestSHA256, requestSHA256) {
				return domain.ErrPreferenceIdempotencyConflict
			}
			if !receipt.ExpiresAt.After(time.Now().UTC()) {
				return domain.ErrPreferenceIdempotencyConflict
			}
			return json.Unmarshal(receipt.ResponseBytes, &result)
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if len(requestSHA256) != sha256.Size {
			return domain.ErrPreferenceIdempotencyConflict
		}
		// Reuse the only original CAS writer, inside this transaction.
		result, err = NewGormRepo(tx).UpdatePreferences(actorPTID, observedRevision, updates)
		if err != nil {
			return err
		}
		payload, err := json.Marshal(result)
		if err != nil {
			return err
		}
		now := time.Now().UTC()
		if err := tx.Where("actor_ptid = ? AND expires_at < ?", actorPTID, now).
			Delete(&PreferenceMutationReceiptModel{}).Error; err != nil {
			return err
		}
		return tx.Create(&PreferenceMutationReceiptModel{
			ActorPTID: actorPTID, CommandKey: key, RequestSHA256: append([]byte(nil), requestSHA256...),
			ResponseBytes: payload, CreatedAt: now, ExpiresAt: now.Add(7 * 24 * time.Hour),
		}).Error
	})
	if err != nil {
		return domain.NotificationPreferencesUpdateResult{}, err
	}
	return result, nil
}
