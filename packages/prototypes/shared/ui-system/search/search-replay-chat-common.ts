/** Messaging branch of the existing original-operation/common-input boundary. */
import type { CommonFixtureContext } from './search-replay-common';
import type { CommonContentObject, MessagingProjection, MessagingTimeEvidence,
  MessagingWindowTimeEvidence, PrototypeSearchReplay } from './search-replay.types';
import type { ChatMessage, ThreadReply } from '../chat/chat-data';
import { kindForEmoji } from '../../chat-domain/reactions';
import { capturedReadKey, capturedResourceKey, capturedRowRead, capturedRows } from './search-replay-reads';
import { capturedResourceSchema, checkInputBudget, ensure, messagingTimeEvidenceSchema,
  nativeMessagingSchema, readObservationSchema } from './search-replay-schema';

type JsonObject = Record<string, unknown>;
const object = (value: unknown, detail: string): JsonObject => {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_MESSAGING_OBSERVATION', detail);
  return value as JsonObject;
};
const list = (value: unknown, detail: string): JsonObject[] => {
  ensure(Array.isArray(value), 'INVALID_MESSAGING_OBSERVATION', detail);
  return value.map(item => object(item, detail));
};
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => [key, canonical(item)]));
  return value;
}
const same = (left: unknown, right: unknown) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
function known(value: unknown, detail: string) {
  const observed = object(value, detail);
  ensure(observed.status === 'acquired' && Object.hasOwn(observed, 'value'),
    'MISSING_MESSAGING_DISPLAY', detail);
  return observed.value;
}
export function messagingCommonFingerprint(replay: PrototypeSearchReplay, projection: MessagingProjection) {
  return JSON.stringify([projection, projection.openedBy.map(context => {
    const frame = replay.frames.find(frame => frame.id === context.frameId);
    return [frame && [frame.id, frame.revision, frame.mode, frame.filter],
      frame && capturedRows(frame).find(row => row.rowKey === context.rowKey),
      frame && capturedRowRead(frame, context.rowKey),
      frame?.readObservation?.reads.find(read => read.requestId === context.readRequestId),
      frame?.targets.find(target => target.rowKey === context.rowKey),
      replay.opens.find(open => open.originalRequestId === context.originalRequestId)];
  })]);
}

async function verifyBodies(
  context: CommonFixtureContext, mapping: CommonContentObject, observed: JsonObject,
) {
  const messages = list(observed.messages, 'original Messaging window');
  const thread = observed.thread === undefined ? undefined : object(observed.thread, 'original thread');
  const replies = thread ? list(thread.replies, 'original thread window') : [];
  const bodies = new Map<string, JsonObject>();
  for (const window of [messages, replies]) {
    ensure(new Set(window.map(body => body.id)).size === window.length,
      'DUPLICATE_MESSAGING_BODY', mapping.objectKey);
    for (const body of window) {
      ensure(typeof body.id === 'string' && !!body.id
        && (!bodies.has(body.id) || same(bodies.get(body.id), body)),
      'MIXED_MESSAGING_BODY', mapping.objectKey);
      bodies.set(body.id, body);
    }
  }
  ensure(bodies.size > 0 && mapping.bodies.length === bodies.size
    && new Set(mapping.bodies.map(body => body.id)).size === bodies.size,
  'INCOMPLETE_MESSAGING_WINDOW', mapping.objectKey);
  const texts = new Map<string, string>();
  for (const [id, body] of bodies) {
    const binding = mapping.bodies.find(item => item.id === id);
    const sample = context.samples.find(item => item.sampleKey === binding?.sampleKey);
    ensure(binding && sample && sample.kind === 'message' && sample.authorKey === 'bob'
      && sample.audience === null && typeof sample.text === 'string' && !!sample.text
      && body.authorId === context.authorId && body.senderPtid === context.authorId
      && body.conversationId === context.conversationId && body.from === 'peer',
    'WRONG_MESSAGING_SAMPLE', id);
    const expected = await context.digest(sample.text);
    const idHash = (await context.digest(id)).sha256;
    const receipt = await context.load(binding.receiptRef);
    const readback = await context.load(binding.readbackRef);
    const write = object(receipt.receipt, 'original Messaging write');
    const original = object(readback.readback, 'original Messaging readback');
    ensure(same(sample.textDigest, expected) && same(receipt.textDigest, expected)
      && same(body.body, expected) && context.sameRef(receipt.inputRef, context.inputRef)
      && context.sameRef(readback.inputRef, context.inputRef)
      && receipt.sampleKey === sample.sampleKey && readback.sampleKey === sample.sampleKey
      && receipt.resourceId === id && receipt.resourceIdSha256 === idHash && write.messageId === id
      && readback.originalRequestId === mapping.originalRequestId
      && context.sameRef(readback.targetObservationRef, mapping.targetObservationRef)
      && original.messageId === id && original.conversationId === context.conversationId
      && original.textSha256 === expected.sha256 && original.textByteLength === expected.byteLength
      && original.authorPtidSha256 === (await context.digest(context.authorId)).sha256,
    'WRONG_MESSAGING_BODY_RECEIPT', id);
    const parent = binding.parentReceiptRef
      ? mapping.bodies.find(item => context.sameRef(item.receiptRef, binding.parentReceiptRef!)) : undefined;
    ensure(sample.parentKey === (parent?.sampleKey ?? null)
      && receipt.parentId === (parent?.id ?? null)
      && (body.threadRootUlid || null) === (parent?.id ?? null)
      && (body.replyToUlid || null) === (parent?.id ?? null)
      && original.threadRootMessageId === (parent?.id ?? null)
      && original.replyToMessageId === (parent?.id ?? null),
    'WRONG_MESSAGING_BODY_PARENT', id);
    if (write.batchReceipt !== undefined) {
      const batch = object(write.batchReceipt, 'original batch write');
      const index = Number(String(sample.sampleKey).match(/^filler-([1-9]\d*)$/)?.[1]);
      const ids = batch.messageIds;
      ensure(Array.isArray(ids) && batch.conversationId === context.conversationId
        && batch.count === ids.length && new Set(ids).size === ids.length && ids.includes(id)
        && write.batchIndex === index && Number.isSafeInteger(index),
      'WRONG_MESSAGING_BATCH_RECEIPT', id);
    } else {
      const projection = object(write.projection, 'original write projection');
      ensure(projection.messageId === id && projection.conversationId === context.conversationId
        && projection.senderPtid === context.authorId && projection.content === sample.text
        && (projection.threadRootMessageId || null) === (parent?.id ?? null)
        && (projection.replyToMessageId || null) === (parent?.id ?? null),
      'WRONG_MESSAGING_WRITE_PROJECTION', id);
    }
    texts.set(id, sample.text);
  }
  return { messages, replies, thread, texts };
}

function originalTime(body: JsonObject, display: JsonObject, surface: 'main' | 'thread') {
  messagingTimeEvidenceSchema(display.timeEvidence, `original ${surface} time: ${body.id}`);
  const evidence = display.timeEvidence as MessagingTimeEvidence;
  const excluded = surface === 'main' && !!body.threadRootUlid;
  ensure(evidence.surface === surface && evidence.messageId === body.id
    && evidence.senderPtid === body.senderPtid && evidence.senderPtid === body.authorId
    && typeof body.sentAtMs === 'number' && Number.isFinite(body.sentAtMs) && body.sentAtMs >= 0
    && !Number.isNaN(new Date(body.sentAtMs).getTime()) && evidence.sentAtMs === body.sentAtMs
    && (body.sentAtMs !== 0 || evidence.resolved === '')
    && same(display.at, evidence.domAt)
    && (excluded ? evidence.domState === 'not-on-surface'
      : evidence.domState !== 'not-on-surface')
    && (evidence.domState === 'mounted'
      ? evidence.domAt.status === 'acquired' && evidence.domAt.value === evidence.resolved
      : evidence.domAt.status === 'unknown'),
  'WRONG_MESSAGING_TIME_EVIDENCE', String(body.id));
  // No Portal formatter or seed: resolved is bound to the original artifact.
  return evidence;
}
function windowDisplays(bodies: JsonObject[], value: unknown, detail: string) {
  const displays = list(value, detail);
  ensure(same(displays.map(display => display.id), bodies.map(body => body.id)),
    'WRONG_MESSAGING_DISPLAY_WINDOW', detail);
  return displays;
}
function messageFields(
  body: JsonObject, displays: JsonObject[], senders: JsonObject[], texts: Map<string, string>,
  observed: JsonObject, surface: 'main' | 'thread',
): ChatMessage {
  const sender = senders.find(sender => sender.id === body.authorId);
  const display = displays.find(display => display.id === body.id);
  ensure(sender && display && typeof sender.name === 'string' && sender.isSelf === false
    && body.type === 1 && Array.isArray(body.attachments) && body.attachments.length === 0
    && !body.serviceMessage && !body.encrypted && !body.error
    && !(body.mentions as unknown[] | undefined)?.length && !body.mentionAll
    && typeof body.recalled === 'boolean' && typeof body.sentAtMs === 'number'
    && Number.isFinite(body.sentAtMs) && body.sentAtMs >= 0,
  'UNSUPPORTED_MESSAGING_FIELDS', String(body.id));
  const at = originalTime(body, display, surface).resolved;
  const result: ChatMessage = { id: body.id as string, from: 'peer', senderName: sender.name,
    text: texts.get(body.id as string)!, at, ts: body.sentAtMs, kind: 'text', recalled: body.recalled };
  const tone = object(display.tone, 'message avatar');
  if (tone.status === 'acquired') {
    ensure(typeof tone.value === 'string', 'INVALID_MESSAGING_OBSERVATION', 'message avatar');
    result.senderTone = tone.value;
  } else ensure(tone.status === 'unknown', 'INVALID_MESSAGING_OBSERVATION', 'message avatar');
  if (body.editedAtMs !== undefined) {
    ensure(typeof body.editedAtMs === 'number' && Number.isFinite(body.editedAtMs) && body.editedAtMs >= 0,
      'INVALID_MESSAGING_OBSERVATION', 'edited timestamp');
    result.edited = body.editedAtMs > 0;
  }
  if (body.deliveryState) {
    ensure(body.deliveryState === 'consumed'
      || ['sending', 'sent', 'delivered', 'read', 'failed'].includes(String(body.deliveryState)),
      'UNSUPPORTED_MESSAGING_FIELDS', 'original delivery state');
    // The original receiver stores consumed; incoming rows have no sender status.
    if (body.deliveryState !== 'consumed') result.status = body.deliveryState as ChatMessage['status'];
  }
  const pins = object(observed.pins, 'original pins');
  if (Object.hasOwn(pins, result.id)) result.pinned = true;
  const reactions = object(observed.reactions, 'original reactions');
  if (Object.hasOwn(reactions, result.id)) {
    const entries = list(reactions[result.id], 'original reactions');
    const counts: NonNullable<ChatMessage['reactions']>['counts'] = {};
    const viewer: NonNullable<ChatMessage['reactions']>['viewer'][number][] = [];
    const seen = new Set<string>();
    for (const reaction of entries) {
      const kind = typeof reaction.emoji === 'string' ? kindForEmoji(reaction.emoji) : undefined;
      const key = JSON.stringify([reaction.actorPtid, reaction.emoji]);
      ensure(kind && typeof reaction.actorPtid === 'string' && !!reaction.actorPtid && !seen.has(key),
        'UNSUPPORTED_MESSAGING_REACTION', result.id);
      seen.add(key); counts[kind] = (counts[kind] ?? 0) + 1;
      if (reaction.actorPtid === observed.actorId) viewer.push(kind);
    }
    result.reactions = { counts, viewer };
  }
  if (body.replyToUlid) {
    const parent = texts.get(body.replyToUlid as string);
    ensure(parent !== undefined, 'MISSING_MESSAGING_PARENT', result.id);
    result.replyTo = { who: sender.name, text: parent };
  }
  return result;
}

/** Assembly and verification consume one original presentation mapping. */
export function originalMessagingFields(observed: JsonObject, texts: Map<string, string>) {
  const messages = list(observed.messages, 'original Messaging window');
  const thread = observed.thread === undefined ? undefined : object(observed.thread, 'original thread');
  const replies = thread ? list(thread.replies, 'original thread window') : [];
  const presentation = object(observed.presentation, 'original Messaging display');
  const display = object(presentation.conversation, 'original conversation display');
  const nativeConversation = object(observed.conversationDisplay, 'original conversation projection');
  const senders = list(observed.senders, 'original senders');
  const mainDisplays = windowDisplays(messages, presentation.messages, 'original message display');
  const replyDisplays = thread
    ? windowDisplays(replies, presentation.replies, 'original reply display') : [];
  ensure(typeof observed.originalRequestId === 'string' && !!observed.originalRequestId,
    'WRONG_MESSAGING_TIME_EVIDENCE', 'original Open identity');
  const timeEvidence: MessagingWindowTimeEvidence = {
    originalRequestId: observed.originalRequestId,
    main: messages.map((body, index) => originalTime(body, mainDisplays[index], 'main')),
  };
  if (thread) {
    const root = messages.find(body => body.id === thread.rootId);
    const rootDisplay = object(presentation.threadRoot, 'original thread root display');
    ensure(root && !root.threadRootUlid && rootDisplay.id === root.id
      && !replies.some(body => body.id === root.id),
    'WRONG_MESSAGING_TIME_EVIDENCE', 'thread root');
    const loadedIds = thread.loadedMessageIds;
    ensure(Array.isArray(loadedIds) && loadedIds.every(id => typeof id === 'string' && !!id)
      && new Set(loadedIds).size === loadedIds.length
      && loadedIds.every(id => id === root.id || replies.some(body => body.id === id)),
    'WRONG_MESSAGING_THREAD_SELECTION', 'complete loaded thread');
    const loadedReplyIds = loadedIds.filter(id => id !== root.id);
    ensure(loadedReplyIds.length ? thread.replySource === 'loaded-thread'
      && same(loadedReplyIds, replies.map(body => body.id))
      : thread.replySource === 'current-messages'
        && same(replies, messages.filter(body => body.id !== root.id && body.threadRootUlid === root.id)),
    'WRONG_MESSAGING_THREAD_SELECTION', 'original root/reply selection');
    const rootTime = originalTime(root, rootDisplay, 'thread');
    ensure(rootTime.domState === 'mounted', 'WRONG_MESSAGING_TIME_EVIDENCE', 'mounted thread root');
    timeEvidence.thread = { rootId: String(thread.rootId),
      root: rootTime,
      replies: replies.map((body, index) => originalTime(body, replyDisplays[index], 'thread')) };
  } else ensure(presentation.threadRoot === undefined && presentation.replies === undefined,
    'WRONG_MESSAGING_TIME_EVIDENCE', 'unexpected thread display');
  const preview = object(observed.preview, 'original preview');
  const previewMessage = messages.filter(body => !body.threadRootUlid).at(-1);
  ensure(preview.type === 1 && previewMessage && preview.id === previewMessage.id
    && previewMessage.authorId === preview.senderPtid && same(previewMessage.body, preview.body)
    && texts.has(String(preview.id)),
    'UNBOUND_MESSAGING_PREVIEW', String(nativeConversation.id));
  const last = texts.get(String(preview.id))!;
  const previewSender = senders.find(sender => sender.id === preview.senderPtid);
  ensure(previewSender && typeof previewSender.name === 'string',
    'INVALID_MESSAGING_OBSERVATION', 'original preview sender');
  const avatar = display.avatar === undefined ? undefined : object(display.avatar, 'conversation image');
  ensure(!nativeConversation.avatar || avatar?.status === 'acquired',
    'MISSING_MESSAGING_DISPLAY', 'conversation image');
  const avatarImage = avatar?.status === 'acquired' ? known(avatar, 'conversation image') : undefined;
  ensure(avatarImage === undefined || typeof avatarImage === 'string'
    && avatarImage === nativeConversation.avatar && avatarImage.startsWith('data:image/'),
  'WRONG_MESSAGING_AVATAR', 'original inline conversation image');
  return {
    conversation: {
      id: nativeConversation.id, kind: nativeConversation.kind === 'group' ? 'group' : 'person',
      name: known(display.name, 'conversation name'), last: nativeConversation.kind === 'group'
        ? `${previewSender.name}: ${last}` : last,
      lastAt: known(display.lastAt, 'conversation time'), lastTs: nativeConversation.lastActivityMs,
      unread: known(display.unread, 'conversation unread'), tone: known(display.tone, 'conversation avatar'),
      pinned: known(display.pinned, 'conversation pinned'), muted: nativeConversation.muted,
      ...(avatarImage === undefined ? {} : { avatarImage }),
      ...(nativeConversation.selfDirect !== undefined ? { selfDirect: nativeConversation.selfDirect } : {}),
    },
    timeEvidence: [timeEvidence],
    messages: messages.map(body => messageFields(body, mainDisplays, senders, texts, observed, 'main')),
    threads: thread ? { [String(thread.rootId)]: replies.map(body => {
      const message = messageFields(body, replyDisplays, senders, texts, observed, 'thread');
      return { id: message.id, from: message.from, senderName: message.senderName,
        text: message.text, at: message.at } satisfies ThreadReply;
    }) } : {},
  };
}

export async function prepareMessagingCommonObjects(replay: PrototypeSearchReplay, context: CommonFixtureContext) {
  const projections = replay.objects.filter((item): item is MessagingProjection => item.kind === 'messaging');
  const verified = new Map<string, string>();
  for (const projection of projections) {
    const mappings = (replay.commonFixture?.objects ?? []).filter(mapping => mapping.objectKey === projection.objectKey);
    ensure(mappings.length === projection.openedBy.length
      && new Set(mappings.map(mapping => mapping.originalRequestId)).size === mappings.length,
    'INCOMPLETE_MESSAGING_PROJECTION', projection.objectKey);
    ensure(Array.isArray(projection.timeEvidence) && same(
      projection.timeEvidence.map(window => window.originalRequestId),
      projection.openedBy.map(opened => opened.originalRequestId)),
    'WRONG_MESSAGING_TIME_EVIDENCE', 'original Open windows');
    for (const [windowIndex, opened] of projection.openedBy.entries()) {
      const mapping = mappings.find(mapping => mapping.originalRequestId === opened.originalRequestId);
      const frame = replay.frames.find(frame => frame.id === opened.frameId);
      const target = frame?.targets.find(target => target.originalRequestId === opened.originalRequestId
        && target.rowKey === opened.rowKey);
      const open = replay.opens.find(open => open.originalRequestId === opened.originalRequestId);
      ensure(mapping && frame && target?.binding === 'messaging.device.open' && open?.outcome === 'accepted'
        && target.objectKey === projection.objectKey && projection.conversation.id === context.conversationId
        && opened.provenance.some(ref => context.sameRef(ref, mapping.targetObservationRef))
        && projection.provenance.some(ref => context.sameRef(ref, mapping.targetObservationRef)),
      'WRONG_MESSAGING_OBSERVATION_BINDING', projection.objectKey);
      const observed = await context.load(mapping.targetObservationRef);
      capturedResourceSchema(observed.requested, 'Messaging original requested');
      capturedResourceSchema(observed.resolved, 'Messaging original resolved');
      readObservationSchema({ responseRead: observed.read, reads: [observed.read], rows: [] }, 'Messaging original read');
      const read = frame.readObservation?.reads.find(read => read.requestId === target.readRequestId);
      const actual = observed as unknown as {
        requested: typeof target.requested; resolved: typeof target.resolved; read: NonNullable<typeof read>;
      };
      ensure(observed.accepted === true && observed.identity === replay.identity.readIdentity
        && observed.actorId === projection.actorId && String(observed.sessionEpoch) === projection.activationId
        && observed.originalRequestId === opened.originalRequestId
        && observed.sourceId === target.sourceId && observed.rowKey === target.rowKey
        && observed.readRequestId === target.readRequestId && read
        && capturedReadKey(actual.read) === capturedReadKey(read)
        && capturedResourceKey(actual.requested) === capturedResourceKey(target.requested)
        && capturedResourceKey(actual.resolved) === capturedResourceKey(target.resolved)
        && same(observed.destination, target.destination) && same(opened.destination, target.destination)
        && observed.resolverBinding === target.binding && observed.retention === projection.retention
        && projection.revision === target.resolved.contentRevision
        && object(observed.window, 'original loaded window').loaded === true
        && object(observed.conversation, 'original conversation').conversationId === context.conversationId,
      'WRONG_MESSAGING_ORIGINAL_OPERATION', projection.objectKey);
      const originalOpen = await context.load(open.originalOpenRef);
      const operation = object(originalOpen.observation, 'original Messaging Open');
      const originalRow = capturedRowRead(frame, target.rowKey);
      ensure(originalOpen.artifactKind === 'search-original-open'
        && context.sameRef(originalOpen.frameRef, frame.nativeObservationRef)
        && originalRow?.stage === 'final' && same(operation.rowRead, originalRow)
        && operation.requestId === opened.originalRequestId && operation.generation === observed.generation
        && operation.identity === observed.identity && operation.outcome === 'opened'
        && operation.phase === 'original-target' && operation.sourceId === target.sourceId
        && same(operation.read, observed.read) && same(operation.resource, observed.requested)
        && same(object(operation.resolved, 'original resolve').resource, observed.resolved)
        && object(operation.resolved, 'original resolve').resolverBinding === target.binding
        && open.originalResolveRef && context.sameRef(open.originalResolveRef, open.originalOpenRef),
      'WRONG_MESSAGING_ORIGINAL_OPEN', projection.objectKey);
      const loaded = await verifyBodies(context, mapping, observed);
      const nativeConversation = object(observed.conversationDisplay, 'original conversation projection');
      const conversation = object(observed.conversation, 'original conversation');
      const senders = list(observed.senders, 'original senders');
      ensure(new Set(senders.map(sender => sender.id)).size === senders.length
        && nativeConversation.id === context.conversationId && ['friend', 'group'].includes(String(nativeConversation.kind))
        && `station:${conversation.authorityStationPeerId}` === target.resolved.authorityNamespace
        && conversation.kind === (nativeConversation.kind === 'group' ? 'CONVERSATION_KIND_GROUP' : 'CONVERSATION_KIND_DIRECT'),
      'INVALID_MESSAGING_OBSERVATION', 'original conversation projection');
      const fields = originalMessagingFields(observed, loaded.texts);
      ensure(same(projection.timeEvidence[windowIndex], fields.timeEvidence[0]),
        'WRONG_MESSAGING_TIME_EVIDENCE', opened.originalRequestId);
      const expected = {
        ...projection,
        ...fields, timeEvidence: projection.timeEvidence,
      };
      // Plaintext enters only from verified pre-write samples; every other
      // caller-supplied field must exactly match the original loaded owner.
      projection.messages.forEach(message => {
        const body = loaded.messages.find(body => body.id === message.id);
        ensure(body && loaded.texts.has(message.id), 'INCOMPLETE_MESSAGING_WINDOW', message.id);
        message.text = loaded.texts.get(message.id)!;
        if (message.replyTo) {
          ensure(typeof body.replyToUlid === 'string' && loaded.texts.has(body.replyToUlid),
            'MISSING_MESSAGING_PARENT', message.id);
          message.replyTo.text = loaded.texts.get(body.replyToUlid)!;
        }
      });
      for (const replies of Object.values(projection.threads)) for (const reply of replies) {
        ensure(loaded.texts.has(reply.id), 'INCOMPLETE_MESSAGING_WINDOW', reply.id);
        reply.text = loaded.texts.get(reply.id)!;
      }
      projection.conversation.last = expected.conversation.last;
      nativeMessagingSchema(expected, 'original Messaging projection');
      ensure(same(projection, expected), 'WRONG_MESSAGING_LOADED_FIELDS', projection.objectKey);
      checkInputBudget(replay);
    }
    verified.set(projection.objectKey, messagingCommonFingerprint(replay, projection));
  }
  return verified;
}
