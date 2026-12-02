import {
  api,
  type AgentAttachmentRefInput,
  type AgentAttachmentSourceInput,
  type AgentWorkspaceFile,
} from './desktop_api';
import { isArtifactDocument } from './artifactDocument';

export interface AgentAttachmentScope {
  conversationId: string;
  assertCurrent?: () => void;
}

const AGENT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

/** Existing text input adapter keeps source bytes intact; it never executes a format. */
export async function normalizeAgentAttachmentFile(file: File): Promise<File> {
  if (['image/png', 'application/pdf', 'text/plain'].includes(file.type)) return file;
  if (!isArtifactDocument(file.name) || file.size > AGENT_ATTACHMENT_MAX_BYTES) return file;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.includes(0)) throw new Error('chat.input.fileNotText');
  new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return new File([bytes], file.name, { type: 'text/plain' });
}

export interface WorkspaceLineSelection {
  startLine: number;
  endLine: number;
}

/** Preserve line terminators and Unicode bytes, including the final selected newline. */
export function selectWorkspaceLines(content: string, selection: WorkspaceLineSelection): string {
  const lines = content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const { startLine, endLine } = selection;
  if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine)
    || startLine < 1 || endLine < startLine || endLine > lines.length) {
    throw new Error('chat.input.invalidLineRange');
  }
  return lines.slice(startLine - 1, endLine).join('');
}

export function workspaceSnapshotAttachment(
  snapshot: AgentWorkspaceFile, selection?: WorkspaceLineSelection,
): { file: File; source: AgentAttachmentSourceInput } {
  if (snapshot.truncated) throw new Error('chat.input.fileTruncated');
  const content = selection ? selectWorkspaceLines(snapshot.content, selection) : snapshot.content;
  return {
    file: new File([content], snapshot.path.split('/').pop() || snapshot.path, { type: 'text/plain' }),
    source: {
      workspace_relative_path: snapshot.path,
      source_sha256: snapshot.sha256,
      side: snapshot.side === 'base' ? 'AGENT_ATTACHMENT_SOURCE_SIDE_BASE' : 'AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE',
      source_revision: snapshot.revision,
      start_line: selection?.startLine ?? 0,
      end_line: selection?.endLine ?? 0,
    },
  };
}

export function toolSnapshotAttachment(
  snapshot: { id: string; name: string; sha256: string; side: 'before' | 'after' },
  path: string, content: string, selection: WorkspaceLineSelection,
): { file: File; source: AgentAttachmentSourceInput } {
  return {
    file: new File([selectWorkspaceLines(content, selection)], snapshot.name, { type: 'text/plain' }),
    source: {
      workspace_relative_path: path, source_sha256: snapshot.sha256,
      side: snapshot.side === 'before' ? 'AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE' : 'AGENT_ATTACHMENT_SOURCE_SIDE_AFTER',
      source_revision: '', source_artifact_id: snapshot.id,
      start_line: selection.startLine, end_line: selection.endLine,
    },
  };
}

export async function readWorkspaceAttachment(
  path: string, expectedRoot: string, selection?: WorkspaceLineSelection,
  snapshot?: { sha256?: string; side?: 'worktree' | 'base'; revision?: string },
): Promise<{ file: File; source: AgentAttachmentSourceInput }> {
  // Resolve the existing authorized root on both sides of the read. A search
  // result never grants access to a replacement workspace.
  const before = await api.agentWorkspaceFsList('');
  if (before.root !== expectedRoot) throw new Error('chat.input.workspaceChanged');
  const file = await api.agentWorkspaceFsRead(path, {
    expectedRoot, expectedSha256: snapshot?.sha256, side: snapshot?.side, revision: snapshot?.revision,
  });
  const after = await api.agentWorkspaceFsList('');
  if (after.root !== expectedRoot) throw new Error('chat.input.workspaceChanged');
  if (file.root !== expectedRoot) throw new Error('chat.input.workspaceChanged');
  return workspaceSnapshotAttachment(file, selection);
}

function requirePortableConversationId(conversationId: string): string {
  const normalized = conversationId.trim();
  if (!normalized || normalized.startsWith('draft:')) {
    throw new Error('agent.errors.attachmentRejected');
  }
  return normalized;
}

export async function uploadAgentAttachmentFile(
  scope: AgentAttachmentScope,
  file: File,
  source?: AgentAttachmentSourceInput,
): Promise<AgentAttachmentRefInput> {
  const conversationId = requirePortableConversationId(scope.conversationId);
  scope.assertCurrent?.();
  if (!['image/png', 'application/pdf', 'text/plain'].includes(file.type)) {
    file = await normalizeAgentAttachmentFile(file);
  }
  scope.assertCurrent?.();
  if (
    file.size <= 0
    || file.size > AGENT_ATTACHMENT_MAX_BYTES
    || !['image/png', 'application/pdf', 'text/plain'].includes(file.type)
  ) {
    throw new Error('agent.errors.attachmentRejected');
  }
  scope.assertCurrent?.();
  const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
  scope.assertCurrent?.();
  const ref = await api.ossUploadAgentAttachmentBytes({
    filename: file.name,
    mime_type: file.type || 'application/octet-stream',
    bytes,
    conversation_id: conversationId,
  });
  return source ? { ...ref, source } : ref;
}

export async function deleteAgentAttachment(
  attachment: AgentAttachmentRefInput,
): Promise<void> {
  await api.ossDeleteAgentAttachment(attachment.object_ref);
}
