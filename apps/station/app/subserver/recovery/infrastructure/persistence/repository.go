package persistence

import (
	"context"
	"errors"

	actoridentitydomain "github.com/peers-labs/peers-touch/station/app/subserver/actor_identity/domain"
	actoridentitypersistence "github.com/peers-labs/peers-touch/station/app/subserver/actor_identity/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/recovery/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/recovery/domain/repository"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Repository struct {
	db *gorm.DB
}

var _ repository.RevisionRepository = (*Repository)(nil)

func NewRepository(db *gorm.DB) (*Repository, error) {
	if db == nil {
		return nil, domain.NewError(
			domain.ErrorCodeInvalidArgument,
			"persistence.new_repository",
			"database",
			"is required",
		)
	}
	return &Repository{db: db}, nil
}

func (r *Repository) Migrate(ctx context.Context) error {
	db := r.db.WithContext(ctx)
	if err := db.AutoMigrate(&RecoveryRevisionModel{}, &RecoveryHeadModel{}); err != nil {
		return domain.WrapError(
			domain.ErrorCodePersistence,
			"persistence.migrate",
			"recovery_revisions",
			"failed to install the canonical recovery schema",
			err,
		)
	}
	return migrateLegacyHeads(db)
}

func (r *Repository) StoreRecoveryRevision(
	ctx context.Context,
	revision domain.Revision,
) (repository.StoreResult, error) {
	const operation = "persistence.store_recovery_revision"

	var stored repository.StoreResult
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if revision.RecoveryEpoch == 0 {
			return domain.NewError(domain.ErrorCodeInvalidArgument, operation, "recovery_epoch", "a bound commit is required")
		}
		head, err := lockRecoveryHead(tx, revision.PTID, true)
		if err != nil {
			return err
		}
		if err := requireActiveDeviceForMutation(
			tx,
			revision.PTID,
			revision.CreatedByDeviceID,
			operation,
		); err != nil {
			return err
		}

		existing, found, err := readByRevisionID(tx, revision.RevisionID)
		if err != nil {
			return err
		}
		if found {
			stored, err = exactReplay(existing, revision)
			return err
		}
		if head.WritesBlocked || head.RevisionID != revision.ParentRevisionID ||
			head.RecoveryEpoch+1 != revision.RecoveryEpoch {
			return domain.NewHeadConflict(operation, head)
		}

		model := recoveryRevisionModelFromDomain(revision)
		result := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "revision_id"}},
			DoNothing: true,
		}).Create(&model)
		if result.Error != nil {
			return domain.WrapError(
				domain.ErrorCodePersistence,
				operation,
				"recovery_revisions",
				"failed to insert the immutable revision",
				result.Error,
			)
		}
		if result.RowsAffected == 1 {
			if err := tx.Model(&RecoveryHeadModel{}).
				Where("ptid = ?", revision.PTID).
				Updates(map[string]any{
					"revision_id":    revision.RevisionID,
					"recovery_epoch": revision.RecoveryEpoch,
				}).Error; err != nil {
				return err
			}
			stored = repository.StoreResult{Revision: revision.Clone()}
			return nil
		}

		// A different actor could concurrently insert the globally unique ID.
		existing, _, err = readByRevisionID(tx, revision.RevisionID)
		if err != nil {
			return err
		}
		stored, err = exactReplay(existing, revision)
		return err
	})
	if err != nil {
		var typed *domain.Error
		if errors.As(err, &typed) {
			return repository.StoreResult{}, err
		}

		return repository.StoreResult{}, domain.WrapError(
			domain.ErrorCodePersistence,
			operation,
			"recovery_revisions",
			"failed to store the immutable revision",
			err,
		)
	}

	return stored, nil
}

func exactReplay(existing, candidate domain.Revision) (repository.StoreResult, error) {
	if !existing.SameImmutableContent(candidate) {
		return repository.StoreResult{}, domain.NewError(
			domain.ErrorCodeRevisionConflict, "persistence.store_recovery_revision",
			"revision_id", "already identifies different immutable recovery content",
		)
	}
	return repository.StoreResult{Revision: existing.Clone(), Replay: true}, nil
}

func (r *Repository) ReadRecoveryHead(ctx context.Context, ptid string) (domain.Head, error) {
	var model RecoveryHeadModel
	err := r.db.WithContext(ctx).Where("ptid = ?", ptid).First(&model).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return domain.Head{}, nil
	}
	if err != nil {
		return domain.Head{}, domain.WrapError(
			domain.ErrorCodePersistence, "persistence.read_recovery_head", "ptid",
			"failed to read the actor head", err,
		)
	}
	return model.head(), nil
}

func (r *Repository) ReadLatestRecoveryRevision(
	ctx context.Context,
	ptid string,
) (domain.Revision, error) {
	var model RecoveryRevisionModel
	// One statement reads both the pointer and its immutable archive.
	err := r.db.WithContext(ctx).
		Model(&model).
		Select(`recovery_revisions.revision_id, recovery_revisions.ptid, format_version,
			encrypted_archive, encrypted_archive_sha256, created_by_device_id, created_at,
			parent_revision_id, recovery_actor_heads.recovery_epoch`).
		Joins("JOIN recovery_actor_heads ON recovery_actor_heads.revision_id = recovery_revisions.revision_id AND recovery_actor_heads.ptid = recovery_revisions.ptid").
		Where("recovery_revisions.ptid = ?", ptid).
		Take(&model).
		Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return domain.Revision{}, domain.NewError(
			domain.ErrorCodeRevisionNotFound,
			"persistence.read_latest_recovery_revision",
			"ptid",
			"no recovery revision exists for the actor",
		)
	}
	if err != nil {
		return domain.Revision{}, domain.WrapError(
			domain.ErrorCodePersistence,
			"persistence.read_latest_recovery_revision",
			"recovery_revisions",
			"failed to read the latest revision",
			err,
		)
	}
	return recoveryRevisionFromModel(model), nil
}

func readByRevisionID(
	db *gorm.DB,
	revisionID string,
) (domain.Revision, bool, error) {
	var model RecoveryRevisionModel
	err := db.
		Where("revision_id = ?", revisionID).
		First(&model).
		Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return domain.Revision{}, false, nil
	}
	if err != nil {
		return domain.Revision{}, false, domain.WrapError(
			domain.ErrorCodePersistence,
			"persistence.read_recovery_revision",
			"revision_id",
			"failed to read the existing immutable revision",
			err,
		)
	}
	return recoveryRevisionFromModel(model), true, nil
}

func requireActiveDeviceForMutation(
	tx *gorm.DB,
	ptid string,
	deviceID string,
	operation string,
) error {
	err := actoridentitypersistence.RequireActiveDeviceForMutation(
		tx,
		actoridentitypersistence.DeviceLocator{
			PTID:     ptid,
			DeviceID: deviceID,
		},
	)
	if err == nil {
		return nil
	}
	if actoridentitydomain.IsCode(
		err,
		actoridentitydomain.ErrorCodeUnauthorized,
	) {
		return domain.NewError(
			domain.ErrorCodeUnauthorized,
			operation,
			"device_id",
			"is not an active verified actor device",
		)
	}

	return domain.WrapError(
		domain.ErrorCodePersistence,
		operation,
		"actor_devices",
		"failed to authorize the actor device in the mutation transaction",
		err,
	)
}

func recoveryRevisionModelFromDomain(revision domain.Revision) RecoveryRevisionModel {
	return RecoveryRevisionModel{
		RevisionID:             revision.RevisionID,
		PTID:                   revision.PTID,
		FormatVersion:          revision.FormatVersion,
		EncryptedArchive:       append([]byte(nil), revision.EncryptedArchive...),
		EncryptedArchiveSHA256: append([]byte(nil), revision.EncryptedArchiveSHA256...),
		CreatedByDeviceID:      revision.CreatedByDeviceID,
		CreatedAt:              revision.CreatedAt.UTC(),
		RecoveryEpoch:          revision.RecoveryEpoch,
		ParentRevisionID:       revision.ParentRevisionID,
	}
}

func recoveryRevisionFromModel(model RecoveryRevisionModel) domain.Revision {
	return domain.Revision{
		RevisionID:             model.RevisionID,
		PTID:                   model.PTID,
		FormatVersion:          model.FormatVersion,
		EncryptedArchive:       append([]byte(nil), model.EncryptedArchive...),
		EncryptedArchiveSHA256: append([]byte(nil), model.EncryptedArchiveSHA256...),
		CreatedByDeviceID:      model.CreatedByDeviceID,
		CreatedAt:              model.CreatedAt.UTC(),
		RecoveryEpoch:          model.RecoveryEpoch,
		ParentRevisionID:       model.ParentRevisionID,
	}
}
