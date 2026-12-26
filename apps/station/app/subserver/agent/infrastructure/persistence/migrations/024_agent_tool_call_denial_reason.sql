-- +migrate Up

-- Optional user reason for a non-clarification tool denial
-- (20261223-local-tool-default-access-and-permission-modes.md §3.6.5).
-- The reason is never a tool execution result: when continue-without-tool
-- recovery is admitted, the service injects it into the durable denial
-- feedback note so the model can change its approach. Empty for approvals and
-- plain denials; recovery feedback keeps its original exact text when empty.
ALTER TABLE agent_tool_calls
    ADD COLUMN IF NOT EXISTS denial_reason TEXT NOT NULL DEFAULT '';

-- +migrate Down

ALTER TABLE agent_tool_calls DROP COLUMN IF EXISTS denial_reason;
