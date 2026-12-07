package groupcall

import (
	"context"
	"fmt"
	"os"

	"github.com/peers-labs/peers-touch/station/frame/core/store"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func groupCallDatabase(ctx context.Context, permissions *gorm.DB) (*gorm.DB, error) {
	media := permissions
	if permissions.Dialector.Name() == "sqlite" {
		var err error
		media, err = store.GetRDS(ctx, store.WithRDSDBName("groupcall"))
		if err != nil {
			return nil, fmt.Errorf("groupcall requires independent SQLite persistence: %w", err)
		}
	}
	if err := initializeGrantPersistence(ctx, permissions, media); err != nil {
		return nil, err
	}
	return media, nil
}

// Media commits must survive a permission rollback. Two connections to the
// same SQLite file still share its writer lock and cannot provide that fence.
func initializeGrantPersistence(ctx context.Context, permissions, media *gorm.DB) error {
	permissionPool, err := permissions.DB()
	if err != nil {
		return err
	}
	mediaPool, err := media.DB()
	if err != nil {
		return err
	}
	if permissions.Dialector.Name() == "sqlite" {
		if media.Dialector.Name() != "sqlite" || permissionPool == mediaPool {
			return fmt.Errorf("groupcall SQLite persistence must use a separate database")
		}
		source, err := sqliteMainFile(ctx, permissions)
		if err != nil {
			return err
		}
		target, err := sqliteMainFile(ctx, media)
		if err != nil {
			return err
		}
		if source != "" && target != "" {
			left, leftErr := os.Stat(source)
			right, rightErr := os.Stat(target)
			if source == target || (leftErr == nil && rightErr == nil && os.SameFile(left, right)) {
				return fmt.Errorf("groupcall SQLite persistence shares the permission database file")
			}
		}
	} else if permissionPool == mediaPool && mediaPool.Stats().MaxOpenConnections == 1 {
		return fmt.Errorf("groupcall persistence requires concurrent independent commits")
	}
	if err := media.WithContext(ctx).AutoMigrate(&endpointGrant{}, &invitationDecision{}); err != nil {
		return fmt.Errorf("initialize groupcall grant persistence: %w", err)
	}
	if permissionPool == mediaPool {
		return nil
	}
	// The service is not registered or started yet. Commit the complete copy
	// first, then remove the former owner tables. On a source-commit failure a
	// retry keeps newer target rows instead of overwriting durable tombstones.
	return permissions.WithContext(ctx).Transaction(func(source *gorm.DB) error {
		if err := media.WithContext(ctx).Transaction(func(target *gorm.DB) error {
			if err := copyMediaRows[endpointGrant](source, target); err != nil {
				return err
			}
			return copyMediaRows[invitationDecision](source, target)
		}); err != nil {
			return err
		}
		for _, model := range []any{&endpointGrant{}, &invitationDecision{}} {
			if source.Migrator().HasTable(model) {
				if err := source.Migrator().DropTable(model); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

func sqliteMainFile(ctx context.Context, db *gorm.DB) (string, error) {
	var databases []struct {
		Name string
		File string
	}
	if err := db.WithContext(ctx).Raw("PRAGMA database_list").Scan(&databases).Error; err != nil {
		return "", err
	}
	for _, database := range databases {
		if database.Name == "main" {
			return database.File, nil
		}
	}
	return "", fmt.Errorf("SQLite main database is unavailable")
}

func copyMediaRows[T any](source, target *gorm.DB) error {
	model := new(T)
	if !source.Migrator().HasTable(model) {
		return nil
	}
	rows, err := source.Model(model).Rows()
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var row T
		if err := source.ScanRows(rows, &row); err != nil {
			return err
		}
		result := target.Clauses(clause.OnConflict{DoNothing: true}).Create(&row)
		if result.Error != nil {
			return result.Error
		}
		if grant, ok := any(&row).(*endpointGrant); ok && result.RowsAffected == 0 {
			var current endpointGrant
			if err := target.Where("grant_id = ? AND side = ?", grant.GrantID, grant.Side).Take(&current).Error; err != nil {
				return err
			}
			if !sameGrant(current, *grant) ||
				(current.ParticipantSID != "" && grant.ParticipantSID != "" && current.ParticipantSID != grant.ParticipantSID) {
				return fmt.Errorf("groupcall migration conflicts with a persisted grant binding")
			}
			updates := map[string]any{}
			if grant.Status == grantRevoked {
				updates["status"] = grantRevoked
			}
			if grant.Ejected {
				updates["ejected"] = true
			}
			if len(updates) != 0 {
				if err := target.Model(&current).Updates(updates).Error; err != nil {
					return err
				}
			}
		}
	}
	return rows.Err()
}
