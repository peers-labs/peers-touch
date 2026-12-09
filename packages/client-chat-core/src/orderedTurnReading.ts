/** Authenticated transport envelope supplied by the client runtime owner. */
export interface AgentTurnSourceDelivery {
  transport: 'station-sse';
  ptid: string;
  stationPeerId?: string;
  sessionEpoch?: number;
  conversationId: string;
  turnId: string;
  sequence: number;
  rawPayload: { eventType: string; data: Record<string, unknown> };
}

export type OrderedTurnReadingRow = { sequence: number; lastSequence: number } & (
  | { kind: 'text'; text: string; messageId?: string }
  | { kind: 'tool_call' | 'tool_result'; toolName: string; callId: string }
  | { kind: 'external_activity'; itemId: string; attemptId: string; activityKind: string;
      status: string; title: string; detail?: string; originalEventSeq: number; capturePending: boolean }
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
  if (eventType === 'external_activity' && typeof data.result === 'string') {
    let activity: Record<string, unknown>;
    try {
      const decoded: unknown = JSON.parse(data.result);
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return rows;
      activity = decoded as Record<string, unknown>;
    } catch { return rows; }
    if (typeof activity.id !== 'string' || !activity.id
      || typeof activity.kind !== 'string' || !activity.kind
      || typeof activity.status !== 'string' || !activity.status) return rows;
    const attemptId = readingAttemptId(delivery);
    const index = rows.findIndex(row => row.kind === 'external_activity'
      && row.itemId === activity.id && row.attemptId === attemptId);
    const previous = index < 0 ? undefined : rows[index];
    const captureSourceSeq = Number(activity.capture_source_seq ?? 0);
    if (!Number.isSafeInteger(captureSourceSeq) || captureSourceSeq < 0
      || (captureSourceSeq > 0 && (captureSourceSeq >= delivery.sequence
        || previous?.kind !== 'external_activity' || previous.originalEventSeq !== captureSourceSeq))) return rows;
    const original = activity.native_item;
    const outputs = original && typeof original === 'object' && !Array.isArray(original)
      ? (original as Record<string, unknown>).outputs : undefined;
    const pending = Array.isArray(outputs) && outputs.length > 0
      && (data.error === 'native_output_capture_pending'
        || outputs.some(output => output && typeof output === 'object' && (output.error || output.bundle_error)));
    const row: OrderedTurnReadingRow = {
      kind: 'external_activity', itemId: activity.id, attemptId, activityKind: activity.kind,
      status: activity.status, title: typeof activity.title === 'string' ? activity.title : activity.kind,
      detail: typeof activity.detail === 'string' ? activity.detail : undefined,
      originalEventSeq: captureSourceSeq || delivery.sequence,
      capturePending: pending && ['completed', 'failed'].includes(activity.status),
      sequence: previous?.sequence ?? delivery.sequence, lastSequence: delivery.sequence,
    };
    return index < 0 ? [...rows, row] : rows.map((existing, position) => position === index ? row : existing);
  }
  if (eventType === 'text' && typeof data.text === 'string' && data.text) {
    const tail = rows[rows.length - 1];
    const messageId = typeof data.messageId === 'string' && data.messageId ? data.messageId : undefined;
    if (tail?.kind === 'text' && tail.messageId === messageId) {
      return [...rows.slice(0, -1), {
        ...tail, text: tail.text + data.text, lastSequence: delivery.sequence,
      }];
    } else {
      return [...rows, {
        kind: 'text', text: data.text, ...(messageId ? { messageId } : {}),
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
  if (
    !Number.isSafeInteger(first) || first < 0
    || !Number.isSafeInteger(count) || count < 0
    || !Number.isSafeInteger(last) || last < 0
    || snapshot.transport !== 'station-sse'
    || snapshot.rawPayload.eventType !== 'snapshot'
  ) {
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
      || delivery.stationPeerId !== snapshot.stationPeerId
      || delivery.sessionEpoch !== snapshot.sessionEpoch
      || delivery.conversationId !== snapshot.conversationId || delivery.turnId !== snapshot.turnId
      || !Number.isSafeInteger(delivery.sequence) || delivery.sequence <= 0 || delivery.sequence > last
      || ['snapshot', 'catchup_done'].includes(delivery.rawPayload.eventType)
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
    if (row.kind === 'external_activity') {
      return `\n---\n${row.title} · ${row.status}${row.detail ? `\n${row.detail}` : ''}\n`;
    }
    const tool = tools.find((item) => item.id === row.callId);
    if (row.kind === 'tool_call') {
      return `\n---\n**Tool: ${row.toolName}**${tool?.args ? `\nArguments: \`${tool.args}\`` : ''}\n`;
    }
    return `\nResult (${row.toolName}):\n${tool?.result ?? ''}\n`;
  }).join('\n');
}

/**
 * The trailing model text is the answer; earlier text and all tool rows are
 * process. Native activity updates (external_activity) may be appended after
 * the answer text by later capture progress, so walk back over trailing
 * activity rows to locate the answer; those activity rows stay in process.
 */
export function splitTurnReading(rows: readonly OrderedTurnReadingRow[]) {
  let answerIndex = rows.length - 1;
  while (answerIndex >= 0 && rows[answerIndex].kind === 'external_activity') answerIndex -= 1;
  const tail = rows[answerIndex];
  const answer = tail?.kind === 'text' ? tail : undefined;
  return { process: answer ? rows.filter((_, index) => index !== answerIndex) : rows.slice(), answer };
}
