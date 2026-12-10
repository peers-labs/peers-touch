import { equals } from '@bufbuild/protobuf';
import {
  consumeTurnReading, emptyTurnReading, reconcileTurnReading,
  type AgentTurnSourceDelivery, type TurnReadingRecord,
} from '@peers-touch/client-chat-core';

import { TurnStreamEventSchema, type TurnStreamEvent } from '../gen/proto/domain/agent/turn_stream_pb';
import { checkedAgentNumber } from '../services/gateways/agentCache';

export type AgentReadingScope = Pick<AgentTurnSourceDelivery, 'ptid' | 'stationPeerId' | 'sessionEpoch'>;

/** Only adapts the generated wire; the shared reducer owns reading semantics. */
function delivery(event: TurnStreamEvent, scope: AgentReadingScope): AgentTurnSourceDelivery {
  return {
    ...scope, transport: 'station-sse', conversationId: event.conversationId, turnId: event.turnId,
    sequence: checkedAgentNumber(event.sequence),
    rawPayload: {
      eventType: event.sourceEventType,
      data: event.sourcePayload ?? {},
    },
  };
}

export function readAgentTurn(events: readonly TurnStreamEvent[], scope: AgentReadingScope): TurnReadingRecord {
  const fence = events.find(event => event.payload.case === 'snapshot');
  if (!fence) return events.reduce((record, event) => consumeTurnReading(record, delivery(event, scope)), emptyTurnReading());
  const through = fence.sequence;
  const original = events.filter(event => event.sourceEventType !== 'snapshot'
    && event.sourceEventType !== 'catchup_done' && event.sequence <= through);
  const record = reconcileTurnReading(emptyTurnReading(), original.map(event => delivery(event, scope)), delivery(fence, scope));
  if (record.phase === 'unavailable') return record;
  return events.filter(event => event.sequence > through)
    .reduce((next, event) => consumeTurnReading(next, delivery(event, scope)), record);
}

export const consumeAgentTurnReading = (record: TurnReadingRecord, event: TurnStreamEvent, scope: AgentReadingScope) =>
  consumeTurnReading(record, delivery(event, scope));

/** Retain original text and hidden events. Snapshot bytes never supply reading. */
export function retainAgentEvents(
  existing: readonly TurnStreamEvent[], incoming: TurnStreamEvent, scope: AgentReadingScope,
  current: TurnReadingRecord = readAgentTurn(existing, scope),
): readonly TurnStreamEvent[] {
  checkedAgentNumber(incoming.sequence);
  if (incoming.sourceEventType === 'catchup_done') return existing;
  let next = existing;
  if (incoming.payload.case === 'snapshot') {
    const old = existing.find(event => event.payload.case === 'snapshot');
    if (old?.payload.case === 'snapshot' && (incoming.sequence < old.sequence
      || (incoming.sequence === old.sequence && current.terminal
        && incoming.payload.value.status !== old.payload.value.status))) return existing;
    const authorized = new Set([incoming.attemptId, ...incoming.payload.value.sourceAttemptIds]);
    next = existing.filter(event => event.payload.case !== 'snapshot'
      && (!event.attemptId || authorized.has(event.attemptId)));
  } else {
    const consumed = consumeTurnReading(current, delivery(incoming, scope));
    if (consumed === current && incoming.attemptId) return existing;
    if (consumed.phase === 'unavailable') throw new Error('mobile.agent.eventIdentityMismatch');
  }
  const duplicate = next.find(event => event.sequence === incoming.sequence
    && event.sourceEventType === incoming.sourceEventType);
  if (duplicate) {
    if (!equals(TurnStreamEventSchema, duplicate, incoming)) throw new Error('mobile.agent.eventIdentityMismatch');
    return existing;
  }
  if (next.length >= 4096) throw new Error('mobile.agent.eventHistoryBound');
  return [...next, incoming].sort((left, right) => left.sequence < right.sequence ? -1
    : left.sequence > right.sequence ? 1 : left.sourceEventType.localeCompare(right.sourceEventType));
}
