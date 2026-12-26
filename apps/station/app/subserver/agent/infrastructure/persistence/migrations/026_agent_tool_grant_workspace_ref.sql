-- +migrate Up

-- Folder-level WORKSPACE grants for opaque desktop workspaces
-- (20261223-local-tool-default-access-and-permission-modes.md §3.5/§3.6).
--
-- One device workspace declares a distinct resource_ref per capability (the
-- hash includes capability) but shares the deterministic permission_grant_id
-- across those rows. File-family WORKSPACE grants therefore bind the folder
-- identity in workspace_ref and match every file tool/target under it;
-- resource_ref stays populated for audit and remains the exact domain for
-- SESSION and shell grants. Existing rows default to '' and never match a
-- folder lookup.
ALTER TABLE agent_tool_grants
    ADD COLUMN IF NOT EXISTS workspace_ref TEXT NOT NULL DEFAULT '';

-- Folder lookup (actor + device + workspace_ref + status).
CREATE INDEX IF NOT EXISTS idx_agent_tool_grants_actor_workspace
    ON agent_tool_grants (actor_id, workspace_ref, status);

-- +migrate Down

DROP INDEX IF EXISTS idx_agent_tool_grants_actor_workspace;
ALTER TABLE agent_tool_grants DROP COLUMN IF EXISTS workspace_ref;
