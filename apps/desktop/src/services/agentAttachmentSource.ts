import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import { AgentAttachmentSourceSchema, AgentAttachmentSourceSide } from '../gen/proto/domain/agent/agent_pb';
import type { AgentAttachmentSourceInput } from './desktop_api';

/** The original protobuf boundary accepts both protobuf JSON field spellings. */
export function parseAgentAttachmentSource(value: unknown): AgentAttachmentSourceInput | null {
  try {
    const source = fromJson(AgentAttachmentSourceSchema, value as JsonValue);
    if (source.logicalArtifactVersionId) {
      if (!/^[0-9a-f]{64}$/.test(source.sourceSha256)
        || source.logicalArtifactVersionId.trim() !== source.logicalArtifactVersionId
        || source.logicalArtifactVersionId.length > 128 || /[\u0000-\u001f\u007f]/.test(source.logicalArtifactVersionId)
        || source.workspaceRelativePath || source.side !== AgentAttachmentSourceSide.UNSPECIFIED
        || source.sourceRevision || source.sourceArtifactId || source.startLine || source.endLine) return null;
      return {
        workspace_relative_path: '', source_sha256: source.sourceSha256,
        side: 'AGENT_ATTACHMENT_SOURCE_SIDE_UNSPECIFIED', source_revision: '',
        start_line: 0, end_line: 0, logical_artifact_version_id: source.logicalArtifactVersionId,
      };
    }
    const toolSnapshot = source.side === AgentAttachmentSourceSide.BEFORE || source.side === AgentAttachmentSourceSide.AFTER;
    if (!source.workspaceRelativePath || !/^[0-9a-f]{64}$/.test(source.sourceSha256)
      || ![AgentAttachmentSourceSide.WORKTREE, AgentAttachmentSourceSide.BASE,
        AgentAttachmentSourceSide.BEFORE, AgentAttachmentSourceSide.AFTER].includes(source.side)
      || (source.startLine === 0) !== (source.endLine === 0) || source.endLine < source.startLine
      || (toolSnapshot && (!source.sourceArtifactId || source.sourceRevision))
      || (!toolSnapshot && source.sourceArtifactId)) return null;
    return {
      workspace_relative_path: source.workspaceRelativePath,
      source_sha256: source.sourceSha256,
      side: ({
        [AgentAttachmentSourceSide.WORKTREE]: 'AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE',
        [AgentAttachmentSourceSide.BASE]: 'AGENT_ATTACHMENT_SOURCE_SIDE_BASE',
        [AgentAttachmentSourceSide.BEFORE]: 'AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE',
        [AgentAttachmentSourceSide.AFTER]: 'AGENT_ATTACHMENT_SOURCE_SIDE_AFTER',
      } as const)[source.side as Exclude<AgentAttachmentSourceSide, AgentAttachmentSourceSide.UNSPECIFIED>],
      source_revision: source.sourceRevision,
      start_line: source.startLine,
      end_line: source.endLine,
      ...(source.sourceArtifactId ? { source_artifact_id: source.sourceArtifactId } : {}),
    };
  } catch {
    return null;
  }
}

export function parseAgentAttachmentSourceJson(value?: string): AgentAttachmentSourceInput | undefined {
  if (!value) return undefined;
  try { return parseAgentAttachmentSource(JSON.parse(value)) ?? undefined; } catch { return undefined; }
}
