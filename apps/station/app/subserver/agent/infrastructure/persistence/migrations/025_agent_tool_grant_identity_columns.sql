-- +migrate Up

-- Align identifier columns with migration 021 after GORM created the table
-- from the historical varchar(64) model. Actor PTIDs exceed 64 characters.
ALTER TABLE agent_tool_grants ALTER COLUMN actor_id TYPE TEXT;
ALTER TABLE agent_tool_grants ALTER COLUMN device_id TYPE TEXT;
ALTER TABLE agent_tool_grants ALTER COLUMN source_request_id TYPE TEXT;
ALTER TABLE agent_tool_grants ALTER COLUMN batch_id TYPE TEXT;

-- +migrate Down

ALTER TABLE agent_tool_grants ALTER COLUMN actor_id TYPE VARCHAR(64) USING actor_id::varchar(64);
ALTER TABLE agent_tool_grants ALTER COLUMN device_id TYPE VARCHAR(64) USING device_id::varchar(64);
ALTER TABLE agent_tool_grants ALTER COLUMN source_request_id TYPE VARCHAR(64) USING source_request_id::varchar(64);
ALTER TABLE agent_tool_grants ALTER COLUMN batch_id TYPE VARCHAR(64) USING batch_id::varchar(64);
