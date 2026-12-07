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

it.each(['logical_artifact_version_id', 'logicalArtifactVersionId'])('keeps exact version provenance through %s', (key) => {
  const source = { [key]: 'original-v1', source_sha256: 'a'.repeat(64) };
  expect(parseAgentAttachmentSource(source)).toMatchObject({
    logical_artifact_version_id: 'original-v1', source_sha256: 'a'.repeat(64),
    side: 'AGENT_ATTACHMENT_SOURCE_SIDE_UNSPECIFIED', workspace_relative_path: '',
  });
  for (const mixed of [
    { workspace_relative_path: 'report.md' }, { source_artifact_id: 'tool' },
    { source_revision: 'b'.repeat(40) }, { start_line: 1, end_line: 1 },
    { side: 'AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE' },
  ]) expect(parseAgentAttachmentSource({ ...source, ...mixed })).toBeNull();
});
