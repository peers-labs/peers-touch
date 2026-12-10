package persistence

import "gorm.io/gorm"

// MigrateProviderPluginIndexes creates the partial unique indexes that make
// the managed plugin lifecycle's blue/green switch safe. GORM AutoMigrate
// creates the table and the composite (plugin_id, version) unique index from
// model tags; these partial indexes encode the state-machine invariants and
// are expressed as raw SQL because GORM tags cannot represent WHERE clauses.
//
// The DDL is valid on both PostgreSQL (production) and SQLite (unit tests).
// It is idempotent and runs after AutoMigrate at Agent subserver startup.
func MigrateProviderPluginIndexes(db *gorm.DB) error {
	statements := []string{
		// At most one live generation (active or crash-restarting degraded)
		// per plugin. The fixed-order switch transaction moves the old
		// generation to disabled before the new probing row becomes active.
		`CREATE UNIQUE INDEX IF NOT EXISTS uq_provider_plugin_active_one
			ON agent_provider_plugin_installations (plugin_id)
			WHERE status IN ('active', 'degraded')`,
		// At most one in-flight probe per plugin; a new version may probe while
		// the previous generation remains active (blue/green coexistence).
		`CREATE UNIQUE INDEX IF NOT EXISTS uq_provider_plugin_probing_one
			ON agent_provider_plugin_installations (plugin_id)
			WHERE status = 'probing'`,
		`CREATE INDEX IF NOT EXISTS idx_provider_plugin_status
			ON agent_provider_plugin_installations (status)`,
	}
	for _, stmt := range statements {
		if err := db.Exec(stmt).Error; err != nil {
			return err
		}
	}
	return nil
}
