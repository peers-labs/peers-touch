import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { BrowserArtifactSourceSchema, ToolArtifactSourceSchema, ListTurnArtifactsResponseSchema, TurnArtifactSchema } from '../gen/proto/domain/agent/agent_pb';
import { api } from '../services/desktop_api';
import { extractMessageArtifacts, type ChatMessage } from './chat';
import { projectTurnArtifact, useChatArtifactStore } from './chatArtifacts';

function assistantMessage(content: string): ChatMessage {
  return {
    id: 'msg-artifact-test',
    role: 'assistant',
    content,
    timestamp: 1781680000000,
  };
}

describe('chat code-block presentations', () => {
  it('extracts code, diagram, and structured presentations from fenced blocks', () => {
    const artifacts = extractMessageArtifacts(assistantMessage([
      'Here are outputs:',
      '```ts',
      'export const value = 1;',
      '```',
      '```mermaid',
      'graph TD; A-->B;',
      '```',
      '```json',
      '{"ok": true}',
      '```',
    ].join('\n')));

    expect(artifacts).toHaveLength(3);
    expect(artifacts.map((artifact) => artifact.kind)).toEqual(['code', 'diagram', 'structured']);
    expect(artifacts.map((artifact) => artifact.language)).toEqual(['ts', 'mermaid', 'json']);
    expect(artifacts[0].messageId).toBe('msg-artifact-test');
  });

  it('classifies plain-text fences (poems/notes/.txt) as documents, not code', () => {
    const artifacts = extractMessageArtifacts(assistantMessage([
      'Here is the text file content:',
      '```text',
      '静夜思',
      '[唐] 李白',
      '床前明月光，疑是地上霜。',
      '```',
    ].join('\n')));

    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({ kind: 'document', language: 'text' });
  });

  it('promotes long markdown answers into document artifacts with message provenance', () => {
    const content = [
      '# Product Brief',
      '',
      'This generated document describes the artifact surface.',
      '',
      '## Goals',
      '',
      'A'.repeat(700),
    ].join('\n');

    const artifacts = extractMessageArtifacts(assistantMessage(content));

    expect(artifacts[0]).toMatchObject({
      id: 'msg-artifact-test:document',
      messageId: 'msg-artifact-test',
      kind: 'document',
      language: 'markdown',
      content,
    });
  });

  it('does not extract artifacts from user messages', () => {
    const artifacts = extractMessageArtifacts({
      ...assistantMessage('```ts\nconst unsafe = false;\n```'),
      role: 'user',
    });

    expect(artifacts).toEqual([]);
  });
});

describe('Station turn artifact projection', () => {
  it.each(['image/png', 'image/jpeg', 'image/webp', 'audio/wav'])(
    'reads a generic %s original using its ToolCall source without a browser source',
    async (mime) => {
      const bytes = new Uint8Array([1, 2, 3, 4]); // Native validates the actual media container before IPC.
      const wire = create(TurnArtifactSchema, {
        artifactId: 'media', conversationId: 'topic', turnId: 'turn', toolCallId: 'call',
        kind: mime.startsWith('image/') ? 2 : 1, name: 'media.bin', mimeType: mime,
        size: BigInt(bytes.length), sha256: createHash('sha256').update(bytes).digest('hex'),
        locator: { clientDeviceId: 'device', clientLocalRef: 'media', stationObjectRef: 'owned-media' },
        toolSource: {
          conversationId: 'topic', turnId: 'turn', toolCallId: 'call', deviceId: 'device',
          attemptId: 'attempt', requestId: 'request', capabilitySessionId: 'session', fencingToken: 3n, role: 6,
        },
      });
      const artifact = projectTurnArtifact(wire, 'remote-device', 'topic');
      expect(artifact.browserSource).toBeUndefined();
      useChatArtifactStore.setState({ byConversationId: { topic: [artifact] } });
      const read = vi.spyOn(api, 'previewAgentTurnArtifact').mockResolvedValue({
        mime_type: mime, base64: Buffer.from(bytes).toString('base64'),
      });
      try {
        await useChatArtifactStore.getState().preview(artifact, 'topic');
        expect(read.mock.calls[0][1].byte_limit).toBeUndefined();
        expect(read.mock.calls[0][1].expected_tool_source?.length).toBeGreaterThan(0);
        expect(useChatArtifactStore.getState().previews.media?.dataUrl).toBe(`data:${mime};base64,AQIDBA==`);
        read.mockResolvedValue({ mime_type: mime, base64: 'AQIDBQ==' });
        await useChatArtifactStore.getState().preview(artifact, 'topic');
        expect(useChatArtifactStore.getState().previews.media?.error).toContain('media changed');
        expect(useChatArtifactStore.getState().previews.media?.dataUrl).toBeUndefined();
      } finally {
        read.mockRestore();
        useChatArtifactStore.getState().clear();
      }
    },
  );

  it('retains original tool scope for authorized reads and rejects a foreign dispatch', async () => {
    const source = create(ToolArtifactSourceSchema, {
      conversationId: 'topic-1', turnId: 'turn-1', attemptId: 'attempt-1', toolCallId: 'call-1',
      deviceId: 'device-1', capabilitySessionId: 'cap-session', requestId: 'request-1', fencingToken: 7n, role: 2,
    });
    const wire = create(TurnArtifactSchema, {
      artifactId: 'log-1', conversationId: 'topic-1', turnId: 'turn-1', toolCallId: 'call-1',
      kind: 1, name: 'stdout.log', mimeType: 'text/plain', size: 3n,
      sha256: createHash('sha256').update('all').digest('hex'),
      locator: { clientLocalRef: 'log-1', clientDeviceId: 'device-1' }, toolSource: source,
    });
    const artifact = projectTurnArtifact(wire, 'device-1', 'topic-1');
    expect(artifact.toolSource).toEqual(source);
    expect(() => projectTurnArtifact({
      ...wire, toolSource: { ...source, deviceId: 'foreign' },
    }, 'device-1', 'topic-1')).toThrow('tool resource source');
    useChatArtifactStore.setState({ byConversationId: { 'topic-1': [artifact] } });
    const read = vi.spyOn(api, 'previewAgentTurnArtifact').mockResolvedValue({
      mime_type: 'text/plain', base64: btoa('all'),
      byte_offset: 0, next_byte_offset: null, total_size: 3, sha256: artifact.sha256,
      range_sha256: artifact.sha256,
    });
    try {
      await useChatArtifactStore.getState().preview(artifact, 'topic-1');
      expect(read).toHaveBeenCalledWith('log-1', expect.objectContaining({
        conversation_id: 'topic-1', expected_tool_source: expect.any(Array),
      }));
      expect(read.mock.calls[0]?.[1].expected_tool_source?.length).toBeGreaterThan(0);
      expect(useChatArtifactStore.getState().previews['log-1']?.text).toBe('all');
      expect(useChatArtifactStore.getState().previews['log-1']?.byteOffset).toBeUndefined();
      read.mockResolvedValue({
        mime_type: 'text/plain', base64: btoa('bad'),
        byte_offset: 0, next_byte_offset: null, total_size: 3, sha256: artifact.sha256,
        range_sha256: createHash('sha256').update('bad').digest('hex'),
      });
      await useChatArtifactStore.getState().preview(artifact, 'topic-1');
      expect(useChatArtifactStore.getState().previews['log-1']?.text).toBeUndefined();
      expect(useChatArtifactStore.getState().previews['log-1']?.error).toContain('document changed');
    } finally {
      read.mockRestore();
      useChatArtifactStore.getState().clear();
    }
  });

  it.each([
    ['catalog.csv', 'text/csv', 'name,count\r\n"original, quoted",2\r\n'],
    ['catalog.json', 'application/json', '{"name":"original","count":2}'],
  ])('exposes the complete bounded %s to the format reader', async (name, mimeType, body) => {
    const sha256 = createHash('sha256').update(body).digest('hex');
    const artifact = projectTurnArtifact(create(TurnArtifactSchema, {
      artifactId: 'document', conversationId: 'topic', turnId: 'turn', toolCallId: 'call',
      name, mimeType, size: BigInt(Buffer.byteLength(body)), sha256,
      locator: { clientLocalRef: 'document', clientDeviceId: 'device' },
      toolSource: {
        conversationId: 'topic', turnId: 'turn', toolCallId: 'call', deviceId: 'device',
        attemptId: 'attempt', requestId: 'request', capabilitySessionId: 'session', fencingToken: 7n, role: 6,
      },
    }), 'device', 'topic');
    useChatArtifactStore.setState({ byConversationId: { topic: [artifact] } });
    const response = {
      mime_type: mimeType, base64: Buffer.from(body).toString('base64'), byte_offset: 0,
      next_byte_offset: null, total_size: artifact.size, sha256, range_sha256: sha256,
    };
    const read = vi.spyOn(api, 'previewAgentTurnArtifact').mockResolvedValue(response);
    try {
      await useChatArtifactStore.getState().preview(artifact, 'topic');
      expect(read.mock.calls[0][1]).toMatchObject({ byte_offset: 0, byte_limit: 65_536 });
      expect(useChatArtifactStore.getState().previews.document).toEqual({ loading: false, text: body, mimeType });
      read.mockResolvedValue({ ...response, mime_type: 'text/html' });
      await useChatArtifactStore.getState().preview(artifact, 'topic');
      expect(useChatArtifactStore.getState().previews.document?.text).toBeUndefined();
      expect(useChatArtifactStore.getState().previews.document?.error).toContain('content type changed');
    } finally {
      read.mockRestore();
      useChatArtifactStore.getState().clear();
    }
  });

  it.each(['device-1', 'device-remote'])('pages a large original from %s without retaining previous page bodies', async (currentDevice) => {
    const bytes = new TextEncoder().encode('原🙂\r\n'.repeat(1_000_000));
    const wire = create(TurnArtifactSchema, {
      artifactId: 'large-log', conversationId: 'topic-1', turnId: 'turn-1', toolCallId: 'call-1',
      kind: 1, name: 'stdout.log', mimeType: 'text/plain', size: BigInt(bytes.length),
      sha256: createHash('sha256').update(bytes).digest('hex'),
      locator: { clientLocalRef: 'large-log', clientDeviceId: 'device-1', stationObjectRef: 'owned-uploaded-log' },
      toolSource: {
        conversationId: 'topic-1', turnId: 'turn-1', toolCallId: 'call-1', deviceId: 'device-1',
        attemptId: 'attempt', requestId: 'request', capabilitySessionId: 'session', fencingToken: 7n, role: 2,
      },
    });
    const artifact = projectTurnArtifact(wire, currentDevice, 'topic-1');
    useChatArtifactStore.setState({ byConversationId: { 'topic-1': [artifact] } });
    const read = vi.spyOn(api, 'previewAgentTurnArtifact').mockImplementation(async (_, scope) => {
      const offset = scope.byte_offset ?? 0;
      const page = bytes.slice(offset, offset + 63_999); // complete original scalars and CRLF
      return {
        mime_type: 'text/plain', base64: Buffer.from(page).toString('base64'),
        byte_offset: offset, next_byte_offset: offset + page.length,
        total_size: bytes.length, sha256: artifact.sha256,
        range_sha256: createHash('sha256').update(page).digest('hex'),
      };
    });
    try {
      expect(bytes.length).toBeGreaterThan(8 * 1024 * 1024);
      await useChatArtifactStore.getState().preview(artifact, 'topic-1');
      const first = useChatArtifactStore.getState().previews[artifact.id];
      expect(first?.error).toBeUndefined();
      expect(first?.text).toBe(new TextDecoder().decode(bytes.slice(0, 63_999)));
      await useChatArtifactStore.getState().preview(artifact, 'topic-1', first?.nextByteOffset ?? 0);
      const second = useChatArtifactStore.getState().previews[artifact.id];
      expect(second?.pageOffsets).toEqual([0, 63_999]);
      expect(second?.byteOffset).toBe(63_999);
      expect(new TextEncoder().encode(second?.text).length).toBe(63_999);
      expect(read.mock.calls[1]?.[1]).toMatchObject({ byte_offset: 63_999, byte_limit: 65_536 });
      read.mockResolvedValue({
        mime_type: 'text/plain', base64: btoa('changed'), byte_offset: 0, next_byte_offset: 7,
        total_size: bytes.length, sha256: artifact.sha256, range_sha256: 'bad',
      });
      await useChatArtifactStore.getState().preview(artifact, 'topic-1');
      expect(useChatArtifactStore.getState().previews[artifact.id]?.error).toContain('range changed');
      expect(useChatArtifactStore.getState().previews[artifact.id]?.text).toBeUndefined();
    } finally {
      read.mockRestore();
      useChatArtifactStore.getState().clear();
    }
  });

  it('exports retained bytes through the original task-scoped download rather than a registry path', async () => {
    const artifact = projectTurnArtifact(create(TurnArtifactSchema, {
      artifactId: 'log', conversationId: 'topic-1', turnId: 'turn', toolCallId: 'call',
      name: 'stderr.log', locator: { clientDeviceId: 'device-1', clientLocalRef: 'log' },
      toolSource: {
        conversationId: 'topic-1', turnId: 'turn', toolCallId: 'call', deviceId: 'device-1',
        attemptId: 'attempt', requestId: 'request', capabilitySessionId: 'session', fencingToken: 7n, role: 3,
      },
    }), 'device-1', 'topic-1');
    useChatArtifactStore.setState({ byConversationId: { 'topic-1': [artifact] } });
    const download = vi.spyOn(api, 'downloadAgentTurnArtifact').mockResolvedValue({ downloaded: true });
    const open = vi.spyOn(api, 'openAgentTurnArtifact');
    try {
      await useChatArtifactStore.getState().openLocal(artifact);
      expect(download).toHaveBeenCalledWith('log', expect.objectContaining({
        conversation_id: 'topic-1', expected_tool_source: expect.any(Array),
      }));
      expect(open).not.toHaveBeenCalled();
    } finally {
      download.mockRestore();
      open.mockRestore();
      useChatArtifactStore.getState().clear();
    }
  });

  it('keeps the newer byte page when an older read completes after it', async () => {
    const artifact = projectTurnArtifact(create(TurnArtifactSchema, {
      artifactId: 'log-race', conversationId: 'topic-1', turnId: 'turn', toolCallId: 'call',
      name: 'stdout.log', mimeType: 'text/plain', size: 6n, sha256: createHash('sha256').update('abcdef').digest('hex'),
      locator: { clientDeviceId: 'device-1', clientLocalRef: 'log-race' },
      toolSource: {
        conversationId: 'topic-1', turnId: 'turn', toolCallId: 'call', deviceId: 'device-1',
        attemptId: 'attempt', requestId: 'request', capabilitySessionId: 'session', fencingToken: 7n, role: 2,
      },
    }), 'device-1', 'topic-1');
    useChatArtifactStore.setState({ byConversationId: { 'topic-1': [artifact] } });
    type ReadResult = Awaited<ReturnType<typeof api.previewAgentTurnArtifact>>;
    let finishFirst!: (value: ReadResult) => void;
    const result = (offset: number, body: string): ReadResult => ({
      mime_type: 'text/plain', base64: btoa(body), byte_offset: offset, next_byte_offset: offset === 0 ? 3 : null,
      total_size: 6, sha256: artifact.sha256, range_sha256: createHash('sha256').update(body).digest('hex'),
    });
    const read = vi.spyOn(api, 'previewAgentTurnArtifact')
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
      .mockResolvedValueOnce(result(3, 'def'));
    try {
      const first = useChatArtifactStore.getState().preview(artifact, 'topic-1');
      await useChatArtifactStore.getState().preview(artifact, 'topic-1', 3);
      finishFirst(result(0, 'abc'));
      await first;
      expect(useChatArtifactStore.getState().previews[artifact.id]).toMatchObject({ byteOffset: 3, text: 'def' });
    } finally {
      read.mockRestore();
      useChatArtifactStore.getState().clear();
    }
  });
  it('reads the authorized original document independently from its diff and rejects binary content', async () => {
    const artifact = projectTurnArtifact(create(TurnArtifactSchema, {
      artifactId: 'doc-1', conversationId: 'topic-1', kind: 1,
      name: 'ledger.csv', mimeType: 'text/csv', size: 14n, sha256: createHash('sha256').update('name,value\nx,1').digest('hex'), unifiedDiff: '+not the original',
    }), 'device-1', 'topic-1');
    useChatArtifactStore.setState({ byConversationId: { 'topic-1': [artifact] } });
    const read = vi.spyOn(api, 'previewAgentTurnArtifact').mockResolvedValue({
      mime_type: 'text/csv', base64: btoa('name,value\nx,1'),
    });
    try {
      await useChatArtifactStore.getState().preview(artifact, 'topic-1');
      expect(useChatArtifactStore.getState().previews['doc-1']?.text).toBe('name,value\nx,1');
      read.mockResolvedValue({ mime_type: 'text/csv', base64: btoa('\xff') });
      await useChatArtifactStore.getState().preview(artifact, 'topic-1');
      expect(useChatArtifactStore.getState().previews['doc-1']?.error).toBeTruthy();
      expect(useChatArtifactStore.getState().previews['doc-1']?.text).toBeUndefined();
    } finally {
      read.mockRestore();
      useChatArtifactStore.getState().clear();
    }
  });
  function screenshot() {
    return create(TurnArtifactSchema, {
      artifactId: 'image-1', conversationId: 'topic-1', turnId: 'turn-1', toolCallId: 'call-1',
      kind: 2, name: 'screenshot.png', mimeType: 'image/png', size: 128n, sha256: 'a'.repeat(64),
      locator: { clientLocalRef: 'image-1', clientDeviceId: 'device-1' },
      browserSource: create(BrowserArtifactSourceSchema, {
        conversationId: 'topic-1', turnId: 'turn-1', attemptId: 'attempt-1', toolCallId: 'call-1',
        deviceId: 'device-1', capabilitySessionId: 'cap-1', browserSessionId: 'browser-1',
        tabId: 'tab-1', generation: 3n,
      }),
    });
  }

  it('retains original screenshot provenance and rejects another task or executable MIME', () => {
    const original = screenshot();
    const projected = projectTurnArtifact(original, 'device-1', 'topic-1');
    expect(projected).toMatchObject({ kind: 'image', mimeType: 'image/png', browserSource: original.browserSource });
    expect(() => projectTurnArtifact(original, 'device-1', 'other-topic')).toThrow();
    expect(() => projectTurnArtifact({ ...original, mimeType: 'image/svg+xml' }, 'device-1', 'topic-1')).toThrow();
    expect(() => projectTurnArtifact({
      ...original, browserSource: { ...original.browserSource!, toolCallId: 'other-call' },
    }, 'device-1', 'topic-1')).toThrow();
  });

  it('rejects a stale preview before touching bytes and drops private bytes on session teardown', async () => {
    const artifact = projectTurnArtifact(screenshot(), 'device-1', 'topic-1');
    useChatArtifactStore.setState({ byConversationId: { 'topic-1': [artifact] } });
    let finish!: (value: { mime_type: string; base64: string }) => void;
    const read = vi.spyOn(api, 'previewAgentTurnArtifact').mockImplementation(
      () => new Promise((resolve) => { finish = resolve; }),
    );
    try {
      await expect(useChatArtifactStore.getState().preview(artifact, 'other-topic')).rejects.toThrow();
      expect(read).not.toHaveBeenCalled();
      await expect(useChatArtifactStore.getState().preview({ ...artifact, sha256: 'b'.repeat(64) }, 'topic-1')).rejects.toThrow();
      expect(read).not.toHaveBeenCalled();
      const pending = useChatArtifactStore.getState().preview(artifact, 'topic-1');
      expect(read).toHaveBeenCalledWith('image-1', expect.objectContaining({
        conversation_id: 'topic-1', expected_browser_source: expect.any(Array),
      }));
      useChatArtifactStore.getState().clear();
      finish({ mime_type: 'image/png', base64: 'private-original-bytes' });
      await pending;
      expect(useChatArtifactStore.getState().previews).toEqual({});
    } finally {
      read.mockRestore();
      useChatArtifactStore.getState().clear();
    }
  });

  it('exposes unavailable PNG bytes as recovery state without an executable preview', async () => {
    const artifact = projectTurnArtifact(screenshot(), 'device-1', 'topic-1');
    useChatArtifactStore.setState({ byConversationId: { 'topic-1': [artifact] } });
    const read = vi.spyOn(api, 'previewAgentTurnArtifact').mockRejectedValue(new Error('original screenshot unavailable'));
    try {
      await useChatArtifactStore.getState().preview(artifact, 'topic-1');
      expect(useChatArtifactStore.getState().previews['image-1']).toEqual({
        loading: false, error: 'original screenshot unavailable',
      });
    } finally {
      read.mockRestore();
      useChatArtifactStore.getState().clear();
    }
  });

  it('uses the signed-in device to expose locally produced artifacts', async () => {
    const local = {
      artifactId: 'artifact-1',
      locator: { clientLocalRef: 'local-1', clientDeviceId: 'account-device' },
    };
    const remote = {
      artifactId: 'artifact-2',
      locator: { clientLocalRef: 'local-2', clientDeviceId: 'other-device' },
    };
    const list = vi.spyOn(api, 'listAgentTurnArtifacts').mockResolvedValue(
      create(ListTurnArtifactsResponseSchema, { artifacts: [local, remote] }),
    );
    const device = vi.spyOn(api, 'accountGetDeviceId').mockResolvedValue({ device_id: 'account-device' });
    try {
      const rows = await useChatArtifactStore.getState().load('conversation-1');
      expect(rows.map(({ id, localAvailable }) => [id, localAvailable])).toEqual([
        ['artifact-1', true],
        ['artifact-2', false],
      ]);
    } finally {
      list.mockRestore();
      device.mockRestore();
      useChatArtifactStore.getState().clear();
    }
  });

  it('marks only the producing device local while preserving the Station copy', () => {
    const artifact = create(TurnArtifactSchema, {
      artifactId: 'artifact-1',
      turnId: 'turn-1',
      agentId: 'agent-1',
      toolCallId: 'tool-1',
      kind: 1,
      name: 'report.md',
      size: 42n,
      sha256: 'a'.repeat(64),
      changeType: 'modified',
      beforeSha256: 'b'.repeat(64),
      unifiedDiff: '--- a/report.md\n+++ b/report.md\n@@ -1,1 +1,1 @@\n-previous\n+current\n',
      diffTruncated: true,
      locator: {
        clientLocalRef: 'artifact-local-1',
        clientDeviceId: 'device-origin',
        stationObjectRef: 'cas/aa/report.md',
      },
      createdAt: timestampFromDate(new Date('2026-10-25T00:00:00Z')),
    });

    expect(projectTurnArtifact(artifact, 'device-origin', 'conversation-1')).toMatchObject({
      id: 'artifact-1',
      conversationId: 'conversation-1',
      localAvailable: true,
      stationObjectRef: 'cas/aa/report.md',
      changeType: 'modified',
      beforeSha256: 'b'.repeat(64),
      unifiedDiff: artifact.unifiedDiff,
      diffTruncated: true,
    });
    expect(projectTurnArtifact(artifact, 'device-other', 'conversation-1')).toMatchObject({
      localAvailable: false,
      stationObjectRef: 'cas/aa/report.md',
    });
  });
});
