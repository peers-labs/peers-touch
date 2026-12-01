import { expect, it } from 'vitest';
import { parseAgentAttachmentSource } from './agentAttachmentSource';

it.each(['AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE', 'AGENT_ATTACHMENT_SOURCE_SIDE_AFTER'])(
  'preserves the original %s artifact through the generated source boundary',
  (side) => {
    expect(parseAgentAttachmentSource({
      workspace_relative_path: 'src/a.rs', source_sha256: 'a'.repeat(64), side,
      source_artifact_id: 'original', start_line: 2, end_line: 2,
    })).toMatchObject({ side, source_artifact_id: 'original', start_line: 2, end_line: 2 });
  },
);

it('rejects a tool side without its original or with a Git revision, and workspace sides claiming an artifact', () => {
  const source = {
    workspace_relative_path: 'src/a.rs', source_sha256: 'a'.repeat(64),
    side: 'AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE', start_line: 2, end_line: 2,
  };
  expect(parseAgentAttachmentSource(source)).toBeNull();
  expect(parseAgentAttachmentSource({ ...source, source_artifact_id: 'original', source_revision: 'b'.repeat(40) })).toBeNull();
  expect(parseAgentAttachmentSource({ ...source, source_artifact_id: 'original', side: 'AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE' })).toBeNull();
});
