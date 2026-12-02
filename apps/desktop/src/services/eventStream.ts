/**
 * Frontend bridge for the unified realtime event stream.
 *
 * Counterpart to `src-tauri/src/infrastructure/event_stream`. The Rust
 * supervisor owns the SSE socket, decodes / persists the cursor, and
 * forwards each frame as the `realtime:event` Tauri event. This module
 * is the single subscriber: it decodes the protobuf StreamEvent and
 * fans out to typed payloads on the in-process `eventBus`.
 *
 * Why this layering, instead of having the Rust side decode and emit
 * per-kind Tauri events:
 *
 *   - Forward compatibility: adding a new oneof arm (e.g. a new
 *     CallSignal kind, future federation envelope) is a no-op in Rust;
 *     only the TS dispatcher needs to grow a new branch.
 *   - The Rust layer stays decode-light, so the wire contract has a
 *     single canonical decode path on the consumer side.
 *
 * Lifetime contract:
 *
 *   - App runtime owns the bridge lifetime. Concurrent install and native
 *     stream startup share one readiness promise.
 *   - Call `startEventStream()` after the user is authenticated so the
 *     Rust supervisor opens the SSE socket. Safe to call multiple
 *     times — the Rust side replaces in-flight supervisors.
 *   - Call `stopEventStream()` on logout / actor switch / shutdown.
 */

import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { fromBinary } from '@bufbuild/protobuf';

import { eventBus } from '../kernel/events';
import { EVENT } from '../kernel/events/catalog';
import type {
  PrivateResourceRevocationReason,
  RealtimeCallSignalKind,
  RealtimeSocialGraphEventPayload,
} from '../kernel/events/types';
import {
  ConversationSettingsChanged_Kind,
  MomentEvent_Kind,
  StreamEventSchema,
  type MomentEvent,
} from '../gen/proto/domain/realtime/event_pb';
import { api } from './desktop_api';
import { log } from '../utils/logger';

const REALTIME_EVENT = 'realtime:event';
const REALTIME_CONNECTION_STATE = 'realtime:connection-state';

interface RawRealtimeEnvelope {
  actor_ptid?: string;
  session_epoch?: number;
  station_peer_id?: string;
  station_url?: string;
  event_id?: string;
  data_b64?: string;
}

interface RawConnectionStatePayload {
  connected: boolean;
  reason?: string;
}

let bridge: { ready: Promise<void>; unlisten: UnlistenFn[] } | null = null;

/**
 * Install the Tauri listeners that translate raw `realtime:event`
 * frames into typed `eventBus` notifications.
 */
export function installEventStreamBridge(): Promise<void> {
  if (bridge) return bridge.ready;
  const unlisten: UnlistenFn[] = [];
  const ready: Promise<void> = Promise.resolve().then(async () => {
    if (!current()) return;
    await Promise.all([
      register<RawRealtimeEnvelope>(REALTIME_EVENT, handleFrame),
      register<RawConnectionStatePayload>(REALTIME_CONNECTION_STATE, (payload) => {
        eventBus.publish(EVENT.REALTIME_CONNECTION_STATE, {
          connected: Boolean(payload?.connected),
          reason: payload?.reason ?? '',
        });
      }),
    ]);
    if (current()) log.info('eventStream', 'bridge installed');
  });
  bridge = { ready, unlisten };
  return ready;

  function current() {
    return bridge?.ready === ready;
  }

  async function register<T>(name: string, handler: (payload: T) => void): Promise<void> {
    try {
      const dispose = await listen<T>(name, ({ payload }) => {
        if (current()) handler(payload);
      });
      if (current()) unlisten.push(dispose);
      else dispose();
    } catch (error) {
      log.warn('eventStream', `failed to install ${name} listener`, error);
    }
  }
}

/**
 * Tear down the bridge. Used by tests and by app teardown paths;
 * production code typically leaves the bridge installed for the life
 * of the renderer process.
 */
export function teardownEventStreamBridge(): void {
  const disposed = bridge;
  bridge = null;
  for (const dispose of disposed?.unlisten ?? []) {
    try { dispose(); } catch { /* noop */ }
  }
}

/**
 * Ask the Rust supervisor to open the SSE socket for the current
 * window's authenticated actor. Idempotent.
 */
export async function startEventStream(sessionEpoch: number): Promise<void> {
  try {
    const ready = installEventStreamBridge();
    await ready;
    if (bridge?.ready !== ready) return;
    await api.realtimeStreamStart(sessionEpoch);
  } catch (error) {
    log.warn('eventStream', 'realtimeStreamStart failed', error);
  }
}

/**
 * Ask the Rust supervisor to close the SSE socket. Idempotent.
 */
export async function stopEventStream(): Promise<void> {
  try {
    await api.realtimeStreamStop();
  } catch (error) {
    log.warn('eventStream', 'realtimeStreamStop failed', error);
  }
}

// ---------------------------------------------------------------------
// Frame decode + dispatch
// ---------------------------------------------------------------------

function handleFrame(raw: RawRealtimeEnvelope | undefined | null): void {
  if (!raw || typeof raw.data_b64 !== 'string' || !raw.data_b64) {
    return;
  }
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(raw.data_b64);
  } catch (error) {
    log.warn('eventStream', 'base64 decode failed, dropping frame', error);
    return;
  }
  let envelope;
  try {
    envelope = fromBinary(StreamEventSchema, bytes);
  } catch (error) {
    log.warn('eventStream', 'protobuf decode failed, dropping frame', error);
    return;
  }

  const eventId = envelope.eventId || raw.event_id || '';
  const kind = envelope.kind;

  if (!kind) {
    // Server should never send a frame with an empty oneof, but be
    // defensive — heartbeats and unknown kinds are silently dropped.
    return;
  }

  switch (kind.case) {
    case 'hb':
      // Heartbeats keep the connection warm; nothing to dispatch.
      return;
    case 'message': {
      const m = kind.value;
      eventBus.publish(EVENT.REALTIME_MESSAGE_RECEIVED, {
        eventId,
        sessionUlid: m.sessionUlid,
        messageUlid: m.ulid,
        senderActorPtid: m.senderActorPtid,
        recipientActorPtid: m.recipientActorPtid,
        ciphertext: m.ciphertext,
        sentTsUnixMs: Number(m.sentTsUnixMs),
      });
      return;
    }
    case 'presence': {
      const p = kind.value;
      eventBus.publish(EVENT.REALTIME_PRESENCE_FLIP, {
        actorPtid: p.actorPtid,
        online: Boolean(p.online),
      });
      return;
    }
    case 'resync': {
      const r = kind.value;
      log.info('eventStream', 'Resync received — UI must trigger cold catch-up', r);
      eventBus.publish(EVENT.REALTIME_RESYNC, {
        newestEventId: r.newestEventId,
        reason: r.reason ?? '',
      });
      return;
    }
    case 'signaling': {
      const s = kind.value;
      // Map the protobuf enum back to the wire string form used at
      // the ingress endpoint. Defensive: skip frames with unknown
      // kinds rather than guess. This mirrors the inverse table in
      // station/app/subserver/events/handler.go::signalKindMap.
      const kindStr = signalKindFromEnum(s.kind);
      if (!kindStr) {
        log.warn('eventStream', 'unknown CallSignal kind, dropping', { kind: s.kind });
        return;
      }
      eventBus.publish(EVENT.REALTIME_CALL_SIGNAL, {
        eventId,
        sessionUlid: s.sessionUlid,
        fromActorPtid: s.fromActorPtid,
        kind: kindStr,
        payload: s.payload,
        groupUlid: s.groupUlid || '',
        roomName: s.roomName || '',
        callId: s.callId || undefined,
        winningDeviceId: s.winningDeviceId || undefined,
      });
      return;
    }
    case 'receipt': {
      const r = kind.value;
      const kindStr = receiptKindFromEnum(r.kind);
      if (!kindStr) {
        // KIND_UNSPECIFIED or a future enum we don't understand — drop
        // it. Receipts are advisory; failing closed (no UI tick) is
        // strictly better than guessing wrong.
        return;
      }
      eventBus.publish(EVENT.REALTIME_MESSAGE_RECEIPT, {
        eventId,
        sessionUlid: r.sessionUlid,
        messageUlid: r.ulid,
        fromActorPtid: r.fromActorPtid,
        kind: kindStr,
      });
      return;
    }
    case 'typing': {
      const t = kind.value;
      eventBus.publish(EVENT.REALTIME_TYPING_STATE, {
        eventId,
        sessionUlid: t.sessionUlid,
        fromActorPtid: t.fromActorPtid,
        typing: Boolean(t.typing),
      });
      return;
    }
    case 'mutation': {
      const m = kind.value;
      const kindStr = mutationKindFromEnum(m.kind);
      if (!kindStr) {
        // KIND_UNSPECIFIED — defensive drop. A future arm we
        // don't recognize is also dropped here so legacy clients
        // don't crash on a server-only enum addition.
        log.warn('eventStream', 'unknown MessageMutation kind, dropping', { kind: m.kind });
        return;
      }
      eventBus.publish(EVENT.REALTIME_MESSAGE_MUTATION, {
        eventId,
        sessionUlid: m.sessionUlid,
        messageUlid: m.ulid,
        fromActorPtid: m.fromActorPtid,
        kind: kindStr,
        newContent: m.newContent ?? '',
        newCiphertext: m.newCiphertext ?? new Uint8Array(),
        mutatedTsUnixMs: Number(m.mutatedTsUnixMs),
      });
      return;
    }
    case 'groupMembershipChange': {
      const g = kind.value;
      const memberKind = groupMembershipKindFromEnum(g.kind);
      if (!memberKind) {
        log.warn('eventStream', 'unknown GroupMembershipChange kind, dropping', { kind: g.kind });
        return;
      }
      eventBus.publish(EVENT.REALTIME_GROUP_MEMBERSHIP_CHANGE, {
        eventId,
        changeEventId: g.eventId ?? '',
        groupUlid: g.groupUlid,
        actorPtid: g.actorPtid,
        kind: memberKind,
        changedTsUnixMs: Number(g.changedTsUnixMs),
      });
      return;
    }
    case 'groupFederationEvent': {
      const g = kind.value;
      if (!g.groupUlid || !g.eventUlid) {
        log.warn('eventStream', 'invalid GroupFederationEvent, dropping', {
          groupUlid: g.groupUlid,
          eventUlid: g.eventUlid,
        });
        return;
      }
      eventBus.publish(EVENT.REALTIME_GROUP_FEDERATION_EVENT, {
        eventId,
        groupUlid: g.groupUlid,
        groupEventUlid: g.eventUlid,
        seq: Number(g.seq),
        eventType: g.eventType,
        authorityStationPeerId: g.authorityStationPeerId,
        authorityEpoch: Number(g.authorityEpoch),
        eventHash: g.eventHash,
        messageUlid: g.messageUlid,
        membershipEpoch: Number(g.membershipEpoch),
        committedTsUnixMs: Number(g.committedTsUnixMs),
        actorPtid: g.actorPtid,
      });
      return;
    }
    case 'envelopeDelivered': {
      const d = kind.value;
      if (!d.inboxItemId || !d.payloadBytes || d.payloadBytes.byteLength === 0) return;
      eventBus.publish(EVENT.REALTIME_ENVELOPE_DELIVERED, {
        eventId,
        inboxItemId: d.inboxItemId,
        envelopeId: d.envelopeId,
        conversationId: d.conversationId,
        payloadType: d.payloadType,
        payloadBytes: d.payloadBytes,
        senderPtid: d.senderPtid,
        senderDeviceId: d.senderDeviceId,
        recipientDeviceId: d.recipientDeviceId,
        membershipEpoch: Number(d.membershipEpoch),
        queuedTsUnixMs: Number(d.queuedTsUnixMs),
      });
      return;
    }
    case 'serviceNotification': {
      const b = kind.value;
      // Minimal wake signal: inbox/unread are driven by the envelope arm.
      // This only publishes the gating input for the OS banner decision.
      eventBus.publish(EVENT.REALTIME_SERVICE_NOTIFICATION, {
        eventId,
        notificationId: b.notificationId,
        recipientActorPtid: b.recipientActorPtid,
        notificationType: b.notificationType,
        category: b.category,
        groupKey: b.groupKey,
        createdTsUnixMs: Number(b.createdTsUnixMs),
      });
      return;
    }
    case 'conversationSettingsChanged': {
      const c = kind.value;
      const conversationKind = conversationSettingsKindFromEnum(c.kind);
      if (!conversationKind || !c.containerUlid) {
        log.warn('eventStream', 'unknown ConversationSettingsChanged kind, dropping', { kind: c.kind });
        return;
      }
      eventBus.publish(EVENT.REALTIME_CONVERSATION_SETTINGS_CHANGED, {
        eventId,
        conversationKind,
        containerUlid: c.containerUlid,
        actorPtid: c.actorPtid,
        changedTsUnixMs: Number(c.changedTsUnixMs),
      });
      return;
    }
    case 'socialGraphEvent': {
      const s = kind.value;
      const kindStr = socialGraphKindFromEnum(s.kind);
      if (!kindStr) return;
      eventBus.publish(EVENT.REALTIME_SOCIAL_GRAPH_EVENT, {
        eventId,
        kind: kindStr,
        actorPtid: s.actorPtid,
        targetPtid: s.targetPtid,
        requestId: s.requestId,
        conversationId: s.conversationId,
        actorDisplayName: s.actorDisplayName,
      });
      if (
        kindStr === 'relationship_blocked'
        || kindStr === 'relationship_unblocked'
      ) {
        const streamActorPtid = raw.actor_ptid?.trim() ?? '';
        const targetActorPtid = s.actorPtid === streamActorPtid
          ? s.targetPtid
          : s.actorPtid;
        if (streamActorPtid && targetActorPtid) {
          eventBus.publish(EVENT.RELATIONSHIP_CHANGED, {
            targetActorPtid,
            action: kindStr === 'relationship_blocked' ? 'block' : 'unblock',
          });
        }
      }
      return;
    }
    case 'actorProfileChanged': {
      const p = kind.value;
      if (!p.actorPtid) {
        log.warn('eventStream', 'actorProfileChanged missing actorPtid, dropping', { eventId });
        return;
      }
      // Identifiers-only wake: subscribers invalidate the cached profile and
      // refetch the authoritative projection for this actor.
      eventBus.publish(EVENT.REALTIME_ACTOR_PROFILE_CHANGED, {
        eventId,
        actorPtid: p.actorPtid,
        changedTsUnixMs: Number(p.changedTsUnixMs),
      });
      return;
    }
    case 'moment':
      dispatchMomentEvent(
        eventId,
        raw.actor_ptid?.trim() ?? '',
        raw.session_epoch ?? 0,
        raw.station_peer_id?.trim() ?? '',
        normalizeStationUrl(raw.station_url),
        kind.value,
      );
      return;
    default:
      return;
  }
}

export function dispatchRealtimeFrameForAcceptance(raw: RawRealtimeEnvelope | undefined | null): void {
  handleFrame(raw);
}

function dispatchMomentEvent(
  eventId: string,
  targetActorPtid: string,
  sessionEpoch: number,
  stationPeerId: string,
  stationUrl: string,
  event: MomentEvent,
): void {
  if (
    !targetActorPtid
    || (!stationPeerId && !stationUrl)
    || event.targetActorPtid !== targetActorPtid
  ) {
    log.warn('eventStream', 'MomentEvent stream scope mismatch, dropping', {
      targetActorPtid,
      eventTargetActorPtid: event.targetActorPtid,
    });
    return;
  }
  const occurredAtUnixMs = Number(event.occurredTsUnixMs || 0n);
  const base = {
    eventId,
    targetActorPtid,
    sessionEpoch,
    stationPeerId,
    stationUrl,
    postId: event.postId,
    authorActorPtid: event.authorActorPtid || undefined,
    occurredAtUnixMs,
  };

  switch (event.kind) {
    case MomentEvent_Kind.CREATED:
      eventBus.publish(EVENT.MOMENT_CREATED, {
        ...base,
        audience: event.audience || undefined,
      });
      return;
    case MomentEvent_Kind.DELETED:
      if (event.audience) {
        const reason = privateRevocationReasonFromWire(event.audience);
        if (!reason) {
          eventBus.publish(EVENT.MOMENT_RESYNC_REQUESTED, {
            newestEventId: eventId,
            reason: 'unknown-private-revocation',
          });
          return;
        }
        eventBus.publish(EVENT.MOMENT_REVOKED, {
          ...base,
          reason,
        });
        return;
      }
      eventBus.publish(EVENT.MOMENT_DELETED, {
        ...base,
        deletedByActorPtid: event.actorPtid || undefined,
      });
      return;
    case MomentEvent_Kind.COMMENTED:
      eventBus.publish(EVENT.MOMENT_COMMENTED, {
        ...base,
        commentId: event.commentId,
        commentAuthorActorPtid: event.actorPtid || undefined,
      });
      return;
    case MomentEvent_Kind.UPDATED:
      eventBus.publish(EVENT.MOMENT_UPDATED, base);
      return;
    case MomentEvent_Kind.REACTED:
      eventBus.publish(EVENT.MOMENT_REACTED, {
        ...base,
        commentId: event.commentId || undefined,
        reactionActorPtid: event.actorPtid || undefined,
        kind: event.reactionKind || undefined,
        removed: Boolean(event.removed),
      });
      return;
    default:
      log.warn('eventStream', 'unknown MomentEvent kind, dropping', { kind: event.kind });
  }
}

function normalizeStationUrl(stationUrl: string | undefined): string {
  return stationUrl?.trim().replace(/\/+$/, '') ?? '';
}

// Inverse of GroupMembershipChange.Kind enum. Align with proto:
// KIND_UNSPECIFIED=0, KIND_ADDED=1, KIND_REMOVED=2, KIND_LEFT=3,
// KIND_UPDATED=4, KIND_TRANSFERRED=5, KIND_DISSOLVED=6.
function groupMembershipKindFromEnum(value: number): 'ADDED' | 'REMOVED' | 'LEFT' | 'UPDATED' | 'TRANSFERRED' | 'DISSOLVED' | null {
  switch (value) {
    case 1:
      return 'ADDED';
    case 2:
      return 'REMOVED';
    case 3:
      return 'LEFT';
    case 4:
      return 'UPDATED';
    case 5:
      return 'TRANSFERRED';
    case 6:
      return 'DISSOLVED';
    default:
      return null;
  }
}

function conversationSettingsKindFromEnum(value: number): 'friend' | 'group' | null {
  switch (value) {
    case ConversationSettingsChanged_Kind.FRIEND:
      return 'friend';
    case ConversationSettingsChanged_Kind.GROUP:
      return 'group';
    default:
      return null;
  }
}

// Inverse of MessageMutation_Kind enum. Keep aligned with the
// proto: KIND_UNSPECIFIED=0, RECALL=1, EDIT=2, DELETE=3.
function mutationKindFromEnum(value: number): 'RECALL' | 'EDIT' | 'DELETE' | null {
  switch (value) {
    case 1: return 'RECALL';
    case 2: return 'EDIT';
    case 3: return 'DELETE';
    default: return null;
  }
}

// Mirror of station's receiptKindMap. Keep both tables aligned —
// adding a new MessageReceipt_Kind on the proto side requires
// growing this and the Station-side reverse map together.
function receiptKindFromEnum(value: number): 'DELIVERED' | 'READ' | null {
  // From generated MessageReceipt_Kind enum:
  //   KIND_UNSPECIFIED=0, DELIVERED=1, READ=2.
  switch (value) {
    case 1: return 'DELIVERED';
    case 2: return 'READ';
    default: return null;
  }
}

function socialGraphKindFromEnum(value: number): RealtimeSocialGraphEventPayload['kind'] | null {
  switch (value) {
    case 1: return 'friend_request_received';
    case 2: return 'friend_request_accepted';
    case 3: return 'friend_request_rejected';
    case 4: return 'conversation_created';
    case 5: return 'unfriended';
    case 6: return 'relationship_blocked';
    case 7: return 'relationship_unblocked';
    default: return null;
  }
}

function privateRevocationReasonFromWire(
  value: string,
): PrivateResourceRevocationReason | null {
  switch (value) {
    case 'PRIVATE_RESOURCE_INVALIDATION_REASON_RESOURCE_DELETED':
      return 'RESOURCE_DELETED';
    case 'PRIVATE_RESOURCE_INVALIDATION_REASON_RELATIONSHIP_REVOKED':
      return 'RELATIONSHIP_REVOKED';
    case 'PRIVATE_RESOURCE_INVALIDATION_REASON_RECIPIENT_BLOCKED':
      return 'RECIPIENT_BLOCKED';
    default:
      return null;
  }
}

// Inverse of station's signalKindMap. Keep these tables aligned —
// adding a new CallSignal_Kind on the proto side requires growing
// both maps in lockstep.
function signalKindFromEnum(value: number): RealtimeCallSignalKind | null {
  // The enum values come from the generated CallSignal_Kind proto:
  //   OFFER=1, ANSWER=2, CANDIDATE=3, HANGUP=4,
  //   CALL_REQUEST=5, CALL_ACCEPT=6, CALL_REJECT=7, CALL_END=8,
  //   ROOM_ACTIVE=9, ROOM_ENDED=10, CALL_NO_ANSWER=11
  //   (KIND_UNSPECIFIED=0).
  switch (value) {
    case 1: return 'OFFER';
    case 2: return 'ANSWER';
    case 3: return 'CANDIDATE';
    case 4: return 'HANGUP';
    case 5: return 'CALL_REQUEST';
    case 6: return 'CALL_ACCEPT';
    case 7: return 'CALL_REJECT';
    case 8: return 'CALL_END';
    case 9: return 'ROOM_ACTIVE';
    case 10: return 'ROOM_ENDED';
    case 11: return 'CALL_NO_ANSWER';
    default: return null;
  }
}

function base64ToBytes(b64: string): Uint8Array {
  // atob is fine for the small SSE payloads we send (single message
  // protobuf, tens of KB at the high end). For very large payloads we
  // would switch to a streaming decoder; not needed yet.
  const binary = atob(b64);
  const len = binary.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
