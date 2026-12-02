import { ToolArtifactRole } from '../gen/proto/domain/agent/agent_pb';
import { useChatArtifactStore, type ChatFileArtifact } from '../store/chatArtifacts';
import type { ToolCallInfo } from '../store/chat';
import { toolSnapshotAttachment, uploadAgentAttachmentFile, type WorkspaceLineSelection } from './agentAttachments';
import { verifyWorkspaceDiffSelection } from './workspaceSource';

/** Read through the existing original-resource owner. This adapter returns an
 * attachment; it neither owns drafts nor sends or queues input. */
export async function prepareToolSnapshotSelection(
  artifact: ChatFileArtifact, call: ToolCallInfo | undefined,
  selection: WorkspaceLineSelection, assertCurrent: () => void, diff?: string,
) {
  assertCurrent();
  const role = artifact.toolSource?.role;
  if (artifact.size > 8 * 1024 * 1024
    || (role !== ToolArtifactRole.BEFORE && role !== ToolArtifactRole.AFTER)) {
    throw new Error('chat.input.sourceSnapshotUnavailable');
  }
  let path: string;
  try {
    const args: unknown = JSON.parse(call?.args ?? '');
    if (call?.id !== artifact.toolCallId || !args || typeof args !== 'object'
      || !('path' in args) || typeof args.path !== 'string') throw new Error();
    path = args.path;
  } catch { throw new Error('chat.input.sourceSnapshotUnavailable'); }
  let offset = 0;
  const pages: string[] = [];
  do {
    assertCurrent();
    await useChatArtifactStore.getState().preview(artifact, artifact.conversationId, offset);
    assertCurrent();
    const page = useChatArtifactStore.getState().previews[artifact.id];
    const complete = offset === 0 && page?.byteOffset === undefined;
    if (page?.text === undefined || page.error || (!complete && page.byteOffset !== offset)) {
      throw new Error('chat.input.sourceSnapshotUnavailable');
    }
    pages.push(page.text);
    if (complete || page.nextByteOffset === null) break;
    if (page.nextByteOffset === undefined || page.nextByteOffset <= offset) {
      throw new Error('chat.input.sourceSnapshotUnavailable');
    }
    offset = page.nextByteOffset;
  } while (offset < artifact.size);
  const original = pages.join('');
  const bytes = new TextEncoder().encode(original);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  assertCurrent();
  if (bytes.length !== artifact.size || hash !== artifact.sha256) {
    throw new Error('chat.input.sourceSnapshotUnavailable');
  }
  const side = role === ToolArtifactRole.BEFORE ? 'before' : 'after';
  if (diff) verifyWorkspaceDiffSelection(diff, original, side === 'before' ? 'base' : 'worktree', selection);
  const captured = toolSnapshotAttachment({ ...artifact, side }, path, original, selection);
  // Station validates against this original copy at attachment admission.
  if (!artifact.stationObjectRef) await useChatArtifactStore.getState().upload(artifact.conversationId, artifact.id);
  assertCurrent();
  return uploadAgentAttachmentFile({
    conversationId: artifact.conversationId, assertCurrent,
  }, captured.file, captured.source);
}
