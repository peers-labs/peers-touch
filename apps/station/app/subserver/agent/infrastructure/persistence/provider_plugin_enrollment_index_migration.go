package persistence

import "gorm.io/gorm"

// MigrateProviderPluginEnrollmentIndexes creates the partial unique index that
// guarantees at most one active enrollment token per installation generation.
// The fixed-order rotate transaction (old active -> rotated, then insert new
// active) relies on the statement-level predicate. Valid on PostgreSQL and
// SQLite (unit tests); idempotent and run after AutoMigrate at startup.
func MigrateProviderPluginEnrollmentIndexes(db *gorm.DB) error {
	statements := []string{
		`CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollment_token_active_per_installation
			ON agent_provider_plugin_enrollment_tokens (installation_id)
			WHERE status = 'active'`,
		`CREATE INDEX IF NOT EXISTS idx_enrollment_token_plugin_status
			ON agent_provider_plugin_enrollment_tokens (plugin_id, version, status)`,
		`CREATE INDEX IF NOT EXISTS idx_enrollment_token_installation
			ON agent_provider_plugin_enrollment_tokens (installation_id)`,
	}
	for _, stmt := range statements {
		if err := db.Exec(stmt).Error; err != nil {
			return err
		}
	}
	return nil
}
