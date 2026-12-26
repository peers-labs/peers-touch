-- +migrate Up

-- Opaque resource-scoped grants for desktop local workspaces
-- (20261223-local-tool-default-access-and-permission-modes.md §3.5/§3.6).
--
-- The desktop worker never sends a local absolute root path to Station; it
-- declares an opaque resource_ref (see agent_client_capability_resource_grants).
-- Remember grants for those capabilities bind actor + device + resource_ref +
-- capability + an argument fingerprint instead of a canonical root/prefix.
-- The existing root column stays NOT NULL for server sandbox/placement rows
-- and is stored as '' for opaque rows; resource_ref is '' for root-mode rows.
-- Matching semantics live in domain/intervention; neither mode can cross
-- identities, and the device-side Rust runtime remains the path containment
-- hard boundary.
ALTER TABLE agent_tool_grants
    ADD COLUMN IF NOT EXISTS resource_ref TEXT NOT NULL DEFAULT '';

-- Opaque resource lookup (actor + device + resource_ref + status).
CREATE INDEX IF NOT EXISTS idx_agent_tool_grants_actor_resource
    ON agent_tool_grants (actor_id, resource_ref, status);

-- +migrate Down

DROP INDEX IF EXISTS idx_agent_tool_grants_actor_resource;
ALTER TABLE agent_tool_grants DROP COLUMN IF EXISTS resource_ref;
