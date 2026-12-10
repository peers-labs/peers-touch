-- +migrate Up

-- Managed external Provider plugin lifecycle ledger (PPL-20261208).
-- One row per (plugin_id, version). The GORM AutoMigrate model owns the table
-- and the composite unique index; the partial indexes encode the lifecycle
-- state-machine invariants and are also created idempotently by
-- MigrateProviderPluginIndexes at Agent subserver startup.

CREATE TABLE IF NOT EXISTS agent_provider_plugin_installations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    plugin_id       TEXT NOT NULL,
    version         TEXT NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('model', 'runtime')),
    name            TEXT NOT NULL DEFAULT '',
    manifest_json   JSONB,
    archive_sha256  TEXT NOT NULL DEFAULT '',
    package_path    TEXT NOT NULL,
    entry_path      TEXT NOT NULL,
    capabilities    JSONB,
    protocols       JSONB,
    status          TEXT NOT NULL,
    last_error      TEXT NOT NULL DEFAULT 'none',
    restart_count   INTEGER NOT NULL DEFAULT 0,
    installed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    activated_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_provider_plugin_version UNIQUE (plugin_id, version)
);

CREATE INDEX IF NOT EXISTS idx_provider_plugin_status
    ON agent_provider_plugin_installations (status);

-- At most one live generation (active or crash-restarting degraded) per plugin.
CREATE UNIQUE INDEX IF NOT EXISTS uq_provider_plugin_active_one
    ON agent_provider_plugin_installations (plugin_id)
    WHERE status IN ('active', 'degraded');

-- At most one in-flight probe per plugin; a new version may probe while the
-- previous generation remains active (blue/green coexistence).
CREATE UNIQUE INDEX IF NOT EXISTS uq_provider_plugin_probing_one
    ON agent_provider_plugin_installations (plugin_id)
    WHERE status = 'probing';

-- +migrate Down

DROP INDEX IF EXISTS uq_provider_plugin_probing_one;
DROP INDEX IF EXISTS uq_provider_plugin_active_one;
DROP INDEX IF EXISTS idx_provider_plugin_status;
DROP TABLE IF EXISTS agent_provider_plugin_installations;
