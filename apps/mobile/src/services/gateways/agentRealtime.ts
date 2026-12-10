import { create, fromJson, type JsonObject } from '@bufbuild/protobuf';
import { TimestampSchema } from '@bufbuild/protobuf/wkt';
import { listen } from '@tauri-apps/api/event';

import type { MobileAuthSession } from '../../features/auth/authSession';
import { TurnStatus } from '../../gen/proto/domain/agent/agent_pb';
import {
  TurnStreamEventSchema, TurnStreamEventType, type TurnStreamEvent,
} from '../../gen/proto/domain/agent/turn_stream_pb';
import {
  MOBILE_STATION_REALTIME_EVENT, startStationSubscription, stopStationRealtime,
  type StationRealtimeEvent, type StationRealtimeSubscription,
} from '../stationTransport';

/** Original raw SSE is decoded only here. Runtime receives generated facts. */
export function decodeAgentTurnFrame(eventName: string, value: unknown): TurnStreamEvent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('mobile.agent.invalidEvent');
  const raw = value as Record<string, unknown>;
  const text = (key: string) => typeof raw[key] === 'string' ? raw[key] as string : '';
  const sequence = exactSequence(raw.seq ?? 0);
  const base = {
    turnId: text('turnId'), conversationId: text('conversationId'), agentId: text('agentId'), sequence,
    attemptId: text('attemptId'), sourceEventType: eventName,
    sourcePayload: raw as JsonObject,
  };
  switch (eventName) {
    case 'text':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.TEXT,
        payload: { case: 'text', value: { text: text('text'), messageId: text('messageId') } } });
    case 'snapshot':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.SNAPSHOT,
        payload: { case: 'snapshot', value: {
          ...base, text: text('text'), lastSequence: sequence, attemptId: text('attemptId'),
          status: turnStatus(text('status')), terminalReason: text('terminal_reason'),
          firstSequence: exactSequence(raw.firstSequence ?? 0), eventCount: exactSequence(raw.eventCount ?? 0),
          sourceAttemptIds: sourceAttempts(raw.sourceAttemptIds),
        } } });
    case 'catchup_done':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.CATCHUP_DONE,
        payload: { case: 'catchupDone', value: { lastSequence: sequence } } });
    case 'tool_call':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.TOOL_CALL,
        payload: { case: 'toolCall', value: {
          toolCallId: text('toolCallId'), name: text('toolName'), arguments: text('arguments'),
        } } });
    case 'tool_result':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.TOOL_RESULT,
        payload: { case: 'toolResult', value: { toolCallId: text('toolCallId'), result: text('result') } } });
    case 'thinking':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.THINKING,
        payload: { case: 'thinking', value: { text: text('text'), done: raw.done === true } } });
    case 'progress':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.PROGRESS,
        payload: { case: 'progress', value: { stage: text('stage') } } });
    case 'tool_approval_required':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.TOOL_APPROVAL_REQUIRED,
        payload: { case: 'toolApprovalRequired', value: {
          approvalId: text('approvalId'), toolCallId: text('toolCallId'), toolName: text('toolName'),
          arguments: text('arguments'), decisionId: text('decisionId'),
          decisionRevision: exactSequence(raw.decisionRevision ?? 0), payloadHash: text('payloadHash'),
          source: text('source'), serverName: text('serverName'),
          expiresAt: text('expiresAt') ? fromJson(TimestampSchema, text('expiresAt')) : undefined,
        } } });
    case 'tool_approval_decision':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.TOOL_APPROVAL_DECISION,
        payload: { case: 'toolApprovalDecision', value: {
          approvalId: text('approvalId'), toolCallId: text('toolCallId'), decisionId: text('decisionId'),
          decisionRevision: exactSequence(raw.decisionRevision ?? 0), approved: raw.approved === true,
          idempotencyKey: text('idempotencyKey'), payloadHash: text('payloadHash'),
        } } });
    case 'done':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.DONE, payload: { case: 'done', value: {} } });
    case 'cancelled':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.CANCELLED,
        payload: { case: 'cancelled', value: { reason: text('reason') } } });
    case 'error':
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.ERROR,
        payload: { case: 'error', value: {
          error: text('error'), localeKey: text('locale_key'), errorType: text('error_type'),
          retryable: raw.retryable === true, terminal: raw.terminal !== false,
        } } });
    case 'recovery_failed': throw new Error(`mobile.agent.replayFailed:${text('reason')}`);
    default:
      // Revisions and future invisible events are original fence members.
      return create(TurnStreamEventSchema, { ...base, type: TurnStreamEventType.UNSPECIFIED });
  }
}

function sourceAttempts(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw new Error('mobile.agent.invalidSourceAttempts');
  }
  return value as string[];
}

function exactSequence(value: unknown): bigint {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0)) {
    throw new Error('mobile.agent.lossyEventSequence');
  }
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d+$/.test(String(value))) {
    throw new Error('mobile.agent.invalidEventSequence');
  }
  return BigInt(value);
}

function turnStatus(value: string): TurnStatus {
  switch (value) {
    case 'completed': return TurnStatus.COMPLETED;
    case 'failed': return TurnStatus.FAILED;
    case 'cancelled': return TurnStatus.CANCELLED;
    case 'interrupted': return TurnStatus.INTERRUPTED;
    case 'pending': case 'queued': return TurnStatus.UNSPECIFIED;
    case 'running': case 'waiting_local_tool': return TurnStatus.RUNNING;
    default: return TurnStatus.UNSPECIFIED;
  }
}

/** One bounded native reader per purpose, released on abort or natural end. */
export async function readAgentStream(
  session: MobileAuthSession,
  subscription: Exclude<StationRealtimeSubscription, { purpose: 'social' }>,
  signal: AbortSignal,
  onFrame: (name: string, payload: unknown) => void,
): Promise<void> {
  let streamId: number | null = null;
  let ended = false;
  let buffer = '';
  const decoder = new TextDecoder();
  const pending: StationRealtimeEvent[] = [];
  let finish!: () => void;
  let fail!: (error: unknown) => void;
  const completion = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
  // A handshake failure may occur before we begin awaiting completion.
  void completion.catch(() => undefined);
  const settle = (error?: unknown) => {
    if (ended) return;
    ended = true;
    if (error) fail(error); else finish();
  };
  const consume = (event: StationRealtimeEvent) => {
    if (ended || event.purpose !== subscription.purpose) return;
    if (streamId === null) {
      if (pending.length >= 64) settle(new Error('mobile.agent.streamBufferExceeded'));
      else pending.push(event);
      return;
    }
    if (event.streamId !== streamId) return;
    if (event.kind === 'error') { settle(new Error('mobile.agent.streamUnavailable')); return; }
    if (event.kind === 'closed') { settle(); return; }
    if (event.kind !== 'chunk') return;
    try {
      buffer += decoder.decode(Uint8Array.from(event.chunkBytes), { stream: true });
      if (buffer.length > 2 * 1024 * 1024) throw new Error('mobile.agent.streamFrameExceeded');
      const chunks = buffer.split(/\r?\n\r?\n/);
      buffer = chunks.pop() ?? '';
      for (const chunk of chunks) {
        let name = 'message';
        const data: string[] = [];
        for (const line of chunk.split(/\r?\n/)) {
          if (line.startsWith('event:')) name = line.slice(6).trim();
          if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        }
        if (data.length) onFrame(name, JSON.parse(data.join('\n')));
      }
    } catch (error) { settle(error); }
  };
  const abort = () => settle();
  signal.addEventListener('abort', abort, { once: true });
  const unlisten = await listen<StationRealtimeEvent>(MOBILE_STATION_REALTIME_EVENT, event => consume(event.payload));
  try {
    if (signal.aborted) return;
    const handle = await startStationSubscription(session, subscription, signal);
    streamId = handle.streamId;
    pending.splice(0).forEach(consume);
    if (signal.aborted) settle();
    await completion;
  } finally {
    signal.removeEventListener('abort', abort);
    unlisten();
    if (streamId !== null) await stopStationRealtime(streamId);
  }
}
