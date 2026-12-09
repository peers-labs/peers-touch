import { describe, expect, it } from 'vitest';
import type { AgentTurnSourceDelivery } from '../../services/desktop_api';
import {
  consumeTurnReading, emptyTurnReading, orderedReadingText, reconcileTurnReading, splitTurnReading,
} from '@peers-touch/client-chat-core';

function event(sequence: number, eventType: string, data: Record<string, unknown> = {}, attemptId = 'a1'): AgentTurnSourceDelivery {
  return {
    transport: 'station-sse', ptid: 'actor', conversationId: 'topic', turnId: 'turn',
    sequence, rawPayload: { eventType, data: { attemptId, ...data } },
  };
}

function snapshot(firstSequence: number, sequence: number, eventCount: number, attemptId = 'a1') {
  return event(sequence, 'snapshot', {
    firstSequence, eventCount, status: 'completed', text: 'Flattened final-only text',
  }, attemptId);
}

describe('Station ordered reading projection', () => {
  it('retains original message identities and never coalesces text from different messages', () => {
    let record = emptyTurnReading();
    for (const delivery of [
      event(1, 'text', { messageId: 'm1', text: 'first ' }),
      event(2, 'text', { messageId: 'm1', text: 'message' }),
      event(3, 'text', { messageId: 'm2', text: 'second message' }),
    ]) record = consumeTurnReading(record, delivery);
    expect(record.rows).toEqual([
      { kind: 'text', messageId: 'm1', text: 'first message', sequence: 1, lastSequence: 2 },
      { kind: 'text', messageId: 'm2', text: 'second message', sequence: 3, lastSequence: 3 },
    ]);
  });

  it('retains one original native item through progress, completion and late capture without making a ToolCall', () => {
    const activity = (status: string, captureSource = 0, pending = false) => ({
      result: JSON.stringify({ id: 'native-item', kind: 'command_execution', title: 'Command', status,
        capture_source_seq: captureSource, native_item: {
          method: 'exec/item.completed', params: 'exact-original-base64',
          outputs: pending ? [{ reference: 'original-output', error: 'missing' }] : [],
        } }),
      ...(pending ? { error: 'native_output_capture_pending' } : {}),
    });
    const deliveries = [
      event(1, 'text', { text: 'Before' }),
      event(2, 'external_activity', activity('running')),
      event(3, 'text', { text: 'After start' }),
      event(4, 'external_activity', activity('completed', 0, true)),
      event(5, 'done'),
      event(6, 'external_activity', activity('completed', 4)),
    ];
    const record = reconcileTurnReading(emptyTurnReading(), deliveries, snapshot(1, 6, 6));
    expect(record.rows.map(row => row.kind)).toEqual(['text', 'external_activity', 'text']);
    expect(record.rows[1]).toMatchObject({
      itemId: 'native-item', attemptId: 'a1', status: 'completed', sequence: 2,
      lastSequence: 6, originalEventSeq: 4, capturePending: false,
    });
    expect(record.events.get(4)?.rawPayload).toEqual(deliveries[3].rawPayload);
    expect(record.terminal).toBe(true);
    expect(orderedReadingText(record.rows, [])).not.toContain('Tool:');
    const pending = deliveries.slice(0, 5).reduce(consumeTurnReading, emptyTurnReading());
    expect(pending.rows[1]).toMatchObject({ capturePending: true, status: 'completed', originalEventSeq: 4 });
    const foreign = event(7, 'external_activity', activity('failed', 1));
    expect(consumeTurnReading(record, foreign).rows).toEqual(record.rows);
    expect(consumeTurnReading(record, event(7, 'external_activity', activity('declined'), 'foreign'))).toBe(record);
  });
  const deliveries = [
    event(8, 'progress', { stage: 'turn_started' }),
    event(9, 'tool_call', { toolName: 'read', toolCallId: 'r' }),
    event(10, 'tool_result', { toolName: 'read', toolCallId: 'r' }),
    event(11, 'text', { text: 'Between ' }),
    event(12, 'text', { text: 'tools.' }),
    event(13, 'tool_call', { toolName: 'search', toolCallId: 's' }),
    event(14, 'tool_result', { toolName: 'search', toolCallId: 's' }),
    event(15, 'text', { text: 'Final.' }),
    event(16, 'done'),
  ];

  it('reconstructs non-one-based attempts and retains the text between tools', () => {
    const record = reconcileTurnReading(emptyTurnReading(), deliveries, snapshot(8, 16, 9));
    expect(record.phase).toBe('ready');
    expect(record.rows.map((row) => [row.kind, row.sequence])).toEqual([
      ['tool_call', 9], ['tool_result', 10], ['text', 11],
      ['tool_call', 13], ['tool_result', 14], ['text', 15],
    ]);
    expect(orderedReadingText(record.rows, [
      { id: 'r', name: 'read', args: '{}', result: 'file bytes' },
      { id: 's', name: 'search', args: '{}', result: 'matches' },
    ])).toMatch(/Tool: read[\s\S]*file bytes[\s\S]*Between tools\.[\s\S]*Tool: search[\s\S]*matches[\s\S]*Final\./);
    expect(JSON.stringify(record.rows)).not.toContain('Flattened');
  });

  it('detects a missing non-reader event even when the last sequence matches', () => {
    const incomplete = deliveries.filter((item) => item.sequence !== 8);
    expect(reconcileTurnReading(emptyTurnReading(), incomplete, snapshot(8, 16, 9)).phase).toBe('unavailable');
  });

  it('folds intermediate text and tools without losing them or repeating the final answer', () => {
    const record = reconcileTurnReading(emptyTurnReading(), deliveries, snapshot(8, 16, 9));
    const original = JSON.stringify(record.rows);
    const { process, answer } = splitTurnReading(record.rows);
    expect(answer).toMatchObject({ kind: 'text', text: 'Final.', sequence: 15 });
    expect(process.map(row => row.sequence)).toEqual([9, 10, 11, 13, 14]);
    expect(process[2]).toMatchObject({ kind: 'text', text: 'Between tools.' });
    expect(JSON.stringify(record.rows)).toBe(original);
    const pending = splitTurnReading(record.rows.slice(0, -1));
    expect(pending.answer).toBeUndefined();
    expect(pending.process).toHaveLength(5);
    expect(splitTurnReading([])).toEqual({ process: [], answer: undefined });
  });

  it.each(['before done', 'after done'])('retains the answer when a new native item arrives %s', timing => {
    const native = {
      result: JSON.stringify({
        id: 'late-native-item', kind: 'file_change', title: 'Changed file', status: 'completed',
      }),
    };
    const deliveries = [
      event(1, 'text', { text: 'Final answer' }),
      ...(timing === 'after done'
        ? [event(2, 'done'), event(3, 'external_activity', native)]
        : [event(2, 'external_activity', native), event(3, 'done')]),
    ];
    const live = deliveries.reduce(consumeTurnReading, emptyTurnReading());
    const replay = reconcileTurnReading(emptyTurnReading(), deliveries, snapshot(1, 3, 3));
    for (const record of [live, replay]) {
      const original = JSON.stringify(record.rows);
      const { process, answer } = splitTurnReading(record.rows);
      expect(answer).toBe(record.rows[0]);
      expect(answer).toMatchObject({ kind: 'text', text: 'Final answer', sequence: 1 });
      expect(process).toEqual([record.rows[1]]);
      expect(process[0]).toMatchObject({ kind: 'external_activity', itemId: 'late-native-item' });
      expect(record.terminal).toBe(true);
      expect(orderedReadingText(record.rows, [])).toMatch(/Final answer[\s\S]*Changed file/);
      expect(JSON.stringify(record.rows)).toBe(original);
    }
  });

  it('keeps text before an intervening ToolCall in process when a native item follows', () => {
    const record = [
      event(1, 'text', { text: 'Before the tool' }),
      event(2, 'tool_call', { toolCallId: 'read-call', toolName: 'read' }),
      event(3, 'external_activity', {
        result: JSON.stringify({ id: 'native-item', kind: 'file_change', status: 'completed' }),
      }),
    ].reduce(consumeTurnReading, emptyTurnReading());
    expect(splitTurnReading(record.rows)).toEqual({ process: record.rows, answer: undefined });
  });

  it('deduplicates exact rows and rejects a contradictory sequence', () => {
    const record = deliveries.reduce(consumeTurnReading, emptyTurnReading());
    expect(consumeTurnReading(record, deliveries[3])).toBe(record);
    expect(consumeTurnReading(record, event(11, 'text', { text: 'changed' })).phase).toBe('unavailable');
    expect(reconcileTurnReading(record, [...deliveries, deliveries[3]], snapshot(8, 16, 9)).phase).toBe('ready');
  });

  it('replaces reading on a new durable turn-start and ignores the prior terminal replay', () => {
    const old = reconcileTurnReading(emptyTurnReading(), deliveries, snapshot(8, 16, 9));
    const next = consumeTurnReading(old, event(20, 'progress', { stage: 'turn_started' }, 'a2'));
    const reading = consumeTurnReading(next, event(21, 'text', { text: 'retry answer' }, 'a2'));
    expect(consumeTurnReading(reading, event(16, 'done'))).toBe(reading);
    expect(reconcileTurnReading(reading, deliveries, snapshot(8, 16, 9))).toBe(reading);
    expect(reading.rows).toEqual([{ kind: 'text', text: 'retry answer', sequence: 21, lastSequence: 21 }]);
  });

  it('only permits the legacy view after a verified eventless unbound snapshot', () => {
    expect(emptyTurnReading().phase).toBe('loading');
    expect(reconcileTurnReading(emptyTurnReading(), [], snapshot(0, 0, 0)).phase).toBe('loading');
    expect(reconcileTurnReading(emptyTurnReading(), [], snapshot(0, 0, 0, '')).phase).toBe('legacy');
    expect(reconcileTurnReading(emptyTurnReading(), [], event(0, 'snapshot', { text: 'flat' })).phase).toBe('unavailable');
  });

  it('retains original denied calls only through the authorized recovery lineage', () => {
    const source = [
      event(1, 'tool_call', { toolName: 'skills_list', toolCallId: 'denied-call' }),
      event(2, 'error', { error: 'tool_batch_blocked' }),
    ];
    const continuation = [
      event(4, 'progress', { stage: 'turn_started' }, 'a2'),
      event(5, 'text', { text: 'Continued answer' }, 'a2'),
    ];
    const fence = event(5, 'snapshot', {
      firstSequence: 1, eventCount: 4, status: 'running', sourceAttemptIds: ['a1'],
    }, 'a2');
    const live = continuation.reduce(consumeTurnReading, emptyTurnReading('a2'));
    const reading = reconcileTurnReading(live, [...source, ...continuation], fence);
    expect(reading.phase).toBe('ready');
    expect(reading.attemptId).toBe('a2');
    expect(reading.rows).toEqual([
      { kind: 'tool_call', toolName: 'skills_list', callId: 'denied-call', sequence: 1, lastSequence: 1 },
      { kind: 'text', text: 'Continued answer', sequence: 5, lastSequence: 5 },
    ]);
    expect(reading.events.get(1)).toEqual(source[0]);
    expect(reading.terminal).toBe(false);
    expect(consumeTurnReading(reading, event(6, 'error', {}, 'a1'))).toBe(reading);
    expect(consumeTurnReading(reading, event(6, 'done', {}, 'a2')).terminal).toBe(true);
    for (const sourceAttemptIds of [undefined, ['foreign'], ['a1', 'a1'], ['a2'], 'a1', [1]]) {
      expect(reconcileTurnReading(live, [...source, ...continuation], {
        ...fence, rawPayload: { ...fence.rawPayload, data: { ...fence.rawPayload.data, sourceAttemptIds } },
      }).phase).toBe('unavailable');
    }
    const retry = consumeTurnReading(reading, event(8, 'progress', { stage: 'turn_started' }, 'a3'));
    expect(retry.rows).toEqual([]);
    expect(retry.terminal).toBe(false);
  });

  it('keeps a live suffix delivered while the replay snapshot was being read', () => {
    const initial = reconcileTurnReading(emptyTurnReading(), deliveries.slice(0, 5), snapshot(8, 12, 5));
    const live = deliveries.slice(5).reduce(consumeTurnReading, initial);
    const merged = reconcileTurnReading(live, deliveries.slice(0, 5), snapshot(8, 12, 5));
    expect(merged.rows).toEqual(live.rows);
    expect(merged.terminal).toBe(true);
  });

  it('does not change a retained record when appending or filling an out-of-order gap', () => {
    const first = consumeTurnReading(emptyTurnReading(), event(8, 'text', { text: 'A' }));
    const tail = consumeTurnReading(first, event(10, 'text', { text: 'C' }));
    const filled = consumeTurnReading(tail, event(9, 'tool_call', {
      toolName: 'read', toolCallId: 'r',
    }));
    expect(first.events.size).toBe(1);
    expect(first.rows[0]).toMatchObject({ text: 'A', lastSequence: 8 });
    expect(tail.rows[0]).toMatchObject({ text: 'AC', lastSequence: 10 });
    expect(filled.rows.map((row) => [row.kind, row.sequence])).toEqual([
      ['text', 8], ['tool_call', 9], ['text', 10],
    ]);
    expect(filled.latestSequence).toBe(10);
    expect(filled.phase).toBe('loading');
  });
});
