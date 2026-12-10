import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';

import * as wire from '../../gen/proto/domain/agent/agent_pb';
import type { MobileAuthSession } from '../../features/auth/authSession';
import type { executeStationOperation } from '../stationTransport';
import { createAgentGateway } from './agentGateway';
import { ListBrowserSessionsRequestSchema, ListBrowserSessionsResponseSchema } from '../../gen/proto/domain/agent/browser_session_pb';
import { SandboxPtyReadRequestSchema, SandboxPtyReadResponseSchema } from '../../gen/proto/domain/agent/terminal_session_pb';

const session = {
  stationPeerId: 'station-a', actorRef: { ptid: 'ptid:owner' },
  stationUrl: 'https://station.example', sessionId: 'session-a',
  deviceId: 'device-a', lifecycleGeneration: 1, authenticatedAt: 1,
} satisfies MobileAuthSession;

describe('Mobile original Agent gateway', () => {
  it('retains exact original tool session and cursor in fixed generated read operations', async () => {
    const execute = vi.fn<typeof executeStationOperation>().mockResolvedValue({
      status: 200, contentType: 'application/protobuf', bodyBytes: Array.from(toBinary(
        ListBrowserSessionsResponseSchema, create(ListBrowserSessionsResponseSchema, {
          sessions: [{ sessionId: 'browser-original', conversationId: 'conversation-original', leaseVersion: 9007199254740993n }],
        }))),
    });
    const gateway = createAgentGateway(session, execute);
    const response = await gateway.readBrowserSession('conversation-original', 'browser-original');
    expect(response.sessions[0].leaseVersion).toBe(9007199254740993n);
    let operation = execute.mock.calls[0][1];
    if (operation.operationId !== 'agent') throw new Error('wrong owner');
    expect(operation.operation).toBe('browser_session');
    expect(fromBinary(ListBrowserSessionsRequestSchema, Uint8Array.from(operation.body_bytes)))
      .toMatchObject({ conversationId: 'conversation-original', sessionId: 'browser-original' });
    execute.mockResolvedValue({ status: 200, contentType: 'application/protobuf', bodyBytes: Array.from(toBinary(
      SandboxPtyReadResponseSchema, create(SandboxPtyReadResponseSchema, { nextCursor: 9007199254740994n }))),
    });
    const output = await gateway.readSandboxTerminal({ conversationId: 'conversation-original',
      sessionId: 'terminal-original', cursor: 9007199254740993n, maxBytes: 16384 });
    operation = execute.mock.calls[1][1];
    if (operation.operationId !== 'agent') throw new Error('wrong owner');
    expect(operation.operation).toBe('sandbox_terminal_read');
    expect(fromBinary(SandboxPtyReadRequestSchema, Uint8Array.from(operation.body_bytes)))
      .toMatchObject({ conversationId: 'conversation-original', sessionId: 'terminal-original', cursor: 9007199254740993n });
    expect(output.nextCursor).toBe(9007199254740994n);
  });
  it('reads the original deletion scope with exact impact revisions', async () => {
    const execute = vi.fn<typeof executeStationOperation>().mockResolvedValue({
      status: 200, contentType: 'application/protobuf',
      bodyBytes: Array.from(toBinary(wire.PreviewAgentDeletionResponseSchema,
        create(wire.PreviewAgentDeletionResponseSchema, {
          agentId: 'original', scopeHash: 'a'.repeat(64),
          blockers: [{ kind: 'task', id: 'active-task', revision: 9007199254740993n }],
          retained: [{ kind: 'version', id: 'v2', revision: 2n }],
        }))),
    });
    const result = await createAgentGateway(session, execute).previewAgentDeletion('original');
    expect(result.blockers[0].revision).toBe(9007199254740993n);
    expect(result.retained[0].id).toBe('v2');
    expect(execute.mock.calls[0]?.[1]).toMatchObject({ operation: 'delete_preview' });
  });
  it('uses the subject-bound Ensure operation and retains exact builtin identity', async () => {
    const execute = vi.fn<typeof executeStationOperation>().mockResolvedValue({
      status: 200, contentType: 'application/protobuf',
      bodyBytes: Array.from(toBinary(wire.EnsurePersonalAssistantResponseSchema,
        create(wire.EnsurePersonalAssistantResponseSchema, {
          agent: { agentId: 'ap_original', builtinKey: 'peer', coreRevision: 9007199254740993n },
        }))),
    });
    const result = await createAgentGateway(session, execute).ensurePersonalAssistant();
    expect(result.agent?.agentId).toBe('ap_original');
    expect(result.agent?.coreRevision).toBe(9007199254740993n);
    expect(execute).toHaveBeenCalledWith(session, {
      operationId: 'agent', operation: 'ensure_personal_assistant', body_bytes: [],
    }, undefined);
  });

  it('reads original model overrides and exact versions after a durable mutation', async () => {
    const execute = vi.fn<typeof executeStationOperation>().mockResolvedValue({
      status: 200, contentType: 'application/json',
      bodyBytes: Array.from(new TextEncoder().encode('{"ok":true,"conversation":{"conversation_id":"conversation-1","version":"9007199254740993","status":"active","provider_id":"","model_name":""}}')),
    });
    const result = await createAgentGateway(session, execute).getConversation('conversation-1');
    const operation = execute.mock.calls[0]?.[1];
    expect(operation?.operationId).toBe('agent');
    if (operation?.operationId !== 'agent') throw new Error('wrong operation');
    expect(operation.operation).toBe('conversation_get');
    expect(result.conversation?.providerId).toBe('');
    expect(result.conversation?.modelName).toBe('');
    expect(result.conversation?.version).toBe(9007199254740993n);
  });

  it('decodes original message identities, partial status and attachments', async () => {
    const execute = vi.fn<typeof executeStationOperation>().mockResolvedValue({
      status: 200, contentType: 'application/json',
      bodyBytes: Array.from(new TextEncoder().encode(JSON.stringify({
        ok: true, messages: [{
          message_id: 'message-1', conversation_id: 'conversation-1', turn_id: 'turn-1',
          role: 'user', status: 'partial', seq: '9007199254740993',
          attachments: [{ attachment_id: 'input-1', object_ref: 'oss:original', size_bytes: '8', expires_at: '' }],
        }], next_cursor: '9007199254740993',
      }))),
    });
    const result = await createAgentGateway(session, execute).listMessages({ conversationId: 'conversation-1', limit: 30 });
    expect(result.messages[0]?.messageId).toBe('message-1');
    expect(result.messages[0]?.messageStatus).toBe(wire.AgentMessageStatus.PARTIAL);
    expect(result.messages[0]?.attachments[0]?.objectRef).toBe('oss:original');
    expect(result.nextCursor).toBe(9007199254740993n);
  });

  it('rejects a denied command without fabricating readback', async () => {
    const execute = vi.fn<typeof executeStationOperation>().mockResolvedValue({
      status: 403, contentType: 'application/json', bodyBytes: [],
    });
    await expect(createAgentGateway(session, execute).ensurePersonalAssistant()).rejects.toMatchObject({
      response: { status: 403 },
    });
  });

  it('retains raw runtime timestamps and rejects lossy integer readback', async () => {
    const execute = vi.fn<typeof executeStationOperation>().mockResolvedValue({
      status: 200, contentType: 'application/json',
      bodyBytes: Array.from(new TextEncoder().encode(JSON.stringify({
        conversation: { conversation_id: 'c1', runtime_binding: {
          bound_at: { seconds: '1700000000', nanos: 123456789 },
        } },
      }))),
    });
    const gateway = createAgentGateway(session, execute);
    const result = await gateway.getConversation('c1');
    expect(result.conversation?.runtimeBinding?.boundAt?.nanos).toBe(123456789);
    execute.mockResolvedValueOnce({
      status: 200, contentType: 'application/json',
      bodyBytes: Array.from(new TextEncoder().encode('{"conversation":{"version":9007199254740993}}')),
    });
    await expect(gateway.getConversation('c1')).rejects.toThrow('mobile.agent.lossyIntegerResponse');
  });
});
