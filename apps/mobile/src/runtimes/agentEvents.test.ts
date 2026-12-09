import { describe, expect, it } from 'vitest';
import type { TurnStreamEvent } from '../gen/proto/domain/agent/turn_stream_pb';
import { decodeAgentTurnFrame } from '../services/gateways/agentRealtime';
import { projectAgentTurns } from '../features/agent/agentProjection';
import { readAgentTurn, retainAgentEvents } from './agentEvents';

const scope = { ptid: 'actor', stationPeerId: 'station', sessionEpoch: 1 };
const frame = (name: string, seq: number, data: Record<string, unknown> = {}, attemptId = 'a1') =>
  decodeAgentTurnFrame(name, { turnId: 't1', conversationId: 'c1', seq, attemptId, ...data })!;
const fold = (events: TurnStreamEvent[]) => events.reduce((retained, event) =>
  retainAgentEvents(retained, event, scope), [] as readonly TurnStreamEvent[]);
const fence = (firstSequence: number, seq: number, eventCount: number, data: Record<string, unknown> = {}, attemptId = 'a1') =>
  frame('snapshot', seq, { firstSequence, eventCount, text: '扁平快照不可代替原事件', status: 'completed', ...data }, attemptId);
const originals = [
  frame('progress', 8, { stage: 'turn_started' }),
  frame('tool_call', 9, { toolCallId: 'tool-1', toolName: 'read_file' }),
  frame('tool_result', 10, { toolCallId: 'tool-1', toolName: 'read_file', result: '原结果' }),
  frame('text', 11, { text: '工具之间的说明' }),
  frame('tool_call', 12, { toolCallId: 'tool-2', toolName: 'search' }),
  frame('tool_result', 13, { toolCallId: 'tool-2', toolName: 'search', result: '搜索结果' }),
  frame('message_revision', 14, { messageId: 'original-revision' }),
  frame('text', 15, { text: '原始最终回答' }),
  frame('done', 16),
];

describe('Mobile original shared Turn reading', () => {
  it('preserves text/tool order and validates invisible events from a non-one-based attempt', () => {
    const events = fold([...originals, fence(8, 16, 9)]);
    const reading = readAgentTurn(events, scope);
    expect(reading.phase).toBe('ready');
    expect(reading.events.size).toBe(9);
    const result = projectAgentTurns([{
      messageId: 'm1', conversationId: 'c1', turnId: 't1', role: 'user', content: '请求',
      seq: 1, createdAt: '', updatedAt: '',
    }], { t1: events }, scope)[0];
    expect(result.output).toBe('原始最终回答');
    expect(result.process.map(item => item.kind)).toEqual(['tool', 'note', 'tool']);
    expect(result.process.filter(item => item.kind === 'tool')).toMatchObject([
      { id: 'tool-1', result: '原结果', source: { sequence: '9', resultSequence: '10' } },
      { id: 'tool-2', result: '搜索结果', source: { sequence: '12', resultSequence: '13' } },
    ]);
    expect(JSON.stringify(result)).not.toContain('扁平快照');
  });

  it('refuses a missing hidden event and a precision-losing boundary', () => {
    expect(readAgentTurn(fold([...originals.filter(event => event.sequence !== 14n), fence(8, 16, 9)]), scope).phase)
      .toBe('unavailable');
    expect(() => decodeAgentTurnFrame('snapshot', { seq: '9007199254740993', firstSequence: 8, eventCount: 9 }))
      .not.toThrow();
    expect(() => retainAgentEvents([], decodeAgentTurnFrame('text', {
      seq: '9007199254740993', text: '不可显示',
    })!, scope)).toThrow('integerOutsideCacheBounds');
  });

  it('deduplicates identical originals and rejects contradictory same-sequence events', () => {
    const events = fold(originals);
    expect(retainAgentEvents(events, originals[2], scope)).toBe(events);
    expect(() => retainAgentEvents(events, frame('tool_result', 10, {
      toolCallId: 'tool-1', toolName: 'read_file', result: '替换结果',
    }), scope)).toThrow('eventIdentityMismatch');
  });

  it('retains authorized recovery sources without letting their terminal error close the current attempt', () => {
    const source = [frame('tool_call', 1, { toolCallId: 'denied', toolName: 'skills_list' }), frame('error', 2)];
    const continuation = [frame('progress', 4, { stage: 'turn_started' }, 'a2'), frame('text', 5, { text: '继续' }, 'a2')];
    const events = fold([...source, ...continuation, fence(1, 5, 4, { sourceAttemptIds: ['a1'], status: 'running' }, 'a2')]);
    expect(readAgentTurn(events, scope)).toMatchObject({ phase: 'ready', attemptId: 'a2', terminal: false });
    expect(retainAgentEvents(events, frame('error', 6, {}, 'a1'), scope)).toBe(events);
    const retry = fold([...events, frame('progress', 8, { stage: 'turn_started' }, 'a3'),
      frame('text', 9, { text: '重试' }, 'a3'), fence(8, 9, 2, {}, 'a3')]);
    expect(readAgentTurn(retry, scope).rows).toEqual([{ kind: 'text', text: '重试', sequence: 9, lastSequence: 9 }]);
  });

  it('retains a later live suffix when an earlier full fence arrives', () => {
    const events = fold([...originals, fence(8, 11, 4, { status: 'running' })]);
    expect(readAgentTurn(events, scope)).toMatchObject({ phase: 'ready', terminal: true, latestSequence: 16 });
    expect(readAgentTurn(events, scope).rows.at(-1)).toMatchObject({ text: '原始最终回答' });
  });
});
