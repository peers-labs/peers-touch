import { create } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';
import { createAgentTools, originalAgentToolView, type AgentToolViewSnapshot, type AgentToolViewTarget } from './agentTools';
import { ListBrowserSessionsResponseSchema } from '../gen/proto/domain/agent/browser_session_pb';
import { ListTerminalSessionsResponseSchema, SandboxPtyReadResponseSchema, TerminalSessionStatus } from '../gen/proto/domain/agent/terminal_session_pb';
import { ExecutionTarget } from '../gen/proto/domain/agent/execution_target_pb';
import type { AgentGateway } from '../services/gateways/agentGateway';
import { decodeAgentTurnFrame } from '../services/gateways/agentRealtime';

const target: AgentToolViewTarget = { kind: 'browser', sessionId: 'original', conversationId: 'conversation',
  turnId: 'turn', attemptId: 'attempt', toolCallId: 'call', sequence: '1', resultSequence: '2' };
const frame = (type: string, seq: number, fields: object) => decodeAgentTurnFrame(type, {
  conversationId: 'conversation', turnId: 'turn', attemptId: 'attempt', seq, ...fields,
})!;
const browserResponse = () => create(ListBrowserSessionsResponseSchema, {
  sessions: [{ sessionId: 'original', conversationId: 'conversation' }],
});
function fixture(gateway: Partial<AgentGateway>) {
  let snapshot: AgentToolViewSnapshot | undefined, generation = 1, original = true;
  const signal = new AbortController().signal;
  const publish = vi.fn((next?: AgentToolViewSnapshot) => { snapshot = next; });
  const reader = createAgentTools({ active: () => ({ gateway: gateway as AgentGateway, signal, generation }),
    current: value => value === generation, original: () => original, publish });
  return { reader, publish, snapshot: () => snapshot, replaceAccount: () => { generation++; },
    retireSource: () => { original = false; } };
}
describe('Session-owned original tool viewer', () => {
  it('requires the original call, receipt, attempt and recorded session rather than a supplied locator', () => {
    const events = [frame('tool_call', 1, { toolName: 'browser_snapshot', toolCallId: 'call', arguments: '{}' }),
      frame('tool_result', 2, { toolName: 'browser_snapshot', toolCallId: 'call', result: '{"session_id":"original"}' })];
    expect(originalAgentToolView(target, events)).toBe(true);
    for (const changed of [{ sessionId: 'another' }, { attemptId: 'another' }, { toolCallId: 'another' },
      { conversationId: 'another' }, { sequence: '2' }, { resultSequence: '3' }]) {
      expect(originalAgentToolView({ ...target, ...changed }, events)).toBe(false);
    }
    expect(originalAgentToolView(target, [])).toBe(false);
  });
  it('discards delayed reads after close, account replacement and source retirement', async () => {
    for (const invalidate of ['close', 'account', 'source']) {
      let resolve!: (response: ReturnType<typeof browserResponse>) => void;
      const readBrowserSession = vi.fn(() => new Promise<ReturnType<typeof browserResponse>>(done => { resolve = done; }));
      const f = fixture({ readBrowserSession });
      const pending = f.reader.read(target);
      if (invalidate === 'close') f.reader.close();
      if (invalidate === 'account') f.replaceAccount();
      if (invalidate === 'source') f.retireSource();
      const before = f.publish.mock.calls.length;
      resolve(browserResponse());
      await pending;
      expect(f.publish).toHaveBeenCalledTimes(before);
    }
  });
  it('rejects an oversized or foreign session page rather than selecting an arbitrary matching row', async () => {
    for (const response of [
      create(ListBrowserSessionsResponseSchema, { sessions: [{ sessionId: 'original', conversationId: 'foreign' }] }),
      create(ListBrowserSessionsResponseSchema, { sessions: [browserResponse().sessions[0], browserResponse().sessions[0]] }),
    ]) {
      const f = fixture({ readBrowserSession: vi.fn().mockResolvedValue(response) });
      await f.reader.read(target);
      expect(f.snapshot()?.phase).toBe('failed');
      expect(f.snapshot()?.browser).toBeUndefined();
    }
  });
  it('reads sandbox output by its exact original cursor and replaces each bounded page', async () => {
    const readSandboxTerminal = vi.fn().mockResolvedValue(create(SandboxPtyReadResponseSchema,
      { data: new TextEncoder().encode('original'), nextCursor: 8n, status: TerminalSessionStatus.RUNNING }));
    const f = fixture({
      readTerminalSession: vi.fn().mockResolvedValue(create(ListTerminalSessionsResponseSchema, {
        sessions: [{ sessionId: 'original', conversationId: 'conversation', executionTarget: ExecutionTarget.WORKSPACE_SANDBOX }],
      })), readSandboxTerminal,
    });
    await f.reader.read({ ...target, kind: 'terminal' });
    expect(f.snapshot()?.output).toMatchObject({ text: 'original', cursor: 8n, status: TerminalSessionStatus.RUNNING, exitCode: undefined });
    readSandboxTerminal.mockResolvedValue(create(SandboxPtyReadResponseSchema,
      { data: new TextEncoder().encode('later'), nextCursor: 13n, status: TerminalSessionStatus.EXITED, exitCode: 7 }));
    await f.reader.next();
    expect(readSandboxTerminal.mock.calls[1][0]).toMatchObject({ sessionId: 'original', conversationId: 'conversation', cursor: 8n, maxBytes: 16384 });
    expect(f.snapshot()?.output).toMatchObject({ text: 'later', cursor: 13n, exitCode: 7 });
  });
  it('never proxies a desktop terminal through the sandbox or retains oversized output as success', async () => {
    const readSandboxTerminal = vi.fn().mockResolvedValue(create(SandboxPtyReadResponseSchema,
      { data: new Uint8Array(16385), status: TerminalSessionStatus.RUNNING }));
    const readTerminalSession = vi.fn().mockResolvedValue(create(ListTerminalSessionsResponseSchema, {
      sessions: [{ sessionId: 'original', conversationId: 'conversation', executionTarget: ExecutionTarget.DESKTOP_DEVICE }],
    }));
    const f = fixture({ readTerminalSession, readSandboxTerminal });
    await f.reader.read({ ...target, kind: 'terminal' });
    expect(readSandboxTerminal).not.toHaveBeenCalled();
    expect(f.snapshot()?.terminal?.sessionId).toBe('original');
    readTerminalSession.mockResolvedValue(create(ListTerminalSessionsResponseSchema, {
      sessions: [{ sessionId: 'original', conversationId: 'conversation', executionTarget: ExecutionTarget.WORKSPACE_SANDBOX }],
    }));
    await f.reader.retry();
    expect(f.snapshot()?.phase).toBe('failed');
    expect(f.snapshot()?.output).toBeUndefined();
  });
});
