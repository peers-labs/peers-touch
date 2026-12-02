import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import {
  ToolResultContentsSchema, type ToolResultContents, type ToolResultResource,
} from '../gen/proto/domain/agent/agent_pb';
import type { ChatFileArtifact } from '../store/chatArtifacts';

/** Decode only the original qualified result. The artifact Store owns bytes. */
export function readToolResultContents(
  result: string | undefined, toolName: string, toolCallId: string,
): ToolResultContents | undefined {
  if (!result) return undefined;
  try {
    const raw: unknown = JSON.parse(result);
    if (!raw || typeof raw !== 'object') return undefined;
    const envelope = raw as Record<string, unknown>;
    if (envelope.toolName !== toolName || envelope.callId !== toolCallId
      || !envelope.output || typeof envelope.output !== 'object') return undefined;
    const output = envelope.output as Record<string, unknown>;
    if (!output.contents || typeof output.contents !== 'object') return undefined;
    const contents = fromJson(ToolResultContentsSchema, output.contents as JsonValue);
    if (contents.items.length > 128) return undefined;
    const references = new Set<string>();
    for (const item of contents.items) {
      if (item.content.case === 'text') {
        if (new TextEncoder().encode(item.content.value).length > 8 * 1024) return undefined;
      } else if (item.content.case === 'resource') {
        const resource = item.content.value;
        if (!resource.artifactId || references.has(resource.artifactId)
          || !resource.name || !resource.mimeType || !/^[a-f0-9]{64}$/.test(resource.sha256)) return undefined;
        references.add(resource.artifactId);
      } else {
        return undefined;
      }
    }
    return contents;
  } catch {
    return undefined;
  }
}

export function matchesToolResultResource(
  resource: ToolResultResource, artifact: ChatFileArtifact,
  conversationId: string, turnId: string, toolCallId: string,
): boolean {
  return artifact.id === resource.artifactId && artifact.conversationId === conversationId
    && artifact.turnId === turnId && artifact.toolCallId === toolCallId
    && artifact.toolSource?.conversationId === conversationId && artifact.toolSource.turnId === turnId
    && artifact.toolSource.toolCallId === toolCallId && artifact.name === resource.name
    && BigInt(artifact.size) === resource.size && artifact.sha256 === resource.sha256
    && artifact.mimeType === resource.mimeType;
}
