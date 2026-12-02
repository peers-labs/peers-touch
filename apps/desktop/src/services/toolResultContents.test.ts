import { create } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { TurnArtifactSchema, ToolResultResourceSchema } from '../gen/proto/domain/agent/agent_pb';
import { projectTurnArtifact } from '../store/chatArtifacts';
import { matchesToolResultResource, readToolResultContents } from './toolResultContents';

const resource = {
  artifact_id: 'original', name: 'output.txt', mime_type: 'text/plain', size: '8', sha256: 'a'.repeat(64),
};
const original = JSON.stringify({
  toolName: 'mcp_fixture', callId: 'call', output: { contents: { items: [{ text: 'summary' }, { resource }] } },
});

describe('original typed tool content', () => {
  it('decodes proto text/resources and rejects a foreign or malformed result', () => {
    const contents = readToolResultContents(original, 'mcp_fixture', 'call');
    expect(contents?.items[0].content).toEqual({ case: 'text', value: 'summary' });
    expect(contents?.items[1].content.case).toBe('resource');
    expect(readToolResultContents(original, 'mcp_other', 'call')).toBeUndefined();
    expect(readToolResultContents(original, 'mcp_fixture', 'other')).toBeUndefined();
    for (const items of [
      [{ text: '原'.repeat(3_000) }], [{ resource }, { resource }], [{ text: 'x', resource }],
      [{ resource: { ...resource, sha256: 'forged' } }], [{}],
    ]) {
      expect(readToolResultContents(JSON.stringify({
        toolName: 'mcp_fixture', callId: 'call', output: { contents: { items } },
      }), 'mcp_fixture', 'call')).toBeUndefined();
    }
  });

  it('resolves a reference only to matching original receipt metadata', () => {
    const ref = create(ToolResultResourceSchema, {
      artifactId: 'original', name: 'output.txt', mimeType: 'text/plain', size: 8n, sha256: 'a'.repeat(64),
    });
    const artifact = projectTurnArtifact(create(TurnArtifactSchema, {
      artifactId: ref.artifactId, name: ref.name, mimeType: ref.mimeType, size: ref.size, sha256: ref.sha256,
      conversationId: 'topic', turnId: 'turn', toolCallId: 'call', kind: 1,
      locator: { clientDeviceId: 'device', clientLocalRef: 'original' },
      toolSource: {
        conversationId: 'topic', turnId: 'turn', toolCallId: 'call', deviceId: 'device',
        attemptId: 'attempt', requestId: 'request', capabilitySessionId: 'session', fencingToken: 1n, role: 6,
      },
    }), 'device', 'topic');
    expect(matchesToolResultResource(ref, artifact, 'topic', 'turn', 'call')).toBe(true);
    for (const patch of [{ sha256: 'b'.repeat(64) }, { size: 9 }, { mimeType: 'image/png' },
      { conversationId: 'foreign' }, { toolSource: undefined }]) {
      expect(matchesToolResultResource(ref, { ...artifact, ...patch }, 'topic', 'turn', 'call')).toBe(false);
    }
  });
});
