-- +migrate Up

-- PPL-D11 plugin enrollment tokens (2026-12-09). Additive only: old binaries
-- ignore the new installation columns and default enrollment_required=false.

ALTER TABLE agent_provider_plugin_installations
    ADD COLUMN IF NOT EXISTS enrollment_required BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS enrolled_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_enrollment_id TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS agent_provider_plugin_enrollment_tokens (
    token_id         VARCHAR(32) PRIMARY KEY,
    token_hash       CHAR(64) NOT NULL,
    token_ciphertext TEXT NOT NULL,
    key_version      VARCHAR(64) NOT NULL,
    plugin_id        TEXT NOT NULL,
    version          TEXT NOT NULL,
    installation_id  VARCHAR(36) NOT NULL,
    scopes           JSONB NOT NULL DEFAULT '["plugin.enroll"]',
    status           TEXT NOT NULL CHECK (status IN ('active', 'rotated', 'revoked')),
    created_by       TEXT NOT NULL DEFAULT '',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at     TIMESTAMPTZ,
    rotated_at       TIMESTAMPTZ,
    revoked_at       TIMESTAMPTZ,
    grace_until      TIMESTAMPTZ,
    expires_at       TIMESTAMPTZ,
    revoke_reason    TEXT NOT NULL DEFAULT ''
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollment_token_hash
    ON agent_provider_plugin_enrollment_tokens (token_hash);

-- At most one active token per installation generation.
CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollment_token_active_per_installation
    ON agent_provider_plugin_enrollment_tokens (installation_id)
    WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_enrollment_token_installation
    ON agent_provider_plugin_enrollment_tokens (installation_id);

CREATE INDEX IF NOT EXISTS idx_enrollment_token_plugin_status
    ON agent_provider_plugin_enrollment_tokens (plugin_id, version, status);

-- +migrate Down

DROP INDEX IF EXISTS idx_enrollment_token_plugin_status;
DROP INDEX IF EXISTS idx_enrollment_token_installation;
DROP INDEX IF EXISTS uq_enrollment_token_active_per_installation;
DROP INDEX IF EXISTS uq_enrollment_token_hash;
DROP TABLE IF EXISTS agent_provider_plugin_enrollment_tokens;

ALTER TABLE agent_provider_plugin_installations
    DROP COLUMN IF EXISTS last_enrollment_id,
    DROP COLUMN IF EXISTS enrolled_at,
    DROP COLUMN IF EXISTS enrollment_required;
