import type { AgentTurnSourceDelivery } from '../../services/desktop_api';

export type OrderedTurnReadingRow = { sequence: number; lastSequence: number } & (
  | { kind: 'text'; text: string }
  | { kind: 'tool_call' | 'tool_result'; toolName: string; callId: string }
);

export interface TurnReadingRecord {
  attemptId: string;
  phase: 'loading' | 'ready' | 'unavailable' | 'legacy';
  events: ReadonlyMap<number, AgentTurnSourceDelivery>;
  rows: OrderedTurnReadingRow[];
  verifiedThrough: number;
  latestSequence: number;
  terminal: boolean;
}

export function emptyTurnReading(attemptId = ''): TurnReadingRecord {
  return {
    attemptId, phase: 'loading', events: new Map(), rows: [],
    verifiedThrough: 0, latestSequence: 0, terminal: false,
  };
}

export function readingAttemptId(delivery: AgentTurnSourceDelivery): string {
  return String(delivery.rawPayload.data.attemptId ?? '').trim();
}

function appendRow(
  rows: OrderedTurnReadingRow[],
  delivery: AgentTurnSourceDelivery,
): OrderedTurnReadingRow[] {
  const { eventType, data } = delivery.rawPayload;
  if (eventType === 'text' && typeof data.text === 'string' && data.text) {
    const tail = rows[rows.length - 1];
    if (tail?.kind === 'text') {
      return [...rows.slice(0, -1), {
        ...tail, text: tail.text + data.text, lastSequence: delivery.sequence,
      }];
    } else {
      return [...rows, {
        kind: 'text', text: data.text,
        sequence: delivery.sequence, lastSequence: delivery.sequence,
      }];
    }
  } else if (
    (eventType === 'tool_call' || eventType === 'tool_result')
    && typeof data.toolCallId === 'string' && data.toolCallId
    && typeof data.toolName === 'string' && data.toolName
  ) {
    return [...rows, {
      kind: eventType, toolName: data.toolName, callId: data.toolCallId,
      sequence: delivery.sequence, lastSequence: delivery.sequence,
    }];
  }
  return rows;
}

function projectRows(events: ReadonlyMap<number, AgentTurnSourceDelivery>): OrderedTurnReadingRow[] {
  return [...events.values()].sort((a, b) => a.sequence - b.sequence)
    .reduce(appendRow, [] as OrderedTurnReadingRow[]);
}

export function consumeTurnReading(
  record: TurnReadingRecord,
  delivery: AgentTurnSourceDelivery,
): TurnReadingRecord {
  const { eventType, data } = delivery.rawPayload;
  if (!Number.isSafeInteger(delivery.sequence) || delivery.sequence <= 0) return record;
  if (['snapshot', 'catchup_done'].includes(eventType)) return record;
  const attemptId = readingAttemptId(delivery);
  if (!attemptId) return record; // Only a fenced full replay may bind legacy events.
  if (record.attemptId && attemptId !== record.attemptId) {
    if (
      eventType !== 'progress' || data.stage !== 'turn_started'
      || delivery.sequence <= record.latestSequence
    ) return record;
    record = emptyTurnReading(attemptId);
  }
  const existing = record.events.get(delivery.sequence);
  if (existing) {
    return JSON.stringify(existing.rawPayload) === JSON.stringify(delivery.rawPayload)
      ? record
      : { ...record, phase: 'unavailable' };
  }
  const before = record.latestSequence;
  const events = new Map(record.events).set(delivery.sequence, delivery);
  const contiguous = record.phase === 'ready' && delivery.sequence === before + 1;
  return {
    ...record, attemptId, events,
    rows: delivery.sequence > before ? appendRow(record.rows, delivery) : projectRows(events),
    latestSequence: Math.max(before, delivery.sequence),
    phase: contiguous ? 'ready' : 'loading',
    terminal: record.terminal || ['done', 'cancelled', 'error'].includes(eventType),
  };
}

/** Completeness is proven by the authorized Station fence, never by snapshot text. */
export function reconcileTurnReading(
  current: TurnReadingRecord,
  deliveries: AgentTurnSourceDelivery[],
  snapshot: AgentTurnSourceDelivery,
): TurnReadingRecord {
  const data = snapshot.rawPayload.data;
  const attemptId = readingAttemptId(snapshot);
  const first = Number(data.firstSequence);
  const count = Number(data.eventCount);
  const last = snapshot.sequence;
  const terminal = ['completed', 'failed', 'cancelled', 'interrupted'].includes(String(data.status));
  if (current.attemptId && current.attemptId !== attemptId && current.latestSequence > last) {
    return current;
  }
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(count) || count < 0) {
    return { ...current, phase: 'unavailable' };
  }
  const sources: unknown = data.sourceAttemptIds ?? [];
  if (
    !Array.isArray(sources)
    || sources.some((source) => typeof source !== 'string' || !source.trim() || source !== source.trim() || source === attemptId)
    || new Set(sources).size !== sources.length
    || (sources.length > 0 && !attemptId)
  ) return { ...current, phase: 'unavailable' };
  const authorizedAttempts = new Set([attemptId, ...sources]);
  const events = new Map<number, AgentTurnSourceDelivery>();
  for (const delivery of deliveries) {
    if (
      delivery.transport !== 'station-sse' || delivery.ptid !== snapshot.ptid
      || delivery.conversationId !== snapshot.conversationId || delivery.turnId !== snapshot.turnId
      || delivery.sequence <= 0 || delivery.sequence > last
      || (readingAttemptId(delivery) && !authorizedAttempts.has(readingAttemptId(delivery)))
    ) return { ...current, phase: 'unavailable' };
    const duplicate = events.get(delivery.sequence);
    if (duplicate && JSON.stringify(duplicate.rawPayload) !== JSON.stringify(delivery.rawPayload)) {
      return { ...current, phase: 'unavailable' };
    }
    events.set(delivery.sequence, delivery);
  }
  if (
    events.size !== count
    || (count > 0 && (Math.min(...events.keys()) !== first || Math.max(...events.keys()) !== last))
    || (count === 0 && (first !== 0 || last !== 0))
  ) return { ...current, phase: 'unavailable' };
  if (current.attemptId === attemptId) {
    for (const [sequence, delivery] of current.events) {
      if (sequence > last) events.set(sequence, delivery);
    }
  }
  const legacy = count === 0 && !attemptId;
  return {
    attemptId, events, rows: projectRows(events), verifiedThrough: last,
    latestSequence: Math.max(last, current.attemptId === attemptId ? current.latestSequence : 0),
    phase: legacy ? 'legacy' : count === 0 ? 'loading' : 'ready',
    terminal: current.attemptId === attemptId && current.latestSequence > last ? current.terminal : terminal,
  };
}

export function orderedReadingText(
  rows: OrderedTurnReadingRow[],
  tools: Array<{ id: string; name: string; args?: string; result?: string }>,
): string {
  return rows.map((row) => {
    if (row.kind === 'text') return row.text;
    const tool = tools.find((item) => item.id === row.callId);
    if (row.kind === 'tool_call') {
      return `\n---\n**Tool: ${row.toolName}**${tool?.args ? `\nArguments: \`${tool.args}\`` : ''}\n`;
    }
    return `\nResult (${row.toolName}):\n${tool?.result ?? ''}\n`;
  }).join('\n');
}

/** The trailing text is the answer; earlier text and all tool rows are process. */
export function splitTurnReading(rows: readonly OrderedTurnReadingRow[]) {
  const tail = rows[rows.length - 1];
  const answer = tail?.kind === 'text' ? tail : undefined;
  return { process: answer ? rows.slice(0, -1) : rows.slice(), answer };
}
