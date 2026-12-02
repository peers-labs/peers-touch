import { File as NodeFile } from 'node:buffer';
import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { create } from '@bufbuild/protobuf';
import { ToolArtifactRole, TurnArtifactSchema } from '../gen/proto/domain/agent/agent_pb';
import { projectTurnArtifact, useChatArtifactStore } from '../store/chatArtifacts';
import { useChatStore } from '../store/chat';
import { useSessionStore } from '../store/session';
import { api, type AgentAttachmentRefInput } from './desktop_api';
import { prepareToolSnapshotSelection } from './toolSnapshotSelection';

afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  useChatArtifactStore.getState().clear();
  useChatStore.setState({ messages: [], currentSessionKey: '', composerDrafts: {}, composerAttachments: {} });
});

function fixture() {
  vi.stubGlobal('File', NodeFile);
  const original = 'first\r\n二\r\nlast';
  const bytes = new TextEncoder().encode(original);
  const artifact = projectTurnArtifact(create(TurnArtifactSchema, {
    artifactId: 'before', conversationId: 'topic', turnId: 'turn', toolCallId: 'call',
    name: 'a.rs', kind: 1, mimeType: 'text/plain', size: BigInt(bytes.length),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    locator: { clientLocalRef: 'before', clientDeviceId: 'device', stationObjectRef: 'original' },
    toolSource: {
      conversationId: 'topic', turnId: 'turn', toolCallId: 'call', deviceId: 'device',
      attemptId: 'attempt', requestId: 'request', capabilitySessionId: 'session', fencingToken: 7n, role: 4,
    },
  }), 'device', 'topic');
  useChatArtifactStore.setState({ byConversationId: { topic: [artifact] } });
  const call = { id: 'call', name: 'local_file_edit', args: '{"path":"src/a.rs"}' };
  useChatStore.setState({
    currentSessionKey: 'topic', composerDrafts: { topic: 'existing instruction' },
    messages: [{ id: 'message', role: 'assistant', content: '', timestamp: 1, toolCalls: [call] }],
  });
  const read = vi.spyOn(api, 'previewAgentTurnArtifact').mockImplementation(async (_, scope) => {
    const offset = scope.byte_offset ?? 0;
    // Two real byte pages; the reader's source/range checks remain active.
    const page = bytes.slice(offset, offset === 0 ? 7 : bytes.length);
    return {
      mime_type: 'text/plain', base64: Buffer.from(page).toString('base64'), byte_offset: offset,
      next_byte_offset: offset + page.length < bytes.length ? offset + page.length : null,
      total_size: bytes.length, sha256: artifact.sha256,
      range_sha256: createHash('sha256').update(page).digest('hex'),
    };
  });
  const ref: AgentAttachmentRefInput = {
    attachment_id: 'selection', object_ref: 'oss:selected', mime_type: 'text/plain',
    size_bytes: 5, checksum: 'sha256:selected', filename: 'a.rs', authorization_scope: 'conversation:topic',
    expires_at: '2027-01-01T00:00:00Z', extracted_content_ref: '',
  };
  const upload = vi.spyOn(api, 'ossUploadAgentAttachmentBytes').mockResolvedValue(ref);
  return { artifact, call, read, upload };
}

it('reads immutable original pages and stages exact Before lines with feedback beside the latest draft', async () => {
  const { artifact, read, upload } = fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const originalRead = read.getMockImplementation()!;
  read.mockImplementation(async (...args) => { await gate; return originalRead(...args); });
  const pending = useChatStore.getState().stageArtifactSelection(
    artifact, { startLine: 2, endLine: 2 }, 'change these lines',
  );
  useChatStore.getState().setComposerDraft('topic', 'edited while reading');
  release();
  await pending;
  expect(upload.mock.calls[0][0].bytes).toEqual([...new TextEncoder().encode('二\r\n')]);
  expect(read.mock.calls.map((call) => call[1].byte_offset)).toEqual([0, 7]);
  expect(useChatStore.getState().composerAttachments.topic[0].source).toMatchObject({
    source_artifact_id: 'before', side: 'AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE', start_line: 2, end_line: 2,
  });
  expect(useChatStore.getState().composerDrafts.topic).toBe('edited while reading\nchange these lines');
});

it.each([
  { role: ToolArtifactRole.BEFORE, side: 'BEFORE' },
  { role: ToolArtifactRole.AFTER, side: 'AFTER' },
])('stages a complete original $side document without requiring a partial-page cursor', async ({ role, side }) => {
  const { artifact, read, upload } = fixture();
  artifact.toolSource!.role = role;
  const original = 'first\r\n二\r\nlast';
  read.mockResolvedValue({
    mime_type: 'text/plain', base64: Buffer.from(original).toString('base64'),
    byte_offset: 0, next_byte_offset: null, total_size: artifact.size,
    sha256: artifact.sha256, range_sha256: artifact.sha256,
  });
  await useChatStore.getState().stageArtifactSelection(
    artifact, { startLine: 2, endLine: 2 }, 'review this original line',
  );
  expect(read).toHaveBeenCalledOnce();
  expect(useChatArtifactStore.getState().previews[artifact.id]).toEqual({
    text: original, mimeType: 'text/plain', loading: false,
  });
  expect(upload.mock.calls[0][0].bytes).toEqual([...new TextEncoder().encode('二\r\n')]);
  expect(useChatStore.getState().composerAttachments.topic[0].source).toMatchObject({
    source_artifact_id: artifact.id, side: `AGENT_ATTACHMENT_SOURCE_SIDE_${side}`,
    start_line: 2, end_line: 2,
  });
  expect(useChatStore.getState().composerDrafts.topic).toBe('existing instruction\nreview this original line');
});

it('rejects a retired account before upload and rejects a different displayed diff', async () => {
  const { artifact, call, upload } = fixture();
  const epoch = useSessionStore.getState().sessionEpoch;
  let current = true;
  const pending = prepareToolSnapshotSelection(artifact, call, { startLine: 2, endLine: 2 }, () => {
    if (!current) throw new Error('retired');
  });
  current = false;
  await expect(pending).rejects.toThrow('retired');
  expect(upload).not.toHaveBeenCalled();
  await expect(prepareToolSnapshotSelection(artifact, call, { startLine: 2, endLine: 2 }, () => {},
    '@@ -2,1 +2,1 @@\n-other\n+new')).rejects.toThrow('workspaceChanged');
  expect(upload).not.toHaveBeenCalled();
  expect(useSessionStore.getState().sessionEpoch).toBe(epoch);
});
