-- +migrate Up

-- Long-term local tool default-access + permission-mode alignment
-- (20261223-local-tool-default-access-and-permission-modes.md §3.5).
--
-- One remembered authorization per actor + canonical workspace root + resource
-- prefix/fingerprint. The pure matching/adjudication semantics live in
-- domain/intervention; this ledger only stores rows. Grants never widen the
-- canonical root, and blacklist/out-of-root/always-audit calls are refused at
-- the domain layer regardless of the stored prefix.
CREATE TABLE IF NOT EXISTS agent_tool_grants (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id          TEXT NOT NULL,
    device_id         TEXT NOT NULL DEFAULT '',
    root              TEXT NOT NULL,
    family            TEXT NOT NULL CHECK (family IN ('file', 'shell')),
    capability        TEXT NOT NULL DEFAULT '',
    scope             TEXT NOT NULL CHECK (scope IN ('ONCE', 'SESSION', 'WORKSPACE')),
    prefix            TEXT NOT NULL DEFAULT '',
    fingerprint       TEXT NOT NULL DEFAULT '',
    status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    source_request_id TEXT NOT NULL DEFAULT '',
    batch_id          TEXT NOT NULL DEFAULT '',
    reason            TEXT NOT NULL DEFAULT '',
    expires_at        TIMESTAMPTZ,
    revoked_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Active-grant lookup by actor + canonical root.
CREATE INDEX IF NOT EXISTS idx_agent_tool_grants_actor_root
    ON agent_tool_grants (actor_id, root, status);

CREATE INDEX IF NOT EXISTS idx_agent_tool_grants_status
    ON agent_tool_grants (status);

-- Expiry sweeps.
CREATE INDEX IF NOT EXISTS idx_agent_tool_grants_expires
    ON agent_tool_grants (expires_at)
    WHERE expires_at IS NOT NULL;

-- +migrate Down

DROP INDEX IF EXISTS idx_agent_tool_grants_expires;
DROP INDEX IF EXISTS idx_agent_tool_grants_status;
DROP INDEX IF EXISTS idx_agent_tool_grants_actor_root;
DROP TABLE IF EXISTS agent_tool_grants;
