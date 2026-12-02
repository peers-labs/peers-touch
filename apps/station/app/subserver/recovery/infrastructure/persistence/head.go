package persistence

import (
	"bytes"
	"crypto/sha256"
	"errors"

	"github.com/peers-labs/peers-touch/station/app/subserver/recovery/domain"
	securecontentpb "github.com/peers-labs/peers-touch/station/frame/core/types/securecontent"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (m RecoveryHeadModel) head() domain.Head {
	return domain.Head{RevisionID: m.RevisionID, RecoveryEpoch: m.RecoveryEpoch, WritesBlocked: m.WritesBlocked}
}

func lockRecoveryHead(tx *gorm.DB, ptid string, ensure bool) (domain.Head, error) {
	if ensure {
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&RecoveryHeadModel{PTID: ptid}).Error; err != nil {
			return domain.Head{}, err
		}
	}
	var model RecoveryHeadModel
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("ptid = ?", ptid).Take(&model).Error
	if errors.Is(err, gorm.ErrRecordNotFound) && !ensure {
		return domain.Head{}, nil
	}
	return model.head(), err
}

// RequireCommittedRecoveryRevision holds the Recovery-owned fence until the caller's
// mutation transaction commits. Key Exchange takes it before the inventory and
// device locks; a Recovery commit takes it before the device lock.
func RequireCommittedRecoveryRevision(tx *gorm.DB, ptid, revisionID string, epoch uint64) error {
	const operation = "persistence.require_committed_recovery_revision"
	head, err := lockRecoveryHead(tx, ptid, false)
	if err != nil {
		return domain.WrapError(domain.ErrorCodePersistence, operation, "ptid", "failed to lock the actor head", err)
	}
	if epoch == 0 || revisionID == "" || head.WritesBlocked || head.RevisionID != revisionID || head.RecoveryEpoch != epoch {
		return domain.NewError(domain.ErrorCodeEpochUncommitted, operation, "recovery_revision_id", "revision and epoch must match the committed actor head")
	}
	return nil
}

// Timestamp ordering is used only to read the pre-head layout during cutover.
// A previous pool is evidence about the old layout, not a source of new epochs.
func migrateLegacyHeads(db *gorm.DB) error {
	const operation = "persistence.migrate_legacy_heads"
	var actors []string
	err := db.Model(&RecoveryRevisionModel{}).Distinct("ptid").
		Where(`NOT EXISTS (SELECT 1 FROM recovery_actor_heads WHERE recovery_actor_heads.ptid = recovery_revisions.ptid)`).
		Pluck("ptid", &actors).Error
	if err == nil {
		hasPool := db.Migrator().HasTable("key_exchange_content_prekey_pools")
		for _, actor := range actors {
			err = db.Transaction(func(tx *gorm.DB) error {
				return migrateLegacyActorHead(tx, actor, hasPool)
			})
			if err != nil {
				break
			}
		}
	}
	if err != nil {
		return domain.WrapError(domain.ErrorCodePersistence, operation, "recovery_actor_heads", "failed to migrate actor heads", err)
	}
	return nil
}

func migrateLegacyActorHead(tx *gorm.DB, actor string, hasPool bool) error {
	head, err := lockRecoveryHead(tx, actor, true)
	if err != nil || head.RevisionID != "" {
		return err
	}
	var latest RecoveryRevisionModel
	if err := tx.Where("ptid = ?", actor).Order("created_at DESC, revision_id DESC").Take(&latest).Error; err != nil {
		return err
	}
	head.RevisionID = latest.RevisionID
	epoch, valid := domain.EnvelopeEpoch(latest.EncryptedArchive)
	head.WritesBlocked = !valid || !validLegacyDigest(latest)
	if !head.WritesBlocked && hasPool {
		var pool struct{ CurrentEpoch int64 }
		err := tx.Table("key_exchange_content_prekey_pools").
			Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("kind = ? AND principal_ptid = ? AND principal_device_id = ''",
				securecontentpb.ContentPreKeyKind_CONTENT_PREKEY_KIND_ACTOR_RECOVERY, actor).
			Take(&pool).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err == nil && pool.CurrentEpoch != int64(epoch) {
			head.WritesBlocked = true
		}
	}
	if !head.WritesBlocked {
		unique, err := legacyEpochIsUnique(tx, actor, latest.RevisionID, epoch)
		if err != nil {
			return err
		}
		head.WritesBlocked = !unique
	}
	if !head.WritesBlocked {
		head.RecoveryEpoch = epoch
	}
	return tx.Model(&RecoveryHeadModel{}).Where("ptid = ?", actor).Updates(map[string]any{
		"revision_id": head.RevisionID, "recovery_epoch": head.RecoveryEpoch, "writes_blocked": head.WritesBlocked,
	}).Error
}

func validLegacyDigest(revision RecoveryRevisionModel) bool {
	digest := sha256.Sum256(revision.EncryptedArchive)
	return bytes.Equal(digest[:], revision.EncryptedArchiveSHA256)
}

func legacyEpochIsUnique(tx *gorm.DB, actor, latest string, epoch uint64) (bool, error) {
	rows, err := tx.Model(&RecoveryRevisionModel{}).Select("encrypted_archive").
		Where("ptid = ? AND revision_id <> ?", actor, latest).Rows()
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var archive []byte
		if err := rows.Scan(&archive); err != nil {
			return false, err
		}
		if prior, valid := domain.EnvelopeEpoch(archive); valid && prior == epoch {
			return false, nil
		}
	}
	return true, rows.Err()
}
