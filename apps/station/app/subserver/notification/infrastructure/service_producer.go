package infrastructure

import (
	"context"
	"errors"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/notification/domain"
	"gorm.io/gorm"
)

// CreateOnce uses Notification's original store and transaction producer.
// Source domains never access Notification tables through their own database.
func (r *GormRepo) CreateOnce(ctx context.Context, n domain.Notification) (*domain.Notification, error) {
	at := n.CreatedAt
	if at.IsZero() {
		at = time.Now().UTC()
	}
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		_, err := NewTxProducer(tx).ProduceInTx(ctx, TxInput{
			RecipientPTID: n.RecipientPTID, ActorPTID: n.ActorPTID,
			Type: n.Type, Category: n.Category, TargetType: n.TargetType, TargetID: n.TargetID,
			Title: n.Title, Body: n.Body, GroupKey: n.GroupKey,
			IdempotencyKey: n.IdempotencyKey, Metadata: n.Metadata,
		}, at)
		return err
	})
	if err != nil {
		return nil, err
	}
	var row NotificationModel
	err = r.db.WithContext(ctx).Where("recipient_ptid = ? AND idempotency_key = ?",
		n.RecipientPTID, n.IdempotencyKey).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil // The original category preference muted this occurrence.
	}
	if err != nil {
		return nil, err
	}
	value := toDomain(row)
	return &value, nil
}
