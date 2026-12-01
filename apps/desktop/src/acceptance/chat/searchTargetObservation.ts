/** Observes the context loaded by the original Messaging Open; never acquires it. */
import { toJson } from '@bufbuild/protobuf';
import { buildChatThreadSurface } from '@peers-touch/client-chat-core';
import { ConversationKind, ConversationSchema, ConversationStatus } from '../../gen/proto/domain/chat/conversation_pb';
import { ResourceRefSchema, SourceReadStateSchema } from '../../gen/proto/domain/search/search_pb';
import { messagingDomainRuntime } from '../../messaging/runtime';
import { captureSearchIdentity } from '../../services/search';
import { useSearchStore } from '../../store/search';
import { useSessionStore } from '../../store/session';
import { socialThreadKey, useSocialChatStore } from '../../store/socialChat';
import type { DesktopIMMessageProjection } from '../../store/socialProjection';
import { observeMessagingPresentation } from './searchTargetPresentation';

const refused = (reason: string) => ({ accepted: false as const, reason });
const signature = (value: unknown) => JSON.stringify(value,
  (_key, item: unknown) => typeof item === 'bigint' ? item.toString() : item);
const MAX_OBSERVATION_BYTES = 8 * 1024 * 1024;

function captureLoadedTarget(originalRequestId: string) {
  const identity = captureSearchIdentity();
  const open = useSearchStore.getState().openObservation;
  if (!open || open.requestId !== originalRequestId) return refused('missing-or-superseded-open');
  if (!identity || open.identity !== identity) return refused('scope-changed');
  if (open.phase !== 'original-target' || open.outcome !== 'opened' || !open.resolved?.resource) {
    return refused('original-target-not-opened');
  }
  if (open.resolved.resolverBinding !== 'messaging.device.open') return refused('unsupported-original-binding');
  const read = open.read, row = open.rowRead;
  if (!read || !row || row.stage !== 'final' || read.identity !== identity
    || row.requestId !== read.requestId || row.sourceId !== open.sourceId
    || !read.sources.some(source => source.sourceId === open.sourceId)
    || signature(toJson(ResourceRefSchema, row.resource))
      !== signature(toJson(ResourceRefSchema, open.resource))) return refused('missing-original-read');
  const scope = messagingDomainRuntime.captureScope();
  const session = useSessionStore.getState(), social = useSocialChatStore.getState();
  if (!scope || !messagingDomainRuntime.isCurrent(scope)
    || scope.actorPtid !== session.currentUser?.actorPtid || scope.actorPtid !== social.currentUserPtid) {
    return refused('messaging-owner-not-ready');
  }
  const resource = open.resolved.resource;
  const conversationId = resource.conversationId;
  const conversation = social.conversations.find(item => item.conversationId === conversationId);
  if (!conversation || conversation.status === ConversationStatus.DISSOLVED
    || ![ConversationKind.DIRECT, ConversationKind.GROUP].includes(conversation.kind)
    || `station:${conversation.authorityStationPeerId}` !== resource.authorityNamespace
    || !['message', 'conversation'].includes(resource.kind)) return refused('invalid-loaded-conversation');
  const kind = conversation.kind === ConversationKind.GROUP ? 'group' : 'friend';
  if (social.activeTab !== kind
    || (kind === 'group' ? social.activeGroupUlid : social.activeSessionUlid) !== conversationId) {
    return refused('destination-changed');
  }
  const messages = social.getIMMessages(kind, conversationId);
  const messageId = resource.kind === 'message' ? resource.anchor?.id || resource.messageId : undefined;
  const anchor = messageId ? messages.find(message => message.id === messageId) : undefined;
  if (resource.kind === 'message' && !anchor) return refused('missing-loaded-anchor');
  const rootId = anchor?.threadRootUlid;
  if (rootId && social.openThreadRootUlid !== rootId) return refused('thread-destination-changed');
  const threadKey = rootId ? socialThreadKey(kind, conversationId, rootId) : undefined;
  const loadedThreadMessages = rootId ? social.getIMThreadMessages(kind, conversationId, rootId) : [];
  const threadSurface = rootId ? buildChatThreadSurface({
    rootUlid: rootId, currentMessages: messages, loadedThreadMessages,
  }) : undefined;
  const threadRoot = threadSurface?.rootMessage;
  const replies = threadSurface?.replies ?? [];
  if (rootId && (!threadRoot || threadRoot.id !== rootId
    || !messages.some(message => message.id === rootId)
    || !replies.some(message => message.id === messageId))) return refused('missing-loaded-thread');
  // The renderer prefers a loaded root. Every overlapping raw row must agree
  // with the main projection, including body and exact timestamp, before capture.
  for (const message of loadedThreadMessages) {
    const main = messages.find(item => item.id === message.id);
    if (main && signature(main) !== signature(message)) {
      const fields = [...new Set([...Object.keys(main), ...Object.keys(message)])];
      const differingFields = fields.filter(field =>
        signature(main[field as keyof DesktopIMMessageProjection])
          !== signature(message[field as keyof DesktopIMMessageProjection]));
      return { ...refused('mixed-loaded-thread'), differingFields };
    }
  }
  // Common Search samples are TEXT only. Do not discard media or service content.
  const validWindow = (window: DesktopIMMessageProjection[]) =>
    new Set(window.map(message => message.id)).size === window.length && window.every(message =>
      message.id && message.senderPtid && message.conversationId === conversationId
      && message.type === 1 && !message.attachments.length && !message.serviceMessage);
  if (!validWindow(messages) || !validWindow(loadedThreadMessages) || !validWindow(replies)) return refused('unsupported-loaded-window');
  const projection = social.getIMConversations().find(item => item.id === conversationId);
  if (!projection) return refused('missing-conversation-projection');
  // getIMConversations selects the last loaded main message. The message
  // projection preserves that order and explicit threadRootUlid; do not find
  // a preview's identity by equal text or acquire an unloaded cached preview.
  const mainMessages = messages.filter(message => !message.threadRootUlid);
  const previewMessage = mainMessages[mainMessages.length - 1];
  if (projection.preview && (!previewMessage
    || projection.preview.type !== previewMessage.type
    || projection.preview.senderPtid !== previewMessage.senderPtid
    || projection.preview.content !== previewMessage.content)) {
    return refused('unbound-conversation-preview');
  }
  const presentation = observeMessagingPresentation(conversationId, messages,
    rootId ? { rootId, root: threadRoot!, replies } : undefined);
  if (!presentation.accepted) return refused(`messaging-presentation:${presentation.reason}`);
  const snapshot = structuredClone({
    identity, originalOpen: open, scope, actorId: scope.actorPtid, sessionEpoch: session.sessionEpoch,
    conversation: toJson(ConversationSchema, conversation), projection,
    previewId: projection.preview ? previewMessage!.id : undefined,
    destination: rootId ? { kind: 'thread' as const, conversationId, rootId, replyId: messageId! }
      : { kind: 'conversation' as const, conversationId, ...(messageId ? { messageId } : {}) },
    messages, replies, rootId, loadedThreadMessages,
    presentation,
    // Preserve what the original owner knows, including absent paging metadata.
    window: {
      loaded: social.messages[conversationId] !== undefined, loading: social.loading,
      hasMore: social.messageHasMore[conversationId], nextBeforeSequence: social.messageNextBeforeSequence[conversationId],
      loadingMore: social.messageLoadingMore[conversationId],
    },
    threadWindow: threadKey ? {
      loaded: social.threadMessages[threadKey] !== undefined, loading: social.threadLoading[threadKey],
      loadingMore: social.threadLoadingMore[threadKey], hasMore: social.threadHasMore[threadKey],
      nextCursor: social.threadNextCursor[threadKey], error: social.threadError[threadKey],
      count: social.threadCounts[threadKey],
    } : undefined,
    senders: [...new Set([...messages, ...replies].map(message => message.senderPtid))]
      .map(actorId => social.getIMSenderProfile(kind, conversationId, actorId)),
    reactions: Object.fromEntries([...messages, ...replies].map(message =>
      [message.id, social.reactions[message.id]])),
    pins: Object.fromEntries([...messages, ...replies].map(message =>
      [message.id, social.pinnedMessages[message.id]])),
  });
  if (new TextEncoder().encode(signature(snapshot)).byteLength > MAX_OBSERVATION_BYTES) {
    return refused('observation-budget-exceeded');
  }
  return { accepted: true as const, snapshot, open };
}

async function textDigest(text: string) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return { sha256: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join(''),
    byteLength: bytes.byteLength };
}

export async function observeSearchMessagingTarget({ originalRequestId }: { originalRequestId: string }) {
  if (!originalRequestId?.trim()) return refused('missing-open-id');
  const captured = captureLoadedTarget(originalRequestId);
  if (!captured.accepted) return captured;
  const value = captured.snapshot;
  const observeMessage = async (message: DesktopIMMessageProjection) => {
    const { content, ...metadata } = message;
    return { ...metadata, authorId: message.senderPtid, from: message.senderPtid === value.actorId ? 'me' : 'peer',
      body: await textDigest(content) };
  };
  const messages = await Promise.all(value.messages.map(observeMessage));
  const replies = await Promise.all(value.replies.map(observeMessage));
  const { preview, ...conversationDisplay } = value.projection;
  const previewObservation = preview ? {
    id: value.previewId, type: preview.type, senderPtid: preview.senderPtid,
    body: await textDigest(preview.content),
  } : undefined;
  // Local account IDs embed the login method (for example "password:...").
  // Export a one-way identity witness; retain the exact raw scope inside
  // the original before/after fence without changing credential redaction.
  const { profileId, ...messagingScope } = value.scope;
  const profileIdSha256 = (await textDigest(profileId)).sha256;
  const current = captureLoadedTarget(originalRequestId);
  if (!current.accepted || current.open !== captured.open
    || signature(current.snapshot) !== signature(value)) return refused('scope-or-content-changed');
  return {
    accepted: true as const, identity: value.identity, originalRequestId,
    generation: value.originalOpen.generation, actorId: value.actorId, sessionEpoch: value.sessionEpoch,
    messagingScope: { ...messagingScope, profileIdSha256 }, destination: value.destination,
    sourceId: value.originalOpen.sourceId, readRequestId: value.originalOpen.read!.requestId,
    rowKey: value.originalOpen.rowRead!.rowKey,
    read: { ...value.originalOpen.read!,
      sources: value.originalOpen.read!.sources.map(source => toJson(SourceReadStateSchema, source)) },
    requested: toJson(ResourceRefSchema, value.originalOpen.resource),
    resolved: toJson(ResourceRefSchema, value.originalOpen.resolved!.resource!),
    resolverBinding: value.originalOpen.resolved!.resolverBinding,
    retention: 'fixture-presentation-only' as const,
    noStore: value.originalOpen.read!.sources.some(source => source.sourceId === value.originalOpen.sourceId && source.noStore),
    conversation: value.conversation, conversationDisplay, preview: previewObservation,
    presentation: value.presentation,
    messages, ...(value.rootId ? { thread: { rootId: value.rootId, replies, window: value.threadWindow,
      loadedMessageIds: value.loadedThreadMessages.map(message => message.id),
      replySource: value.loadedThreadMessages.some(message => message.id !== value.rootId)
        ? 'loaded-thread' as const : 'current-messages' as const } } : {}),
    window: value.window, senders: value.senders, reactions: value.reactions, pins: value.pins,
  };
}
