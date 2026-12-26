package infrastructure

import (
	"context"

	"gorm.io/gorm"

	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
)

// GormActorMaintenanceStore implements application.ActorMaintenanceStore over
// the shared Postgres schema. It only removes verification/enrollment state;
// it never touches touch_actor, passwords or social content rows.
type GormActorMaintenanceStore struct {
	db *gorm.DB
}

// NewActorMaintenanceStore constructs the GORM-backed maintenance store.
func NewActorMaintenanceStore(db *gorm.DB) *GormActorMaintenanceStore {
	return &GormActorMaintenanceStore{db: db}
}

// ActorExists reports whether the actor row exists.
func (s *GormActorMaintenanceStore) ActorExists(ctx context.Context, ptid string) (bool, error) {
	var n int64
	if err := s.db.WithContext(ctx).Table("touch_actor").
		Where("ptid = ?", ptid).Count(&n).Error; err != nil {
		return false, err
	}
	return n > 0, nil
}

// PurgeVerification removes the enrollment/verification footprint of one actor.
// Deletes run in a single transaction in child-first order to respect foreign
// keys; any failure rolls back and leaves the previous state intact.
func (s *GormActorMaintenanceStore) PurgeVerification(
	ctx context.Context,
	ptid string,
	purgeKeys bool,
) (domain.ActorMaintenanceCounts, error) {
	var counts domain.ActorMaintenanceCounts

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// actor_sessions keys off the numeric touch_actor.id, not the PTID
		// string, so resolve it before deleting sessions.
		var actorID uint64
		if err := tx.Table("touch_actor").
			Where("ptid = ?", ptid).
			Select("id").
			Limit(1).
			Scan(&actorID).Error; err != nil {
			return err
		}

		// Device-link claims reference offers; remove claims first.
		n, err := deleteWhere(tx, "device_link_claims",
			"offer_id IN (SELECT id FROM device_link_offers WHERE actor_ptid = ?)", ptid)
		if err != nil {
			return err
		}
		counts.LinkClaims = n

		n, err = deleteWhere(tx, "device_link_offers", "actor_ptid = ?", ptid)
		if err != nil {
			return err
		}
		counts.LinkOffers = n

		n, err = deleteWhere(tx, "actor_sessions", "user_id = ?", actorID)
		if err != nil {
			return err
		}
		counts.Sessions = n

		n, err = deleteWhere(tx, "actor_devices", "ptid = ?", ptid)
		if err != nil {
			return err
		}
		counts.Devices = n

		n, err = deleteWhere(tx, "recovery_revisions", "ptid = ?", ptid)
		if err != nil {
			return err
		}
		counts.RecoveryRevisions = n

		n, err = deleteWhere(tx, "recovery_actor_heads", "ptid = ?", ptid)
		if err != nil {
			return err
		}
		counts.RecoveryHeads = n

		if purgeKeys {
			n, err = deleteWhere(tx, "actor_identity_keys", "ptid = ?", ptid)
			if err != nil {
				return err
			}
			counts.IdentityKeys = n

			n, err = deleteWhere(tx, "actor_signing_key", "actor_ptid = ?", ptid)
			if err != nil {
				return err
			}
			counts.SigningKeys = n
		}
		return nil
	})
	if err != nil {
		return domain.ActorMaintenanceCounts{}, err
	}
	return counts, nil
}

// deleteWhere runs a parameterized hard DELETE and reports affected rows.
// Raw SQL is intentional: verification/enrollment tables must be physically
// removed so re-enrollment does not collide with soft-deleted unique rows.
// table and where are compile-time constants supplied by this package.
func deleteWhere(tx *gorm.DB, table, where string, args ...any) (int64, error) {
	res := tx.Exec("DELETE FROM "+table+" WHERE "+where, args...)
	if res.Error != nil {
		return 0, res.Error
	}
	return res.RowsAffected, nil
}
