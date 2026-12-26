-- +migrate Up

-- Bind SESSION grants to the conversation that approved them
-- (20261223-local-tool-default-access-and-permission-modes.md §3.5).
-- WORKSPACE grants stay unbound (actor + canonical root) and therefore keep
-- conversation_id NULL; SESSION rows carry the approving conversation id and
-- only match that same conversation. The ActiveForRoot predicate enforces
-- this fail-closed semantics; this column never widens root containment.
ALTER TABLE agent_tool_grants
    ADD COLUMN IF NOT EXISTS conversation_id VARCHAR(36);

-- Conversation-aware active-grant lookup (actor + canonical root + status).
CREATE INDEX IF NOT EXISTS idx_agent_tool_grants_actor_root_conv
    ON agent_tool_grants (actor_id, root, status, conversation_id);

-- Pin the host-known canonical workspace root onto the tool batch at
-- proposal time so the later approval-decision transaction can anchor a
-- durable grant without trusting model-supplied cwd/root arguments
-- (design §3.6.2). Empty means the host never reported a root; remember
-- must then fail closed while the single-call approval still stands.
ALTER TABLE agent_tool_batches
    ADD COLUMN IF NOT EXISTS workspace_root TEXT NOT NULL DEFAULT '';

-- +migrate Down

ALTER TABLE agent_tool_batches DROP COLUMN IF EXISTS workspace_root;
DROP INDEX IF EXISTS idx_agent_tool_grants_actor_root_conv;
ALTER TABLE agent_tool_grants DROP COLUMN IF EXISTS conversation_id;
