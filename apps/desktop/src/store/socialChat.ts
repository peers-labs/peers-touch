import { createDesktopStore } from './createDesktopStore';
import {
  type Timestamp,
  timestampDate,
  timestampFromDate,
} from '@bufbuild/protobuf/wkt';
import {
  chatUnreadForParticipant,
} from '@peers-touch/client-chat-core';

import {
  api,
  isUnauthorizedError,
  type AccountProfile,
  type ChatThreadCount,
} from '../services/desktop_api';
import { avatarAssets } from '../services/avatarAssets';
import { cachePeerProfileLastGood, readCachedPeerProfiles } from '../services/peerProfileCache';
import { MessageStatus } from '../gen/proto/domain/chat/chat_pb';
import type {
  Conversation,
  ConversationMember,
} from '../gen/proto/domain/chat/conversation_pb';
import {
  ConversationStatus,
  MemberStatus,
} from '../gen/proto/domain/chat/conversation_pb';
import { ActorKind } from '../gen/proto/domain/actor/actor_pb';
import { imServiceV1 } from '../services/im-service';
import { messagingDomainRuntime } from '../messaging/runtime';
import { shouldApplyPresenceRevision } from '../services/chatPresence';
import type {
  MessageMentionSet,
  MessagingLocalAttachmentIntent,
  MessagingProjection,
  MessagingSendOutcome,
  MessagingSendOutcomeRecord,
  MemberSettingsResult,
} from '../services/im-service-contract';
import { useCryptoStore } from './cryptoStore';
import { log } from '../utils/logger';
import { newSendIntentId } from '../utils/messagingSendIntent';
import {
  collectPreviewUrls,
  optimisticConversationKey,
  reconcileOptimisticMessages,
  retryOptimisticMessage,
  type OptimisticMessagePatch,
  type OptimisticOutboundMessage,
} from '../messaging/optimisticOutbound';
import {
  readDesktopDomainValueSync,
  writeDesktopDomainValueSync,
} from '../storage/desktopClientStorage';
import {
  applyMessageMutationToList,
  applyMessageReceiptToList,
  applyPresenceToMap,
  applyTypingStateToMap,
  conversationKey,
  mergeConversationMessages,
  messageGroupSeq,
  messageSentMs,
  normalizeChatBackgroundId,
  previewFromMessage,
  pruneTypingPeers,
  projectDesktopIMConversation,
  projectDesktopIMMessages,
  projectGroupSecurityState,
  visibleConversationUnread,
  type ConversationLocalState,
  type DesktopIMConversationProjection,
  type DesktopServiceMessage,
  type DesktopIMMessageProjection,
  type DesktopIMSenderProfileProjection,
  type FriendChatSession,
  type Group,
  type GroupMember,
  type GroupSecurityState,
  type MessagePreview,
  type SocialMessage,
} from './socialProjection';
import {
  friendRequestProfileDids,
  normalizeFriendRequestData,
  normalizeFriendRequests,
  normalizeConversations,
  type FriendRequestData,
} from './socialNormalizers';
import { currentAuthenticatedActorPtid, useSessionStore } from './session';
import {
  accountProfileFromFederationResolve,
  actorDisplayName,
  canonicalProfileAvatar,
  remoteProfileHandle,
  resolveActorIdentity,
} from './socialProfileProjection';

function hasAuthenticatedActor(): boolean {
  return Boolean(currentAuthenticatedActorPtid());
}

function projectConversationMemberSettings(
  settings: MemberSettingsResult,
): Pick<
  ConversationLocalState,
  'muted' | 'sticky' | 'alertEnabled' | 'background' | 'backgroundImage'
> {
  return {
    muted: settings.muted,
    sticky: settings.pinned,
    alertEnabled: settings.alertEnabled,
    background: normalizeChatBackgroundId(settings.background),
    backgroundImage: settings.backgroundImage,
  };
}

export function conversationLocalStateForProfile(
  currentUserPtid: string | null,
  profilePtid: string | null,
  currentState: Record<string, ConversationLocalState>,
  persistedState: Record<string, ConversationLocalState>,
): Record<string, ConversationLocalState> {
  return profilePtid && currentUserPtid === profilePtid
    ? currentState
    : persistedState;
}

export type MessagingSendOutcomeErrorCode =
  | 'missing_command_id'
  | 'attachment_count_mismatch';

export class MessagingSendOutcomeError extends Error {
  readonly code: MessagingSendOutcomeErrorCode;
  readonly outcome: MessagingSendOutcome;

  constructor(code: MessagingSendOutcomeErrorCode, outcome: MessagingSendOutcome) {
    super(`messaging_send_outcome:${code}:${outcome.state}`);
    this.name = 'MessagingSendOutcomeError';
    this.code = code;
    this.outcome = outcome;
  }
}

/**
 * MP-D33 admission boundary. Every BFF response is already an *admitted*
 * durable message — a deferred `draft` (Station plan/crypto prep still
 * pending) is success, not failure, and the lifecycle worker keeps exact
 * retry alive. The only local inconsistencies worth rejecting are a
 * `pending` state without a command identity, or attachment count drift.
 */
export function admitMessagingSendOutcome(
  outcome: MessagingSendOutcome,
  expectedAttachmentCount: number,
): MessagingSendOutcome {
  if (
    outcome.attachmentCount !== outcome.attachmentIds.length
    || outcome.attachmentCount !== expectedAttachmentCount
  ) {
    throw new MessagingSendOutcomeError('attachment_count_mismatch', outcome);
  }
  if (outcome.state === 'pending' && !outcome.commandId) {
    throw new MessagingSendOutcomeError('missing_command_id', outcome);
  }
  return outcome;
}

/**
 * Resolve an ambiguous send IPC failure without resending (MP-D33). If the
 * BFF worker/transport answer was lost after durable admission, the intent
 * status query proves the message already exists; its result is converted
 * into a normal admitted outcome. Only when no durable row exists does the
 * caller treat the action as rejected and may keep composer content.
 */
async function sendMessageWithAdmissionReconciliation(
  sendIntentId: string,
  send: () => Promise<MessagingSendOutcome>,
  onRejected: (error: unknown) => void,
): Promise<MessagingSendOutcome> {
  try {
    return await send();
  } catch (error) {
    let status;
    try {
      status = await imServiceV1.messaging.sendIntentStatus(sendIntentId);
    } catch {
      onRejected(error);
      throw error;
    }
    if (!status.admitted || !status.messageId) {
      onRejected(error);
      throw error;
    }
    log.warn(
      'socialChat',
      'send IPC failed but the message was already admitted; reconciling without resend',
      { sendIntentId, messageId: status.messageId, state: status.state },
    );
    return {
      admission: 'admitted',
      commandId: status.commandId,
      messageId: status.messageId,
      attachmentIds: status.attachmentIds,
      attachmentCount: status.attachmentIds.length,
      state: status.state === 'none' ? 'draft' : status.state,
    };
  }
}

// Loads common service content for a conversation, keyed by message_id.
// Best-effort: typed content enriches the ordinary fallback projection, so a read
// failure must never block the message timeline.
async function fetchServiceMessageMap(
  conversationId: string,
): Promise<Map<string, DesktopServiceMessage>> {
  try {
    const events = await imServiceV1.messaging.listServiceMessages(conversationId)
    return new Map(events.map(event => [event.messageId, event]))
  } catch (error) {
    log.warn('socialChat', 'load service messages failed', error)
    return new Map()
  }
}

function projectMessagingProjection(
  kind: 'friend' | 'group',
  conversationId: string,
  projection: MessagingProjection,
): SocialMessage {
  const timestamp = timestampFromDate(new Date(projection.timestampUnixMs));
  const common = {
    ulid: projection.messageId,
    senderPtid: projection.senderPtid,
    senderDeviceId: projection.senderDeviceId,
    type: 1,
    content: projection.editedText ?? projection.plaintext,
    attachments: projection.attachments.map(attachment => ({
      cid: `messaging:${attachment.attachmentId}`,
      attachmentId: attachment.attachmentId,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      mime_type: attachment.mimeType,
      contentKind: attachment.contentKind,
      content_kind: attachment.contentKind,
      durationMs: attachment.durationMs,
      duration_ms: attachment.durationMs,
      size: attachment.plaintextSize,
      plaintextSize: attachment.plaintextSize,
      ciphertextSize: attachment.ciphertextSize,
      availabilityState: attachment.availabilityState,
    })),
    replyToUlid: projection.replyToMessageId ?? '',
    threadRootUlid: projection.threadRootMessageId ?? '',
    sentAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
    encryptedPayload: new Uint8Array(),
    recalled: projection.retracted,
    editedAt: projection.editedAtUnixMs
      ? timestampFromDate(new Date(projection.editedAtUnixMs))
      : undefined,
    groupSeq: BigInt(projection.eventSequence ?? 0),
    readByPtids: projection.readByPtids,
    deliveryState: projection.state,
    attemptCount: projection.attemptCount,
    nextAttemptAtUnixMs: projection.nextAttemptAtUnixMs,
    lastErrorCode: projection.lastErrorCode,
    requiredDeviceCount: projection.requiredDeviceCount,
    deliveredDeviceCount: projection.deliveredDeviceCount,
    mentions: projection.mentions,
    mentionAll: projection.mentionAll,
  };
  if (kind === 'friend') {
    const status = projection.state === 'failed'
      ? MessageStatus.FAILED
      : projection.state === 'read'
        ? MessageStatus.READ
        : projection.state === 'delivered'
          ? MessageStatus.DELIVERED
          : projection.eventId
            ? MessageStatus.SENT
            : MessageStatus.SENDING;
    return {
      ...common,
      $typeName: 'peers_touch.model.chat.v1.ChatMessage',
      sessionUlid: conversationId,
      receiverPtid: '',
      status,
      deliveredAt: undefined,
      readAt: undefined,
    };
  }
  return {
    ...common,
    $typeName: 'peers_touch.model.chat.v1.ChatMessage',
    groupUlid: conversationId,
    mentionedPtids: projection.mentions.map(mention => mention.actorPtid),
    mentionAll: projection.mentionAll,
  };
}

export interface UnifiedConversation {
  type: 'friend' | 'group';
  ulid: string;
  name: string;
  avatar: string;
  lastActivity: Date;
  unread: number;
  preview?: MessagePreview;
  friendSession?: FriendChatSession;
  group?: Group;
}

export interface CurrentUserProfile {
  actorPtid: string;
  username: string;
  displayName: string;
  avatar?: string;
}

export interface ActorAvatarProfile {
  did: string;
  name: string;
  avatar: string;
}

export interface SearchResult {
  messageId: string;
  conversationId: string;
  scope: 'friend' | 'group';
  senderPtid: string;
  content: string;
  sentAt: number;
  conversationName: string;
  messageType?: number;
  replyToUlid?: string;
  threadRootUlid?: string;
  attachments: SearchResultAttachment[];
  threadReplyCount?: number;
  hasLoadedThreadReplies: boolean;
}

export interface SearchResultAttachment {
  filename: string;
  mimeType: string;
}

export interface MessageSearchTarget {
  conversationId: string;
  scope: 'friend' | 'group';
}

export function resolveMessageSearchTargets(
  conversations: readonly Conversation[],
  scope?: string,
  conversationId?: string,
): MessageSearchTarget[] {
  return conversations
    .filter((conversation) => conversation.status === ConversationStatus.ACTIVE)
    .map((conversation) => ({
      conversationId: conversation.conversationId,
      scope: conversation.kind === 1 ? 'friend' as const : 'group' as const,
    }))
    .filter((target) => (
      (!conversationId || target.conversationId === conversationId)
      && (!scope || scope === target.scope)
    ));
}

interface ThreadLoadOptions {
  append?: boolean;
  afterUlid?: string;
  limit?: number;
}

interface SocialChatState {
  conversations: Conversation[];
  conversationMembers: Record<string, ConversationMember[]>;
  sessions: FriendChatSession[];
  groups: Group[];
  activeTab: 'friend' | 'group';
  activeSessionUlid: string | null;
  activeGroupUlid: string | null;
  messages: Record<string, SocialMessage[]>;
  threadMessages: Record<string, SocialMessage[]>;
  threadCounts: Record<string, ChatThreadCount>;
  threadLoading: Record<string, boolean>;
  threadLoadingMore: Record<string, boolean>;
  threadError: Record<string, string | null>;
  threadHasMore: Record<string, boolean>;
  threadNextCursor: Record<string, string | null>;
  messageHasMore: Record<string, boolean>;
  messageNextBeforeSequence: Record<string, number | null>;
  messageLoadingMore: Record<string, boolean>;
  groupMembers: Record<string, GroupMember[]>;
  loading: boolean;
  loadError: string | null;
  showDetail: boolean;
  currentUserProfile: CurrentUserProfile | null;
  /** Own DID for message ownership; prefer profile.id, may align with participant DIDs in sessions */
  currentUserPtid: string | null;
  friendRequests: FriendRequestData[];
  friendRequestsLoading: boolean;
  friendRequestsLoadedAt?: number;
  friendRequestsError: string | null;
  groupUnreadCounts: Record<string, number>;
  lastPreviews: Record<string, MessagePreview>;
  conversationLocalState: Record<string, ConversationLocalState>;
  conversationBackgroundPreviews: Record<string, string>;
  /**
   * Ephemeral optimistic group display overrides keyed by conversationKey.
   * `name` shows instantly after a rename until the server projection
   * confirms; `avatarPreview` is a local asset URL shown while a picked
   * group avatar uploads. Neither is persisted; failure clears them.
   */
  conversationDisplayOverrides: Record<string, { name?: string; avatarPreview?: string }>;
  sendOutcomes: Record<string, MessagingSendOutcomeRecord>;
  /**
   * Ephemeral, sender-only messages rendered instantly from local assets while
   * staging/send run in the background. Never persisted: entries hold blob:
   * URLs and are reconciled (removed) once the durable message projects back.
   */
  optimisticOutbound: OptimisticOutboundMessage[];

  /**
   * In-memory peer public profile cache keyed by peer DID (numeric actor
   * id). Populated lazily by `loadPeerProfile` whenever a UI surface
   * (Contacts detail, Chat detail) needs the rich public profile of a
   * non-self actor. Entries are full ActorProfile projections from
   * Station; `null` means "fetch attempted but failed/not available" so
   * callers can fall back to in-session display name + avatar without
   * re-issuing the request.
   *
   * This is the shared Desktop actor-profile cache used by Chat, Moments,
   * and other identity-bearing surfaces. Domain runtimes hydrate visible
   * actors; `actor.profile.updated` invalidates the same canonical entry.
   */
  peerProfiles: Record<string, AccountProfile | null>;
  /** Per-peer in-flight loader flag; prevents redundant concurrent fetches. */
  peerProfileLoading: Record<string, boolean>;

  searchQuery: string;
  searchResults: SearchResult[];
  searchLoading: boolean;
  /** After navigation from search, scroll this message into view once messages are loaded. */
  scrollToMessageUlid: string | null;
  /** Root message ULID for the currently-open social chat thread panel. */
  openThreadRootUlid: string | null;

  /** Per-message reactions: messageId → list of {actorPtid, emoji}. */
  reactions: Record<string, { actorPtid: string; emoji: string }[]>;
  pinnedMessages: Record<string, { actorPtid: string; pinnedAt: number }>;

  encryptionEnabled: boolean;
  ownFingerprint: string | null;
  /** sessionUlid → whether E2E is active for that conversation. */
  sessionEncrypted: Record<string, boolean>;
  sessionSecurityState: Record<string, 'idle' | 'establishing' | 'ready' | 'error'>;
  sessionCryptoVersion: Record<string, number>;
  groupSecurityState: Record<string, GroupSecurityState>;
  pendingGroupCreations: Record<string, {
    commandId: string;
    requestedAtUnixMs: number;
  }>;
  setSessionSecurityState: (
    sessionUlid: string,
    state: 'idle' | 'establishing' | 'ready' | 'error',
    version?: number,
  ) => void;
  setGroupSecurityState: (
    groupUlid: string,
    state: GroupSecurityState,
  ) => void;
  trackPendingGroupCreation: (groupUlid: string, commandId: string) => void;
  /**
   * Per-session WebRTC status. `transport` is the in-use ICE candidate type:
   *   - `'direct'` = host/srflx/prflx (P2P)
   *   - `'relay'`  = TURN relay (still real-time, just routed via station's TURN)
   *   - `null`     = connection not established yet, or in-progress
   *
   * The UI uses `state` + `transport` to render Direct / Relay / Offline.
   */
  friendP2pStatus: Record<string, { state: string; detail?: string; transport?: 'direct' | 'relay' | null }>;
  setFriendP2pStatus: (
    sessionUlid: string,
    state: string,
    detail?: string,
    transport?: 'direct' | 'relay' | null,
  ) => void;

  /**
   * Server-confirmed presence per peer DID. Distinct from
   * `friendP2pStatus` which reflects the *transport* (WebRTC P2P /
   * TURN-relay / down) — a peer can be online yet have no P2P channel
   * up (e.g. bootstrapping ICE), so the two concepts must not be
   * conflated in the UI.
   *
   * Source of truth: Station `/presence/query` snapshots reconciled by the
   * social runtime plus immediate `StreamEvent.PresenceFlip` updates carried
   * by the unified `/events/stream`.
   */
  peerOnline: Record<string, boolean>;
  peerPresenceRevision: Record<string, number>;
  setPeerOnline: (did: string, online: boolean, revision: number) => void;
  clearPeerPresence: (actorPtids: readonly string[], revision: number) => void;

  /**
   * Per-session typing-state map.
   *
   *   typingPeers[sessionUlid][peerActorPtid] = { typing, lastUpdate }
   *
   * `typing` mirrors the wire bit (true = peer is composing). The
   * UI bubble must NOT trust `typing=true` indefinitely though —
   * the sender's debouncer can die mid-pulse (network blip, app
   * background, crash) and leave a phantom "is typing…" hanging on
   * forever. We therefore stamp `lastUpdate` (ms epoch) each time we
   * apply a frame and rely on a periodic GC sweep
   * (`sweepTypingPeers`) that downgrades any `typing=true` whose
   * `lastUpdate` is older than `TYPING_TTL_MS` (~6s — slightly
   * longer than the sender's 3-4s debounce window so a brief packet
   * loss doesn't blip the bubble away).
   */
  typingPeers: Record<string, Record<string, { typing: boolean; lastUpdate: number }>>;
  /**
   * Apply an inbound TypingState frame (from the realtime SSE
   * stream). Idempotent — repeated `typing=true` pulses just bump
   * `lastUpdate`, which is what the GC sweep needs to keep the
   * bubble alive across the full keystroke burst.
   */
  applyTypingState: (sessionUlid: string, fromActorPtid: string, typing: boolean) => void;
  /**
   * Drop any `typing=true` entries whose last update is older than
   * `staleBefore` ms. Called from the social runtime sweep interval
   * so phantom "is typing…" bubbles auto-clear when the
   * sender goes silent without explicitly emitting `typing=false`.
   */
  sweepTypingPeers: (staleBefore: number) => void;
  /**
   * Runtime-owned realtime projection entry. The event stream inserts
   * the new fact immediately; API sync/load paths are reconcile passes,
   * not the first visible source of the message.
   */
  ingestRealtimeMessage: (kind: 'friend' | 'group', conversationUlid: string, message: SocialMessage) => Promise<void>;

  loadSessions: () => Promise<void>;
  loadGroups: () => Promise<void>;
  setActiveTab: (tab: 'friend' | 'group') => void;
  selectSession: (ulid: string) => void;
  selectGroup: (ulid: string) => void;
  loadMessages: (ulid: string, kind?: 'friend' | 'group', anchorMessageId?: string) => Promise<void>;
  clearConversationProjection: (ulid: string) => void;
  loadOlderMessages: (ulid: string, kind?: 'friend' | 'group') => Promise<void>;
  retryMessage: (
    ulid: string,
    messageUlid: string,
    kind?: 'friend' | 'group',
  ) => Promise<{ commandId?: string; messageId: string; state: string } | undefined>;
  loadThreadMessages: (
    ulid: string,
    rootUlid: string,
    kind?: 'friend' | 'group',
    options?: ThreadLoadOptions,
  ) => Promise<void>;
  refreshThreadCounts: (ulid: string, rootUlids: string[], kind?: 'friend' | 'group') => Promise<void>;
  /**
   * Silently hydrates the inline thread preview slices (up to the collector's
   * 10-reply tail) for roots that already have replies. It never sets
   * openThreadRootUlid, so the standalone Thread panel stays closed until the
   * user explicitly opens a preview. Roots whose slice is already loaded are
   * skipped; failures are non-blocking and per-root.
   */
  prefetchThreadPreviews: (ulid: string, rootUlids: string[], kind?: 'friend' | 'group') => Promise<void>;
  markThreadRead: (ulid: string, rootUlid: string, lastReadUlid?: string, kind?: 'friend' | 'group') => Promise<void>;
  sendFriendMessage: (
    sessionUlid: string,
    receiverPtid: string,
    content: string,
    type?: number,
    replyToUlid?: string,
    attachments?: MessagingLocalAttachmentIntent[],
    threadRootUlid?: string,
    sendIntentId?: string,
  ) => Promise<MessagingSendOutcome>;
  sendGroupMessage: (
    groupUlid: string,
    content: string,
    type?: number,
    replyToUlid?: string,
    attachments?: MessagingLocalAttachmentIntent[],
    threadRootUlid?: string,
    sendIntentId?: string,
    mentionSet?: MessageMentionSet,
  ) => Promise<MessagingSendOutcome>;
  /** Append one admission outcome to the per-conversation revision record. */
  recordSendOutcome: (conversationUlid: string, outcome: MessagingSendOutcome) => void;
  loadGroupMembers: (groupUlid: string) => Promise<void>;
  toggleDetail: () => void;
  setShowDetail: (show: boolean) => void;
  deleteMessage: (ulid: string, messageUlid: string, kind?: 'friend' | 'group') => Promise<void>;
  /**
   * Recall a previously-sent friend chat message. Hits the
   * canonical Conversation retract command; on success the authority
   * fans out a `MessageMutation` event over SSE which this store's
   * `applyMessageMutation` handler folds into the local cache —
   * we deliberately do NOT mutate optimistically so all clients
   * (including the sender's other devices) converge through the
   * same realtime pipeline.
   *
   * For group chat use `recallGroupMessage` — same realtime
   * convergence semantics, different RPC + container key.
   */
  recallFriendMessage: (sessionUlid: string, messageUlid: string) => Promise<void>;
  /**
   * Recall a previously-sent group message. Sender + recall-window
   * gates are enforced at the Station; on success the server fans
   * out a `MessageMutation { kind=RECALL }` over SSE which this
   * store's `applyMessageMutation` folds in.
   */
  recallGroupMessage: (groupUlid: string, messageUlid: string) => Promise<void>;
  /** Encrypt and submit a device-targeted edit for a direct message. */
  editFriendMessage: (
    sessionUlid: string,
    messageUlid: string,
    newContent: string,
  ) => Promise<void>;
  /** Group-chat counterpart to `editFriendMessage`. */
  editGroupMessage: (
    groupUlid: string,
    messageUlid: string,
    newContent?: string,
    newCiphertext?: Uint8Array,
  ) => Promise<void>;
  /** React to a message with an emoji. Works for both DM and group conversations. */
  reactToMessage: (conversationId: string, messageId: string, emoji: string, remove?: boolean) => Promise<void>;
  pinMessage: (conversationId: string, messageId: string, remove?: boolean) => Promise<void>;
  /**
   * Apply an inbound `MessageMutation` from the realtime stream.
   * Idempotent: re-applying the same RECALL/EDIT/DELETE on a row
   * already in that state is a no-op so multi-device sender echo
   * does not flicker.
   */
  applyMessageMutation: (
    sessionUlid: string,
    messageUlid: string,
    kind: 'RECALL' | 'EDIT' | 'DELETE',
    payload: { newContent: string; newCiphertext: Uint8Array; mutatedTsUnixMs: number },
  ) => void;
  loadCurrentUserProfile: () => Promise<void>;
  /**
   * Lazily load (or refresh) the public profile of `peerPtid` into
   * `peerProfiles`. Idempotent: repeated calls while a fetch is in
   * flight no-op; subsequent calls after success refresh the cache so
   * peers seeing a profile edit converge on the new data when they
   * re-open the detail panel. Pass `force=true` to bypass the
   * already-cached short-circuit (used when a profile update event is
   * known to have invalidated the cached row).
   */
  loadPeerProfile: (peerPtid: string, force?: boolean) => Promise<void>;
  /**
   * Handle an `actor_profile_changed` realtime wake: refetch the authoritative
   * profile for the changed actor. Routes the authenticated self actor to the
   * current-user loader and every other actor (including owned bots) to the
   * peer loader with cache bypass.
   */
  refreshChangedActorProfile: (actorPtid: string) => Promise<void>;

  loadFriendRequests: (status?: number, limit?: number, offset?: number) => Promise<void>;
  sendFriendRequest: (
    receiverPtid: string,
    receiverHomeStationPeerId: string,
    federationId: string,
    message?: string,
  ) => Promise<void>;
  acceptFriendRequest: (request: FriendRequestData) => Promise<void>;
  rejectFriendRequest: (request: FriendRequestData) => Promise<void>;

  loadGroupUnreadCounts: () => Promise<void>;
  loadConversationPreviews: () => Promise<void>;
  /**
   * Apply a realtime MessageReceipt to the local message store.
   *
   * Idempotent: status flips are forward-only (SENT < DELIVERED < READ
   * in MessageStatus enum) so a stale DELIVERED receipt arriving
   * after a READ will not downgrade the UI tick. Called from the
   * SocialChatPage SSE subscription, which already filters out
   * self-emitted receipts (multi-device READ echoes are *kept* — the
   * store action is the right place to perform the no-op clamp).
   */
  applyMessageReceipt: (
    sessionUlid: string,
    messageUlid: string,
    kind: 'DELIVERED' | 'READ',
  ) => void;
  markFriendRead: (sessionUlid: string) => Promise<void>;
  markGroupRead: (groupUlid: string) => Promise<void>;
  updateConversationLocalState: (
    kind: 'friend' | 'group',
    ulid: string,
    patch: Partial<ConversationLocalState>,
  ) => Promise<void>;
  setConversationBackgroundPreview: (
    kind: 'friend' | 'group',
    ulid: string,
    previewUrl: string | null,
  ) => void;
  /**
   * Apply a pending local group name immediately, persist through the
   * messaging command in the background, and reconcile with the server
   * projection. Rolls back on failure.
   */
  renameGroupConversation: (ulid: string, name: string) => Promise<void>;
  /**
   * Show a locally-picked group avatar immediately while its upload and
   * server commit run in the background; null clears the optimistic image.
   */
  setConversationAvatarPreview: (
    kind: 'friend' | 'group',
    ulid: string,
    previewUrl: string | null,
  ) => void;
  hideConversation: (kind: 'friend' | 'group', ulid: string) => Promise<void>;
  restoreConversation: (kind: 'friend' | 'group', ulid: string) => void;
  deleteGroupContact: (groupUlid: string) => Promise<void>;

  /** Show a sender message immediately from local assets. */
  addOptimisticOutbound: (message: OptimisticOutboundMessage) => void;
  /** Update one optimistic row's transfer status / reconciliation id. */
  patchOptimisticOutbound: (localId: string, patch: OptimisticMessagePatch) => void;
  /** Re-queue a failed optimistic row in place, keeping its stable local id. */
  retryOptimisticOutbound: (localId: string, freshSendIntentId: string) => void;
  /** Remove a single optimistic row, revoking its owned blob URLs. */
  removeOptimisticOutbound: (localId: string) => void;
  /** Drop rows whose admitted messageId now appears in the projected list. */
  reconcileOptimisticOutbound: (visibleMessageIds: ReadonlySet<string>) => void;
  /** Read the sender-only rows for one conversation, oldest first. */
  getOptimisticOutbound: (
    kind: 'friend' | 'group',
    conversationUlid: string,
  ) => OptimisticOutboundMessage[];

  getUnifiedConversations: () => UnifiedConversation[];
  getIMConversations: () => DesktopIMConversationProjection[];
  getIMMessages: (kind: 'friend' | 'group', conversationUlid: string) => DesktopIMMessageProjection[];
  isAutomatedConversation: (conversationUlid: string) => boolean;
  getIMThreadMessages: (kind: 'friend' | 'group', conversationUlid: string, rootUlid: string) => DesktopIMMessageProjection[];
  getIMSenderProfile: (
    kind: 'friend' | 'group',
    conversationUlid: string,
    senderPtid: string,
  ) => DesktopIMSenderProfileProjection;

  searchMessages: (query: string, scope?: string, conversationId?: string) => Promise<void>;
  clearSearch: () => void;
  setScrollToMessageUlid: (ulid: string | null) => void;
  openThread: (rootUlid: string) => void;
  closeThread: () => void;

  initEncryption: () => Promise<void>;
  /** Clear actor-scoped in-memory data (used by the identity pipeline). */
  reset: () => void;
  /** Clear only the Messaging-owned projection before a scope handoff. */
  resetMessagingProjection: () => void;
  /**
   * Synchronously seed peer identities (display name + avatar identity) from
   * the actor-scoped persistent last-good so the first authenticated frame
   * paints conversation rows without a profile round-trip. The first member
   * sweep reconciles every seeded entry over the network.
   */
  seedPresentationLastGood: (actorPtid: string) => void;
  hydrate: (actorPtid: string) => Promise<void>;
}

function activityFromSession(s: FriendChatSession): Date {
  const ts = s.lastMessageAt ?? s.updatedAt ?? s.createdAt;
  return ts ? timestampDate(ts as Timestamp) : new Date(0);
}

function activityFromGroup(g: Group): Date {
  const ts = g.updatedAt ?? g.createdAt;
  return ts ? timestampDate(ts as Timestamp) : new Date(0);
}

function friendUnreadForViewer(s: FriendChatSession, viewerDid: string | null): number {
  return chatUnreadForParticipant(s, viewerDid);
}

/**
 * Resolve the *other* participant of a friend session relative to the
 * current viewer. Centralised here so callers (session list, contacts
 * panel, contacts page, group-create modal, ...) all agree on:
 *   - which side is "the friend" when the viewer is participant A
 *     vs. when the viewer is participant B,
 *   - the display-name fallback chain without exposing PTID as presentation,
 *   - the avatar URL fallback chain (proto avatar -> empty string,
 *     which UserSquareAvatar then resolves through its own
 *     local-then-remote-then-fallback rules).
 *
 * `viewerDid == null` means "unknown viewer" — we then guess the B
 * side, but every caller that has the user's own DID should pass it.
 */
export function peerOfSession(
  s: FriendChatSession,
  viewerDid: string | null,
): { did: string; name: string; avatar: string } {
  if (viewerDid) {
    if (s.participantAPtid === viewerDid) {
      return {
        did: s.participantBPtid || '',
        name: actorDisplayName(s.participantBDisplayName),
        avatar: s.participantBAvatar || '',
      };
    }
    if (s.participantBPtid === viewerDid) {
      return {
        did: s.participantAPtid || '',
        name: actorDisplayName(s.participantADisplayName),
        avatar: s.participantAAvatar || '',
      };
    }
    return { did: '', name: '', avatar: '' };
  }
  return {
    did: s.participantBPtid || s.participantAPtid || '',
    name: actorDisplayName(s.participantBDisplayName)
      || actorDisplayName(s.participantADisplayName),
    avatar: s.participantBAvatar || s.participantAAvatar || '',
  };
}

function peerDisplayName(s: FriendChatSession, viewerDid: string | null): string {
  return peerOfSession(s, viewerDid).name;
}

export function actorProfileFromSessions(
  sessions: FriendChatSession[],
  viewerDid: string | null,
  ptid: string,
  currentUserProfile?: CurrentUserProfile | null,
): ActorAvatarProfile {
  const profile = resolveActorIdentity({
    ptid,
    currentUserPtid: viewerDid,
    currentUserProfile: currentUserProfile ?? null,
    peerProfiles: {},
    sessions,
  });
  return {
    did: profile.ptid,
    name: profile.displayName,
    avatar: profile.avatarUrl,
  };
}

export function groupAvatarRemoteUrl(group?: Pick<Group, 'avatarCid'> | null): string {
  const raw = group?.avatarCid?.trim() ?? '';
  if (!raw) return '';
  if (raw.startsWith('/') || raw.startsWith('http://') || raw.startsWith('https://')) {
    return raw;
  }
  if (raw.startsWith('oss://')) {
    try {
      const inner = new URL(raw.slice(6));
      const key = inner.pathname.slice(1);
      return `${inner.origin}/sub-oss/file?key=${encodeURIComponent(key)}`;
    } catch {
      return '';
    }
  }
  return '';
}

function projectConversationGroupMember(member: ConversationMember): GroupMember {
  return {
    groupUlid: member.conversationId,
    ptid: member.ptid,
    role: member.role,
    nickname: member.nickname,
    muted: member.muted,
    mutedUntil: member.mutedUntil,
    joinedAt: member.joinedAt,
    invitedBy: member.invitedByPtid,
    actorHomeStationPeerId: member.actorHomeStationPeerId,
    actorHomeStationDomain: member.actorHomeStationDomain,
  };
}

function activeConversationMembers(
  members: readonly ConversationMember[],
): ConversationMember[] {
  return members.filter(
    (member) => member.memberStatus === MemberStatus.ACTIVE,
  );
}

function socialMessageExplicitThreadRootUlid(msg: SocialMessage): string {
  return (msg as SocialMessage & { threadRootUlid?: string }).threadRootUlid || '';
}

export function socialThreadKey(kind: 'friend' | 'group', ulid: string, rootUlid: string): string {
  return `${kind}:${ulid}:${rootUlid}`;
}

function omitConversationThreadEntries<T>(
  entries: Record<string, T>,
  conversationUlid: string,
): Record<string, T> {
  const prefixes = [
    `friend:${conversationUlid}:`,
    `group:${conversationUlid}:`,
  ];
  return Object.fromEntries(
    Object.entries(entries).filter(([key]) => (
      !prefixes.some((prefix) => key.startsWith(prefix))
    )),
  );
}

export function resolveReplyThreadRootUlid(
  messages: ReadonlyArray<{ ulid: string; threadRootUlid?: string }>,
  replyToUlid?: string,
  explicitThreadRootUlid?: string,
): string | undefined {
  if (explicitThreadRootUlid) return explicitThreadRootUlid;
  if (!replyToUlid) return undefined;
  const replyTarget = messages.find(message => message.ulid === replyToUlid);
  return replyTarget?.threadRootUlid || replyToUlid;
}

function conversationStateStorageKey(ptid: string | null): string {
  return `socialChat:conversationLocalState:${ptid || 'anonymous'}`;
}

function loadConversationLocalState(ptid: string | null): Record<string, ConversationLocalState> {
  try {
    const parsed = readDesktopDomainValueSync<Record<string, ConversationLocalState>>(
      'chat.conversation-settings',
      conversationStateStorageKey(ptid),
    );
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed;
  } catch {
    return {};
  }
}

function saveConversationLocalState(ptid: string | null, state: Record<string, ConversationLocalState>): void {
  try {
    writeDesktopDomainValueSync('chat.conversation-settings', conversationStateStorageKey(ptid), state);
  } catch (error) {
    log.warn('socialChat', 'save conversation local state failed', error);
  }
}

const initialSocialState: Pick<
  SocialChatState,
  | 'sessions'
  | 'groups'
  | 'activeTab'
  | 'activeSessionUlid'
  | 'activeGroupUlid'
  | 'messages'
  | 'threadMessages'
  | 'threadCounts'
  | 'threadLoading'
  | 'threadLoadingMore'
  | 'threadError'
  | 'threadHasMore'
  | 'threadNextCursor'
  | 'messageHasMore'
  | 'messageNextBeforeSequence'
  | 'messageLoadingMore'
  | 'groupMembers'
  | 'loading'
  | 'loadError'
  | 'showDetail'
  | 'currentUserProfile'
  | 'currentUserPtid'
  | 'friendRequests'
  | 'friendRequestsLoading'
  | 'friendRequestsLoadedAt'
  | 'friendRequestsError'
  | 'groupUnreadCounts'
  | 'lastPreviews'
  | 'peerProfiles'
  | 'peerProfileLoading'
  | 'conversationLocalState'
  | 'conversationBackgroundPreviews'
  | 'conversationDisplayOverrides'
  | 'searchQuery'
  | 'searchResults'
  | 'searchLoading'
  | 'scrollToMessageUlid'
  | 'openThreadRootUlid'
  | 'encryptionEnabled'
  | 'ownFingerprint'
  | 'sessionEncrypted'
  | 'sessionSecurityState'
  | 'sessionCryptoVersion'
  | 'groupSecurityState'
  | 'pendingGroupCreations'
  | 'friendP2pStatus'
  | 'peerOnline'
  | 'peerPresenceRevision'
  | 'typingPeers'
  | 'reactions'
  | 'pinnedMessages'
  | 'sendOutcomes'
  | 'optimisticOutbound'
  | 'conversations'
  | 'conversationMembers'
> = {
  conversations: [],
  conversationMembers: {},
  sessions: [],
  groups: [],
  activeTab: 'friend',
  activeSessionUlid: null,
  activeGroupUlid: null,
  messages: {},
  threadMessages: {},
  threadCounts: {},
  threadLoading: {},
  threadLoadingMore: {},
  threadError: {},
  threadHasMore: {},
  threadNextCursor: {},
  messageHasMore: {},
  messageNextBeforeSequence: {},
  messageLoadingMore: {},
  groupMembers: {},
  loading: false,
  loadError: null,
  showDetail: false,
  currentUserProfile: null,
  currentUserPtid: null,
  friendRequests: [],
  friendRequestsLoading: false,
  friendRequestsLoadedAt: undefined,
  friendRequestsError: null,
  groupUnreadCounts: {},
  lastPreviews: {},
  peerProfiles: {},
  peerProfileLoading: {},
  conversationLocalState: {},
  conversationBackgroundPreviews: {},
  conversationDisplayOverrides: {},
  searchQuery: '',
  searchResults: [],
  searchLoading: false,
  scrollToMessageUlid: null,
  openThreadRootUlid: null,

  reactions: {},
  pinnedMessages: {},
  sendOutcomes: {},
  optimisticOutbound: [],

  encryptionEnabled: false,
  ownFingerprint: null,
  sessionEncrypted: {},
  sessionSecurityState: {},
  sessionCryptoVersion: {},
  groupSecurityState: {},
  pendingGroupCreations: {},
  friendP2pStatus: {},
  peerOnline: {},
  peerPresenceRevision: {},
  typingPeers: {},
};

let loadSessionsGeneration = 0;
/**
 * PTIDs whose peer profiles were seeded from the persistent last-good cache
 * during the current actor's hydrate. The first member-profile sweep must
 * still reconcile them over the network; each entry is consumed once by
 * loadPeerProfile so cached identities never suppress a live refresh.
 */
let cachedProfileHydration: { actorPtid: string; ptids: Set<string> } | null = null;
let messagingProjectionGeneration = 0;
let socialProfileGeneration = 0;

/**
 * Per-conversation projection memo. `projectDesktopIMMessages` allocates
 * one new object per source message on every call; the chat surface used to
 * invoke it during every store fan-out, which made message rows re-render
 * even when their source slice had not changed. Cache the projected array by
 * source-array identity and clear it on projection resets.
 */
const messageProjectionCache = new Map<
  string,
  { source: SocialMessage[]; projected: DesktopIMMessageProjection[] }
>();

function projectMessagesMemoized(
  kind: 'friend' | 'group',
  conversationId: string,
  source: SocialMessage[],
  threadRootId?: string,
): DesktopIMMessageProjection[] {
  const key = JSON.stringify([kind, conversationId, threadRootId ?? null]);
  const cached = messageProjectionCache.get(key);
  if (cached && cached.source === source) return cached.projected;
  const projected = projectDesktopIMMessages(kind, conversationId, source);
  messageProjectionCache.set(key, { source, projected });
  return projected;
}

function clearMessageProjectionCache(): void {
  messageProjectionCache.clear();
}

function profileReadIsCurrent(): () => boolean {
  const actorPtid = currentAuthenticatedActorPtid();
  const sessionEpoch = useSessionStore.getState().sessionEpoch;
  const generation = socialProfileGeneration;
  return () => Boolean(actorPtid)
    && currentAuthenticatedActorPtid() === actorPtid
    && useSessionStore.getState().sessionEpoch === sessionEpoch
    && socialProfileGeneration === generation;
}

export const useSocialChatStore = createDesktopStore<SocialChatState>('socialChat', (set, get) => ({
  ...initialSocialState,

  reset: () => {
    messagingProjectionGeneration += 1;
    socialProfileGeneration += 1;
    cachedProfileHydration = null;
    clearMessageProjectionCache();
    set({ ...initialSocialState });
  },
  resetMessagingProjection: () => {
    loadSessionsGeneration += 1;
    messagingProjectionGeneration += 1;
    clearMessageProjectionCache();
    set({
      conversations: [],
      conversationMembers: {},
      sessions: [],
      groups: [],
      activeTab: 'friend',
      activeSessionUlid: null,
      activeGroupUlid: null,
      messages: {},
      threadMessages: {},
      threadCounts: {},
      threadLoading: {},
      threadLoadingMore: {},
      threadError: {},
      threadHasMore: {},
      threadNextCursor: {},
      messageHasMore: {},
      messageNextBeforeSequence: {},
      messageLoadingMore: {},
      groupMembers: {},
      loading: false,
      loadError: null,
      showDetail: false,
      groupUnreadCounts: {},
      lastPreviews: {},
      conversationLocalState: {},
      conversationBackgroundPreviews: {},
      conversationDisplayOverrides: {},
      searchQuery: '',
      searchResults: [],
      searchLoading: false,
      scrollToMessageUlid: null,
      openThreadRootUlid: null,
      reactions: {},
      pinnedMessages: {},
      sendOutcomes: {},
  optimisticOutbound: [],
      encryptionEnabled: false,
      ownFingerprint: null,
      sessionEncrypted: {},
      sessionSecurityState: {},
      sessionCryptoVersion: {},
      groupSecurityState: {},
      pendingGroupCreations: {},
      friendP2pStatus: {},
      peerOnline: {},
      peerPresenceRevision: {},
      typingPeers: {},
    });
  },
  setSessionSecurityState: (sessionUlid, securityState, version) =>
    set((state) => ({
      sessionSecurityState: {
        ...state.sessionSecurityState,
        [sessionUlid]: securityState,
      },
      sessionEncrypted: {
        ...state.sessionEncrypted,
        [sessionUlid]: securityState === 'ready',
      },
      ...(version === undefined
        ? {}
        : {
            sessionCryptoVersion: {
              ...state.sessionCryptoVersion,
              [sessionUlid]: version,
            },
          }),
    })),
  setGroupSecurityState: (groupUlid, securityState) =>
    set((state) => ({
      groupSecurityState: {
        ...state.groupSecurityState,
        [groupUlid]: securityState,
      },
    })),
  trackPendingGroupCreation: (groupUlid, commandId) =>
    set((state) => ({
      pendingGroupCreations: {
        ...state.pendingGroupCreations,
        [groupUlid]: { commandId, requestedAtUnixMs: Date.now() },
      },
      activeTab: 'group',
      activeGroupUlid: groupUlid,
      openThreadRootUlid: null,
    })),

  seedPresentationLastGood: (actorPtid) => {
    const did = actorPtid.trim();
    if (!did || currentAuthenticatedActorPtid() !== did) return;
    // One seed per authenticated actor; the member sweep consumes the
    // reconciliation marker. A newer actor's reset() clears the prior one.
    if (cachedProfileHydration?.actorPtid === did) return;
    // Presentation last-good only: live reconciliation in the first
    // loadSessions sweep overwrites every seeded entry.
    const cachedProfiles = readCachedPeerProfiles(did);
    const cachedPtids = Object.keys(cachedProfiles);
    if (cachedPtids.length === 0) return;
    cachedProfileHydration = { actorPtid: did, ptids: new Set(cachedPtids) };
    set((prev) => ({ peerProfiles: { ...cachedProfiles, ...prev.peerProfiles } }));
  },

  hydrate: async (actorPtid: string) => {
    const did = actorPtid.trim();
    if (!did) return;
    if (currentAuthenticatedActorPtid() !== did) return;
    set({ currentUserPtid: did });
    // Seed first-frame identities so conversation rows, group avatar tiles
    // and profile cards paint real avatars before per-member network reads.
    get().seedPresentationLastGood(did);
    const { loadCurrentUserProfile, loadSessions, loadGroups } = get();
    await loadCurrentUserProfile();
    await Promise.all([loadSessions(), loadGroups()]);
  },
  setFriendP2pStatus: (sessionUlid, state, detail, transport) =>
    set((prev) => ({
      friendP2pStatus: {
        ...prev.friendP2pStatus,
        [sessionUlid]: {
          state,
          ...(detail ? { detail } : {}),
          ...(transport !== undefined ? { transport } : {}),
        },
      },
    })),

  // Skip the set() if the value is already what we'd write. React+
  // Zustand will otherwise re-render every consumer for a no-op flip,
  // which is hot when SSE delivers many transitions in quick succession.
  setPeerOnline: (did, online, revision) => {
    if (!did) return;
    set((state) => {
      if (!shouldApplyPresenceRevision(state.peerPresenceRevision[did], revision)) {
        return state;
      }
      const next = applyPresenceToMap(state.peerOnline, did, online);
      if (!next && state.peerPresenceRevision[did] === revision) return state;
      return {
        ...(next ? { peerOnline: next } : {}),
        peerPresenceRevision: {
          ...state.peerPresenceRevision,
          [did]: revision,
        },
      };
    });
  },
  clearPeerPresence: (actorPtids, revision) => {
    const requested = new Set(actorPtids.filter(Boolean));
    if (requested.size === 0) return;
    set((state) => {
      const next = { ...state.peerOnline };
      const nextRevision = { ...state.peerPresenceRevision };
      let changed = false;
      let accepted = false;
      for (const actorPtid of requested) {
        if (!shouldApplyPresenceRevision(state.peerPresenceRevision[actorPtid], revision)) {
          continue;
        }
        accepted = true;
        nextRevision[actorPtid] = revision;
        if (!(actorPtid in next)) continue;
        delete next[actorPtid];
        changed = true;
      }
      return changed || accepted
        ? { peerOnline: next, peerPresenceRevision: nextRevision }
        : state;
    });
  },

  initEncryption: async () => {
    const cryptoState = useCryptoStore.getState();
    set({
      encryptionEnabled: cryptoState.encryptionEnabled,
      ownFingerprint: cryptoState.ownFingerprint,
    });
  },

  loadSessions: async () => {
    const actorPtid = currentAuthenticatedActorPtid();
    if (!actorPtid) return;
    const requestGeneration = ++loadSessionsGeneration;
    set({ loading: true });
    try {
      const projections = await imServiceV1.messaging.listConversations();
      const projectedConversationIds = new Set(
        projections.map(conversation => conversation.conversationId),
      );
      const pendingCommandStatuses = new Map<string, 'failed' | 'superseded'>();
      await Promise.all(
        Object.entries(get().pendingGroupCreations)
          .filter(([conversationId]) => !projectedConversationIds.has(conversationId))
          .map(async ([conversationId, pending]) => {
            try {
              const status = await imServiceV1.messaging.getCommandStatus(pending.commandId);
              if (
                status.commandId !== pending.commandId
                || status.conversationId !== conversationId
              ) {
                throw new Error('messaging_pending_group_command_binding_mismatch');
              }
              if (status.state === 'failed' || status.state === 'superseded') {
                pendingCommandStatuses.set(conversationId, status.state);
              }
            } catch (error) {
              log.warn('socialChat', 'pending group command status refresh failed', {
                conversationId,
                commandId: pending.commandId,
                error,
              });
            }
          }),
      );
      const conversationSnapshots = await Promise.all(projections.map(async (conversation) => {
        const settings: MemberSettingsResult =
          await imServiceV1.messaging.getMemberSettings(conversation.conversationId);

        const groupSecurityState = conversation.kind === 2 && conversation.mlsStatus
          ? projectGroupSecurityState(conversation.mlsStatus)
          : undefined;

        return { conversation, settings, groupSecurityState };
      }));
      const allConversations = normalizeConversations(projections.map(conversation => ({
        conversation_id: conversation.conversationId,
        kind: conversation.kind,
        authority_station_peer_id: conversation.authorityStationId,
        federation_id: conversation.federationId,
        membership_epoch: conversation.membershipEpoch,
        mls_epoch: conversation.mlsEpoch,
        status: conversation.active ? 1 : 0,
        name: conversation.name,
        description: conversation.description,
        avatar_cid: conversation.avatarObjectId,
        owner_ptid: conversation.ownerPtid,
        updated_at: new Date(Math.max(
          conversation.updatedAtUnixMs,
          conversation.summary.latestMessage?.timestampUnixMs ?? 0,
        )).toISOString(),
      })));
      const directConversations = allConversations.filter((c) => c.kind === 1);
      const memberMap: Record<string, ConversationMember[]> = {};
      for (const conversation of projections) {
        memberMap[conversation.conversationId] =
          activeConversationMembers(conversation.members);
      }

      if (
        requestGeneration !== loadSessionsGeneration
        || currentAuthenticatedActorPtid() !== actorPtid
      ) {
        return;
      }

      const isSelfMember = (member: Pick<ConversationMember, 'ptid'>): boolean => {
        return Boolean(member.ptid && member.ptid === actorPtid);
      };
      const groupMembersUpdate: Record<string, GroupMember[]> = {};
      for (const { conversation, settings } of conversationSnapshots) {
        if (conversation.kind !== 2) continue;
        groupMembersUpdate[conversation.conversationId] =
          activeConversationMembers(conversation.members).map((member) => ({
            ...projectConversationGroupMember(member),
            ...(isSelfMember(member) ? { nickname: settings.nickname } : {}),
          }));
      }
      const nextConversationLocalState = { ...get().conversationLocalState };
      const nextGroupSecurityState = { ...get().groupSecurityState };
      const nextPendingGroupCreations = { ...get().pendingGroupCreations };
      let projectedPendingGroup: {
        conversationId: string;
        commandId: string;
        requestedAtUnixMs: number;
      } | null = null;
      for (const conversationId of pendingCommandStatuses.keys()) {
        delete nextPendingGroupCreations[conversationId];
        nextGroupSecurityState[conversationId] = 'error';
      }
      for (const { conversation, settings, groupSecurityState } of conversationSnapshots) {
        if (groupSecurityState) {
          nextGroupSecurityState[conversation.conversationId] = groupSecurityState;
        }
        const pendingCreation = nextPendingGroupCreations[conversation.conversationId];
        if (conversation.kind === 2 && pendingCreation) {
          delete nextPendingGroupCreations[conversation.conversationId];
          if (
            !projectedPendingGroup
            || pendingCreation.requestedAtUnixMs > projectedPendingGroup.requestedAtUnixMs
          ) {
            projectedPendingGroup = {
              conversationId: conversation.conversationId,
              ...pendingCreation,
            };
          }
        }
        const kind = conversation.kind === 1 ? 'friend' : 'group';
        const key = conversationKey(kind, conversation.conversationId);
        nextConversationLocalState[key] = {
          ...nextConversationLocalState[key],
          ...projectConversationMemberSettings(settings),
        };
      }
      const nextUnreadCounts: Record<string, number> = {};
      const nextPreviews: Record<string, MessagePreview> = {};
      for (const projection of projections) {
        nextUnreadCounts[projection.conversationId] = projection.summary.unreadCount;
        const latest = projection.summary.latestMessage;
        if (!latest) continue;
        const kind = projection.kind === 1 ? 'friend' : 'group';
        const projected = projectMessagingProjection(
          kind,
          projection.conversationId,
          latest,
        );
        nextPreviews[projection.conversationId] = previewFromMessage(projected);
      }
      saveConversationLocalState(actorPtid, nextConversationLocalState);
      set({
        conversations: allConversations,
        conversationMembers: memberMap,
        groupMembers: groupMembersUpdate,
        conversationLocalState: nextConversationLocalState,
        groupUnreadCounts: nextUnreadCounts,
        lastPreviews: nextPreviews,
        groupSecurityState: nextGroupSecurityState,
        pendingGroupCreations: nextPendingGroupCreations,
        sessions: [],
        groups: [],
        loading: false,
        loadError: null,
        ...(projectedPendingGroup
          ? {
              activeTab: 'group' as const,
              activeGroupUlid: projectedPendingGroup.conversationId,
              openThreadRootUlid: null,
            }
          : {}),
        ...(!get().currentUserPtid ? { currentUserPtid: actorPtid } : {}),
      });
      log.info('socialChat', 'loadConversations completed', {
        direct: directConversations.length,
        group: allConversations.length - directConversations.length,
      });
      if (projectedPendingGroup) {
        log.info('socialChat', 'pending group creation projected', {
          conversationId: projectedPendingGroup.conversationId,
          commandId: projectedPendingGroup.commandId,
        });
      }

      for (const members of [
        ...Object.values(memberMap),
        ...Object.values(groupMembersUpdate),
      ]) {
        for (const m of members) {
          if (!m.ptid || isSelfMember(m)) continue;
          // Reconcile both unknown members and hydrate-seeded last-good
          // profiles (the first sweep after a cold start refreshes the
          // cache entries from Station).
          const seeded = cachedProfileHydration?.actorPtid === actorPtid
            && cachedProfileHydration.ptids.has(m.ptid);
          if (!get().peerProfiles[m.ptid] || seeded) {
            get().loadPeerProfile(m.ptid).catch((error) => {
              log.warn('socialChat', 'load conversation member profile failed', {
                peerPtid: m.ptid,
                error,
              });
            });
          }
        }
      }
      get().loadFriendRequests().catch(() => {});
    } catch (error) {
      if (
        requestGeneration !== loadSessionsGeneration
        || currentAuthenticatedActorPtid() !== actorPtid
      ) {
        return;
      }
      set({ loading: false });
      if (isUnauthorizedError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      set({ loadError: message });
      log.error('socialChat', 'loadConversations failed', error);

      get().loadFriendRequests().catch(() => {});
      throw error;
    }
  },

  loadGroups: async () => {
    await get().loadSessions();
  },

  setActiveTab: (tab) => set({ activeTab: tab, openThreadRootUlid: null }),
  selectSession: (ulid) => {
      const state = get();
      const did = state.currentUserPtid;

      set((prev) => ({
        activeSessionUlid: ulid,
        activeTab: 'friend' as const,
        openThreadRootUlid: null,
        groupUnreadCounts: { ...prev.groupUnreadCounts, [ulid]: 0 },
        sessions: did
          ? prev.sessions.map((s) => {
              if (s.ulid !== ulid) return s;
              if (s.participantAPtid === did) return { ...s, unreadCountA: 0 } as typeof s;
              if (s.participantBPtid === did) return { ...s, unreadCountB: 0 } as typeof s;
              return s;
            })
          : prev.sessions,
      }));

      // Advance the canonical actor read cursor. Delivery receipts remain
      // device-scoped DELIVERED facts; READ is conversation/actor-scoped.
      if (did) get().markFriendRead(ulid).catch(() => {});
    },
  selectGroup: (ulid) => {
      set((prev) => ({
        activeGroupUlid: ulid,
        activeTab: 'group' as const,
        openThreadRootUlid: null,
        groupUnreadCounts: { ...prev.groupUnreadCounts, [ulid]: 0 },
      }));
      // The @me marker is cleared by the navigation badge projection, which
      // subscribes to activeGroupUlid. Keep the social store free of an import
      // edge back to badge state (that would be a module import cycle).
      get().markGroupRead(ulid).catch(() => {});
    },

  loadMessages: async (ulid, kind, anchorMessageId) => {
    const actorPtid = currentAuthenticatedActorPtid();
    if (!actorPtid) return;
    const generation = messagingProjectionGeneration;
    const isCurrentProjection = () => (
      generation === messagingProjectionGeneration
      && currentAuthenticatedActorPtid() === actorPtid
    );
    const activeTab = kind ?? get().activeTab;
    // Fast path: if messages are already loaded for this conversation, render
    // them immediately without blocking on network+decrypt. A background
    // refresh still happens to pick up new messages.
    // Conversation switches must be cache-first and non-blocking. Empty
    // conversations should show the empty state while the refresh reconciles
    // in the background, not a visible spinner on every tab click.
    set({ loading: false });
    try {
      const page = await imServiceV1.messaging.listMessages(ulid, { anchorMessageId });
      if (!isCurrentProjection()) return;
      const projections = page.messages;
      const serviceMessages = await fetchServiceMessageMap(ulid);
      if (!isCurrentProjection()) return;
      const pageMessages = projections.map(projection => {
        const message = projectMessagingProjection(activeTab, ulid, projection);
        const serviceMessage = serviceMessages.get(message.ulid);
        if (serviceMessage) message.serviceMessage = serviceMessage;
        return message;
      });
      const projectionReactions = Object.fromEntries(
        projections.map(projection => [
          projection.messageId,
          projection.reactions.map(reaction => ({
            actorPtid: reaction.actorPtid,
            emoji: reaction.reaction,
          })),
        ]),
      );
      const projectionPins = Object.fromEntries(
        projections
          .filter(projection => projection.pinnedByPtid && projection.pinnedAtUnixMs)
          .map(projection => [
            projection.messageId,
            {
              actorPtid: projection.pinnedByPtid!,
              pinnedAt: projection.pinnedAtUnixMs!,
            },
          ]),
      );
      set((state) => {
        const reactions = { ...state.reactions };
        const pinnedMessages = { ...state.pinnedMessages };
        for (const message of pageMessages) {
          delete reactions[message.ulid];
          delete pinnedMessages[message.ulid];
        }
        Object.assign(reactions, projectionReactions);
        Object.assign(pinnedMessages, projectionPins);
        const mergedMessages = pageMessages.reduce(
          (messages, message) => mergeConversationMessages(messages, message),
          state.messages[ulid] ?? [],
        );
        const visibleMessages = mergedMessages;
        const mainMessages = visibleMessages
          .filter(message => !socialMessageExplicitThreadRootUlid(message));
        const latestMainMessage = mainMessages[mainMessages.length - 1];
        return {
          messages: { ...state.messages, [ulid]: visibleMessages },
          reactions,
          pinnedMessages,
          ...(latestMainMessage
            ? {
                lastPreviews: {
                  ...state.lastPreviews,
                  [ulid]: previewFromMessage(latestMainMessage),
                },
              }
            : {}),
          messageHasMore: {
            ...state.messageHasMore,
            [ulid]: page.hasMore,
          },
          messageNextBeforeSequence: {
            ...state.messageNextBeforeSequence,
            [ulid]: page.nextBeforeSequence ?? null,
          },
          loading: false,
        };
      });
      const rootUlids = pageMessages
        .filter((msg) => !socialMessageExplicitThreadRootUlid(msg))
        .map((msg) => msg.ulid)
        .filter(Boolean);
      if (rootUlids.length > 0) {
        await get().refreshThreadCounts(ulid, rootUlids, activeTab);
      }
      if (!isCurrentProjection()) return;
      const refreshed = get();
      const activeUlid = activeTab === 'friend'
        ? refreshed.activeSessionUlid
        : refreshed.activeGroupUlid;
      if (
        refreshed.activeTab === activeTab
        && activeUlid === ulid
        && refreshed.openThreadRootUlid
      ) {
        await refreshed.loadThreadMessages(ulid, refreshed.openThreadRootUlid, activeTab);
      }
      // Hydrate inline previews (up to 10 replies per root) without opening the
      // standalone Thread panel. Runs after the open-thread load so a slice the
      // panel already fetched is skipped instead of requested twice. The active
      // conversation/kind guard mirrors the open-thread load so a background
      // refresh for a non-active conversation never prefetches its threads.
      if (
        rootUlids.length > 0
        && isCurrentProjection()
        && refreshed.activeTab === activeTab
        && activeUlid === ulid
      ) {
        await get().prefetchThreadPreviews(ulid, rootUlids, activeTab);
      }
    } catch (error) {
      if (!isCurrentProjection()) return;
      if (isUnauthorizedError(error)) {
        set({ loading: false });
        return;
      }
      log.error('socialChat', 'loadMessages failed', error);
      set({ loading: false });
      throw error;
    }
  },

  clearConversationProjection: (ulid) => {
    if (!ulid) return;
    set((state) => {
      const conversationThreadMessages = Object.entries(state.threadMessages)
        .filter(([key]) => (
          key.startsWith(`friend:${ulid}:`) || key.startsWith(`group:${ulid}:`)
        ))
        .flatMap(([, messages]) => messages);
      const removedMessageIds = new Set(
        [...(state.messages[ulid] ?? []), ...conversationThreadMessages]
          .map((message) => message.ulid),
      );
      const reactions = { ...state.reactions };
      const pinnedMessages = { ...state.pinnedMessages };
      for (const messageId of removedMessageIds) {
        delete reactions[messageId];
        delete pinnedMessages[messageId];
      }
      const lastPreviews = { ...state.lastPreviews };
      const sendOutcomes = { ...state.sendOutcomes };
      const typingPeers = { ...state.typingPeers };
      delete lastPreviews[ulid];
      delete sendOutcomes[ulid];
      delete typingPeers[ulid];
      const activeConversation = (
        state.activeSessionUlid === ulid || state.activeGroupUlid === ulid
      );

      return {
        messages: { ...state.messages, [ulid]: [] },
        threadMessages: omitConversationThreadEntries(state.threadMessages, ulid),
        threadCounts: omitConversationThreadEntries(state.threadCounts, ulid),
        threadLoading: omitConversationThreadEntries(state.threadLoading, ulid),
        threadLoadingMore: omitConversationThreadEntries(state.threadLoadingMore, ulid),
        threadError: omitConversationThreadEntries(state.threadError, ulid),
        threadHasMore: omitConversationThreadEntries(state.threadHasMore, ulid),
        threadNextCursor: omitConversationThreadEntries(state.threadNextCursor, ulid),
        messageHasMore: { ...state.messageHasMore, [ulid]: false },
        messageNextBeforeSequence: {
          ...state.messageNextBeforeSequence,
          [ulid]: null,
        },
        messageLoadingMore: { ...state.messageLoadingMore, [ulid]: false },
        lastPreviews,
        reactions,
        pinnedMessages,
        sendOutcomes,
        typingPeers,
        searchResults: state.searchResults.filter(
          (result) => result.conversationId !== ulid,
        ),
        scrollToMessageUlid: (
          state.scrollToMessageUlid
          && removedMessageIds.has(state.scrollToMessageUlid)
        )
          ? null
          : state.scrollToMessageUlid,
        ...(activeConversation ? { openThreadRootUlid: null } : {}),
      };
    });
  },

  loadOlderMessages: async (ulid, kind) => {
    const scope = messagingDomainRuntime.requireActiveScope();
    const activeKind = kind ?? get().activeTab;
    const beforeSequence = get().messageNextBeforeSequence[ulid];
    if (!beforeSequence || !get().messageHasMore[ulid]) return;
    set((state) => ({
      messageLoadingMore: { ...state.messageLoadingMore, [ulid]: true },
    }));
    try {
      const page = await imServiceV1.messaging.listMessages(ulid, {
        beforeSequence,
      });
      const projections = page.messages;
      const serviceMessages = await fetchServiceMessageMap(ulid);
      if (!messagingDomainRuntime.isCurrent(scope)) return;
      const olderMessages = projections.map(projection => {
        const message = projectMessagingProjection(activeKind, ulid, projection);
        const serviceMessage = serviceMessages.get(message.ulid);
        if (serviceMessage) message.serviceMessage = serviceMessage;
        return message;
      });
      set((state) => {
        const mergedMessages = olderMessages.reduce(
          (messages, message) => mergeConversationMessages(messages, message),
          state.messages[ulid] ?? [],
        );
        const reactions = { ...state.reactions };
        const pinnedMessages = { ...state.pinnedMessages };
        for (const projection of projections) {
          reactions[projection.messageId] = projection.reactions.map(reaction => ({
            actorPtid: reaction.actorPtid,
            emoji: reaction.reaction,
          }));
          if (projection.pinnedByPtid && projection.pinnedAtUnixMs) {
            pinnedMessages[projection.messageId] = {
              actorPtid: projection.pinnedByPtid,
              pinnedAt: projection.pinnedAtUnixMs,
            };
          }
        }
        return {
          messages: {
            ...state.messages,
            [ulid]: mergedMessages,
          },
          reactions,
          pinnedMessages,
          messageHasMore: { ...state.messageHasMore, [ulid]: page.hasMore },
          messageNextBeforeSequence: {
            ...state.messageNextBeforeSequence,
            [ulid]: page.nextBeforeSequence ?? null,
          },
          messageLoadingMore: { ...state.messageLoadingMore, [ulid]: false },
        };
      });
      const rootUlids = olderMessages.map(message => message.ulid).filter(Boolean);
      if (rootUlids.length > 0) {
        await get().refreshThreadCounts(ulid, rootUlids, activeKind);
      }
    } catch (error) {
      if (!messagingDomainRuntime.isCurrent(scope)) return;
      set((state) => ({
        messageLoadingMore: { ...state.messageLoadingMore, [ulid]: false },
      }));
      log.error('socialChat', 'loadOlderMessages failed', error);
      throw error;
    }
  },

  retryMessage: async (ulid, messageUlid, kind) => {
    const activeKind = kind ?? get().activeTab;
    const outcome = await imServiceV1.messaging.retryMessage(ulid, messageUlid);
    await get().loadMessages(ulid, activeKind);
    return outcome;
  },

  loadThreadMessages: async (ulid, rootUlid, kind, options) => {
    const actorPtid = currentAuthenticatedActorPtid();
    if (!actorPtid) return;
    const generation = messagingProjectionGeneration;
    const isCurrentProjection = () => (
      generation === messagingProjectionGeneration
      && currentAuthenticatedActorPtid() === actorPtid
    );
    const activeKind = kind ?? get().activeTab;
    const key = socialThreadKey(activeKind, ulid, rootUlid);
    const append = options?.append === true;
    set((state) => ({
      ...(append
        ? { threadLoadingMore: { ...state.threadLoadingMore, [key]: true } }
        : { threadLoading: { ...state.threadLoading, [key]: true } }),
      threadError: { ...state.threadError, [key]: null },
    }));
    try {
      const projections = await imServiceV1.messaging.listThreadMessages(ulid, rootUlid);
      if (!isCurrentProjection()) return;
      const nextMessages = projections.map(projection =>
        projectMessagingProjection(activeKind, ulid, projection),
      );
      const hasMore = false;
      const nextCursor = hasMore
        ? String(nextMessages.reduce((max, message) => Math.max(max, messageGroupSeq(message)), 0))
        : null;
      set((state) => ({
        threadMessages: { ...state.threadMessages, [key]: nextMessages },
        threadLoading: { ...state.threadLoading, [key]: false },
        threadLoadingMore: { ...state.threadLoadingMore, [key]: false },
        threadError: { ...state.threadError, [key]: null },
        threadHasMore: { ...state.threadHasMore, [key]: hasMore },
        threadNextCursor: { ...state.threadNextCursor, [key]: nextCursor },
      }));
      await get().refreshThreadCounts(ulid, [rootUlid], activeKind);
    } catch (error) {
      if (!isCurrentProjection()) return;
      log.error('socialChat', 'loadThreadMessages failed', error);
      set((state) => ({
        threadMessages: state.threadMessages,
        threadLoading: { ...state.threadLoading, [key]: false },
        threadLoadingMore: { ...state.threadLoadingMore, [key]: false },
        threadError: {
          ...state.threadError,
          [key]: error instanceof Error ? error.message : String(error),
        },
      }));
      throw error;
    }
  },

  refreshThreadCounts: async (ulid, rootUlids, kind) => {
    const actorPtid = currentAuthenticatedActorPtid();
    if (!actorPtid) return;
    const generation = messagingProjectionGeneration;
    const activeKind = kind ?? get().activeTab;
    const uniqueRootUlids = Array.from(new Set(rootUlids.filter(Boolean)));
    if (uniqueRootUlids.length === 0) return;
    const data = await imServiceV1.messaging.threadCounts(ulid, uniqueRootUlids);
    if (
      generation !== messagingProjectionGeneration
      || currentAuthenticatedActorPtid() !== actorPtid
    ) return;
    const counts = data.counts;
    set((state) => {
      const next = { ...state.threadCounts };
      for (const count of counts) {
        next[socialThreadKey(activeKind, ulid, count.rootUlid)] = count;
      }
      return { threadCounts: next };
    });
  },

  prefetchThreadPreviews: async (ulid, rootUlids, kind) => {
    const actorPtid = currentAuthenticatedActorPtid();
    if (!actorPtid || !ulid) return;
    const generation = messagingProjectionGeneration;
    const isCurrentProjection = () => (
      generation === messagingProjectionGeneration
      && currentAuthenticatedActorPtid() === actorPtid
    );
    const activeKind = kind ?? get().activeTab;
    const snapshot = get();
    // Only roots that already have replies and whose slice has not been loaded
    // (by an explicit open or an earlier prefetch) need a background fetch.
    const rootsToFetch = Array.from(new Set(rootUlids.filter(Boolean)))
      .filter((rootUlid) => {
        const key = socialThreadKey(activeKind, ulid, rootUlid);
        const replyCount = snapshot.threadCounts[key]?.replyCount ?? 0;
        const alreadyLoaded = (snapshot.threadMessages[key]?.length ?? 0) > 0;
        return replyCount > 0 && !alreadyLoaded;
      });
    if (rootsToFetch.length === 0) return;
    // Silent and isolated per root: the inline preview must never spin a loader
    // or fail the timeline load. allSettled keeps one bad slice from affecting
    // the others; the standalone panel remains closed (openThreadRootUlid is
    // untouched) until the user clicks a preview.
    await Promise.allSettled(rootsToFetch.map(async (rootUlid) => {
      const projections = await imServiceV1.messaging.listThreadMessages(ulid, rootUlid);
      if (!isCurrentProjection()) return;
      const key = socialThreadKey(activeKind, ulid, rootUlid);
      // An explicit open may have populated the slice while this flight was in
      // flight; never overwrite that authoritative load.
      if ((get().threadMessages[key]?.length ?? 0) > 0) return;
      const nextMessages = projections.map((projection) =>
        projectMessagingProjection(activeKind, ulid, projection),
      );
      set((state) => ({
        threadMessages: { ...state.threadMessages, [key]: nextMessages },
      }));
    }));
  },

  markThreadRead: async (ulid, rootUlid, lastReadUlid, kind) => {
    const activeKind = kind ?? get().activeTab;
    if (!ulid || !rootUlid) return;
    try {
      const state = get();
      const messages = [
        ...(state.messages[ulid] ?? []).filter((message) => message.ulid === rootUlid),
        ...(state.threadMessages[socialThreadKey(activeKind, ulid, rootUlid)] ?? []),
      ].filter((message) => messageGroupSeq(message) > 0);
      const lastReadMessage = messages.find((message) => message.ulid === lastReadUlid);
      const lastReadSeq = lastReadMessage
        ? messageGroupSeq(lastReadMessage)
        : messages.reduce((max, message) => Math.max(max, messageGroupSeq(message)), 0);
      if (lastReadSeq <= 0) return;
      await api.messagingReadCursor(ulid, lastReadSeq);
      await get().refreshThreadCounts(ulid, [rootUlid], activeKind);
    } catch (error) {
      log.warn('socialChat', 'markThreadRead failed', error);
      throw error;
    }
  },

  recordSendOutcome: (conversationUlid, outcome) => {
    set((state) => ({
      sendOutcomes: {
        ...state.sendOutcomes,
        [conversationUlid]: {
          revision: (state.sendOutcomes[conversationUlid]?.revision ?? 0) + 1,
          outcome,
        },
      },
    }));
  },

  sendFriendMessage: async (sessionUlid, receiverPtid, content, type, replyToUlid, attachments, explicitThreadRootUlid, sendIntentId) => {
    try {
      if (!receiverPtid) {
        throw new Error('A recipient is required for a direct message');
      }
      if ((type ?? 1) !== 1 && !attachments?.length) {
        throw new Error('This message type has not been migrated to the Messaging Engine');
      }
      const intentId = sendIntentId ?? newSendIntentId();
      const threadRootUlid = resolveReplyThreadRootUlid(
        get().messages[sessionUlid] ?? [],
        replyToUlid,
        explicitThreadRootUlid,
      );
      const outcome = await sendMessageWithAdmissionReconciliation(
        intentId,
        () => imServiceV1.messaging.sendMessage(sessionUlid, 'direct', content, attachments, {
          replyToMessageId: replyToUlid,
          threadRootMessageId: threadRootUlid,
          sendIntentId: intentId,
        }),
        (error) => {
          log.error('socialChat', 'sendFriendMessage admission failed', error);
        },
      );
      get().recordSendOutcome(sessionUlid, outcome);
      admitMessagingSendOutcome(
        outcome,
        attachments?.length ?? 0,
      );
      get().setSessionSecurityState(sessionUlid, 'ready', 1);
      await get().loadMessages(sessionUlid, 'friend').catch((error) => {
        log.warn('socialChat', 'sendFriendMessage: post-send message refresh failed', error);
      });
      set((state) => ({
        lastPreviews: {
          ...state.lastPreviews,
          [sessionUlid]: { content, type: 1, senderPtid: get().currentUserPtid ?? '' },
        },
      }));
      return outcome;
    } catch (error) {
      log.error('socialChat', 'sendFriendMessage failed', error);
      throw error;
    }
  },

  sendGroupMessage: async (groupUlid, content, type, _replyToUlid, attachments, explicitThreadRootUlid, sendIntentId, mentionSet) => {
    try {
      if ((type ?? 1) !== 1 && !attachments?.length) {
        throw new Error('This message type has not been migrated to the Messaging Engine');
      }
      const intentId = sendIntentId ?? newSendIntentId();
      const threadRootUlid = resolveReplyThreadRootUlid(
        get().messages[groupUlid] ?? [],
        _replyToUlid,
        explicitThreadRootUlid,
      );
      const outcome = await sendMessageWithAdmissionReconciliation(
        intentId,
        () => imServiceV1.messaging.sendMessage(groupUlid, 'group', content, attachments, {
          replyToMessageId: _replyToUlid,
          threadRootMessageId: threadRootUlid,
          sendIntentId: intentId,
        }, mentionSet),
        (error) => {
          const currentSecurityState = get().groupSecurityState[groupUlid];
          if (currentSecurityState !== 'establishing' && currentSecurityState !== 'crypto-desynced') {
            get().setGroupSecurityState(groupUlid, 'error');
          }
          log.error('socialChat', 'sendGroupMessage admission failed', error);
        },
      );
      get().recordSendOutcome(groupUlid, outcome);
      admitMessagingSendOutcome(
        outcome,
        attachments?.length ?? 0,
      );
      get().setGroupSecurityState(groupUlid, 'ready');
      await get().loadMessages(groupUlid, 'group').catch((error) => {
        log.warn('socialChat', 'sendGroupMessage: post-send message refresh failed', error);
      });
      set((state) => ({
        lastPreviews: {
          ...state.lastPreviews,
          [groupUlid]: { content, type: 1, senderPtid: get().currentUserPtid ?? '' },
        },
      }));
      return outcome;
    } catch (error) {
      const currentSecurityState = get().groupSecurityState[groupUlid];
      if (currentSecurityState !== 'establishing' && currentSecurityState !== 'crypto-desynced') {
        get().setGroupSecurityState(groupUlid, 'error');
      }
      log.error('socialChat', 'sendGroupMessage failed', error);
      throw error;
    }
  },

  loadGroupMembers: async (groupUlid) => {
    if (!hasAuthenticatedActor()) return;
    try {
      await get().loadSessions();
      if (!Object.prototype.hasOwnProperty.call(get().groupMembers, groupUlid)) {
        if (get().pendingGroupCreations[groupUlid]) {
          get().setGroupSecurityState(groupUlid, 'establishing');
          return;
        }
        throw new Error(`conversation_members_unavailable:${groupUlid}`);
      }
    } catch (error) {
      if (isUnauthorizedError(error)) return;
      log.error('socialChat', 'loadGroupMembers failed', error);
      throw error;
    }
  },

  toggleDetail: () => set((state) => ({ showDetail: !state.showDetail })),
  setShowDetail: (show) => set({ showDetail: show }),
  openThread: (rootUlid) => {
    const state = get();
    const activeKind = state.activeTab === 'friend' ? 'friend' : 'group';
    const ulid = activeKind === 'friend' ? state.activeSessionUlid : state.activeGroupUlid;
    set({ openThreadRootUlid: rootUlid, showDetail: false });
    if (!ulid || !rootUlid) return;
    const key = socialThreadKey(activeKind, ulid, rootUlid);
    get().loadThreadMessages(ulid, rootUlid, activeKind)
      .then(() => {
        const loaded = get().threadMessages[key] || [];
        const lastReadUlid = loaded.length > 0
          ? loaded[loaded.length - 1].ulid
          : rootUlid;
        return get().markThreadRead(ulid, rootUlid, lastReadUlid, activeKind);
      })
      .catch((error) => {
        log.warn('socialChat', 'openThread projection load failed', error);
      });
  },
  closeThread: () => set({ openThreadRootUlid: null }),

  deleteMessage: async (ulid, messageUlid) => {
    await api.messagingMetadataInteraction(ulid, messageUlid, 'hideForActor');
  },

  recallFriendMessage: async (sessionUlid, messageUlid) => {
    try {
      await api.messagingMetadataInteraction(sessionUlid, messageUlid, 'retract');
    } catch (error) {
      log.error('socialChat', 'recallFriendMessage failed', error);
      throw error;
    }
  },

  editFriendMessage: async (sessionUlid, messageUlid, newContent) => {
    if (!newContent.trim()) throw new Error('editFriendMessage: newContent is required');
    try {
      await api.messagingEditMessage(sessionUlid, messageUlid, newContent.trim());
    } catch (error) {
      log.error('socialChat', 'editFriendMessage failed', error);
      throw error;
    }
  },

  recallGroupMessage: async (groupUlid, messageUlid) => {
    try {
      await api.messagingMetadataInteraction(groupUlid, messageUlid, 'retract');
    } catch (error) {
      log.error('socialChat', 'recallGroupMessage failed', error);
      throw error;
    }
  },

  editGroupMessage: async (groupUlid, messageUlid, newContent) => {
    if (!newContent?.trim()) throw new Error('editGroupMessage: newContent is required');
    try {
      await api.messagingEditMessage(groupUlid, messageUlid, newContent.trim());
    } catch (error) {
      log.error('socialChat', 'editGroupMessage failed', error);
      throw error;
    }
  },

  applyMessageMutation: (sessionUlid, messageUlid, kind, payload) => {
    set((state) => {
      const next = applyMessageMutationToList(state.messages[sessionUlid], messageUlid, { kind, ...payload });
      if (!next) return {};
      if (kind !== 'DELETE') {
        return { messages: { ...state.messages, [sessionUlid]: next } };
      }

      const reactions = { ...state.reactions };
      const pinnedMessages = { ...state.pinnedMessages };
      const threadCounts = { ...state.threadCounts };
      const lastPreviews = { ...state.lastPreviews };
      delete reactions[messageUlid];
      delete pinnedMessages[messageUlid];
      delete threadCounts[socialThreadKey('friend', sessionUlid, messageUlid)];
      delete threadCounts[socialThreadKey('group', sessionUlid, messageUlid)];

      const mainMessages = next.filter(
        (message) => !socialMessageExplicitThreadRootUlid(message),
      );
      const latestMainMessage = mainMessages[mainMessages.length - 1];
      if (latestMainMessage) {
        lastPreviews[sessionUlid] = previewFromMessage(latestMainMessage);
      } else {
        delete lastPreviews[sessionUlid];
      }

      const threadMessages = Object.fromEntries(
        Object.entries(state.threadMessages)
          .filter(([key]) => !key.endsWith(`:${messageUlid}`))
          .map(([key, messages]) => [
            key,
            messages.filter((message) => message.ulid !== messageUlid),
          ]),
      );
      return {
        messages: { ...state.messages, [sessionUlid]: next },
        reactions,
        pinnedMessages,
        threadCounts,
        threadMessages,
        lastPreviews,
        ...(state.openThreadRootUlid === messageUlid
          ? { openThreadRootUlid: null }
          : {}),
      };
    });
  },

  reactToMessage: async (conversationId, messageId, emoji, remove = false) => {
    try {
      await api.messagingMetadataInteraction(
        conversationId,
        messageId,
        'reaction',
        { reaction: emoji, remove },
      );
    } catch (error) {
      log.error('socialChat', 'reactToMessage failed', error);
      throw error;
    }
  },

  pinMessage: async (conversationId, messageId, remove = false) => {
    try {
      await api.messagingMetadataInteraction(
        conversationId,
        messageId,
        'pin',
        { remove },
      );
    } catch (error) {
      log.error('socialChat', 'pinMessage failed', error);
      throw error;
    }
  },

  loadCurrentUserProfile: async () => {
    const isCurrent = profileReadIsCurrent();
    if (!isCurrent()) return;
    try {
      const profile = await api.actorGetMyProfile();
      if (!isCurrent()) return;
      const profilePtid = profile?.actorPtid?.trim() || null;
      const persistedConversationLocalState =
        loadConversationLocalState(profilePtid);
      set((state) => ({
        currentUserProfile: profile,
        currentUserPtid: profilePtid,
        conversationLocalState: conversationLocalStateForProfile(
          state.currentUserPtid,
          profilePtid,
          state.conversationLocalState,
          persistedConversationLocalState,
        ),
      }));
    } catch (error) {
      if (!isCurrent()) return;
      if (isUnauthorizedError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      set((state) => ({ loadError: state.loadError || message }));
      log.error('socialChat', 'loadCurrentUserProfile failed', error);
      throw error;
    }
  },

  loadPeerProfile: async (peerPtid, force = false) => {
    const isCurrent = profileReadIsCurrent();
    if (!isCurrent()) return;
    const did = (peerPtid || '').trim();
    if (!did) return;
    const state = get();
    // Self profile is owned by `loadCurrentUserProfile`; never re-fetch it
    // through the peer endpoint or we'd double-write the same actor through
    // two different runtime channels.
    if (state.currentUserPtid && state.currentUserPtid === did) return;
    if (state.peerProfileLoading[did]) return;
    // A hydrate-seeded last-good profile is reconciled once over the network;
    // consume the marker so subsequent presence short-circuits normally.
    const seededHydration = cachedProfileHydration?.actorPtid === state.currentUserPtid
      && cachedProfileHydration.ptids.delete(did);
    if (!force && did in state.peerProfiles && !seededHydration) return;

    set((prev) => ({
      peerProfileLoading: { ...prev.peerProfileLoading, [did]: true },
    }));
    try {
      let profile = await api.peerProfileGet(did);
      if (!isCurrent()) return;
      const federatedHandle = remoteProfileHandle(profile);
      const federationId = state.getIMConversations()
        .find((conversation) => conversation.peerPtid === did)
        ?.federationId
        || state.friendRequests.find((request) => (
          request.senderPtid === did || request.receiverPtid === did
        ))?.federationId
        || '';
      if (federatedHandle && federationId) {
        try {
          const resolved = await api.federationResolve(federationId, federatedHandle);
          const authoritative = accountProfileFromFederationResolve(
            resolved,
            did,
          );
          if (authoritative) {
            profile = authoritative;
          }
        } catch (error) {
          log.warn('socialChat', 'authoritative peer profile refresh failed', {
            peerPtid: did,
            federatedHandle,
            error,
          });
        }
      }
      if (!isCurrent()) return;
      set((prev) => ({
        peerProfiles: { ...prev.peerProfiles, [did]: profile ?? null },
        peerProfileLoading: { ...prev.peerProfileLoading, [did]: false },
      }));
      // Persist the authoritative profile as cold-start presentation
      // last-good (identity truth stays with Station; the first hydrate
      // sweep reconciles every cached entry).
      const ownerPtid = currentAuthenticatedActorPtid();
      if (ownerPtid && profile) {
        cachePeerProfileLastGood(ownerPtid, did, profile);
      }
      // Warm the shared avatar owner the moment the profile lands, before
      // any avatar component mounts. Key on the transport-independent
      // canonical identity so per-process projection-token rotation never
      // invalidates the entry; the actor attribution additionally keeps
      // last-good painted across any identity change.
      const avatarIdentity = profile
        ? canonicalProfileAvatar(profile)
        : '';
      if (avatarIdentity) {
        avatarAssets.request({
          identity: avatarIdentity,
          actorPtid: did,
          profileRevision: profile?.profile_revision ?? null,
        });
      }
    } catch (error) {
      if (!isCurrent()) return;
      log.warn('socialChat', 'loadPeerProfile failed', { peerPtid: did, error });
      set((prev) => ({
        // A failed read has no newer profile truth. Keep this actor's last
        // successful projection until a runtime-owned refresh succeeds.
        peerProfiles: { ...prev.peerProfiles, [did]: prev.peerProfiles[did] ?? null },
        peerProfileLoading: { ...prev.peerProfileLoading, [did]: false },
      }));
    }
  },

  refreshChangedActorProfile: async (actorPtid) => {
    const did = (actorPtid || '').trim();
    if (!did) return;
    const selfPtid = currentAuthenticatedActorPtid();
    if (selfPtid && did === selfPtid) {
      await get().loadCurrentUserProfile();
      return;
    }
    await get().loadPeerProfile(did, true);
  },

  loadFriendRequests: async (status, limit, offset) => {
    if (!hasAuthenticatedActor()) return;
    // The periodic realtime reconcile (and mutation-triggered refreshes) call
    // this action continuously. Only the actor's first load drives the
    // loading surface: flipping it on every background sweep replaced the
    // whole contacts section with a spinner each cycle (visible periodic
    // "refresh"). Later swaps land in place, and a background failure keeps
    // the previous projection instead of an error panel.
    const initialLoad = !get().friendRequestsLoadedAt;
    if (initialLoad) {
      set({
        friendRequestsLoading: true,
        friendRequestsError: null,
      });
    }
    try {
      const data = await api.socialFriendRequestList(status, limit, offset);
      const requests = normalizeFriendRequests(
        (data as Record<string, unknown>)?.requests ?? [],
      );
      set({
        friendRequests: requests,
        friendRequestsLoading: false,
        friendRequestsLoadedAt: Date.now(),
        friendRequestsError: null,
      });
      await Promise.allSettled(
        friendRequestProfileDids(requests, get().currentUserPtid)
          .map((did) => get().loadPeerProfile(did)),
      );
    } catch (error) {
      if (initialLoad) {
        const message = error instanceof Error ? error.message : String(error);
        set({
          friendRequestsLoading: false,
          friendRequestsError: message,
        });
      } else {
        log.warn('socialChat', 'background friend requests refresh failed', { error });
      }
      throw error;
    }
  },

  sendFriendRequest: async (
    receiverPtid,
    receiverHomeStationPeerId,
    federationId,
    message,
  ) => {
    try {
      await api.socialFriendRequestSend({
        receiverPtid,
        receiverHomeStationPeerId,
        federationId,
        message,
      });
      await get().loadFriendRequests();
    } catch (error) {
      log.error('socialChat', 'sendFriendRequest failed', error);
      throw error;
    }
  },

  acceptFriendRequest: async (request) => {
    try {
      const requestId = request.id;
      const data = await api.socialFriendRequestAccept({
        requestId,
        senderPtid: request.senderPtid,
        senderHomeStationPeerId: request.senderHomeStationPeerId,
        federationId: request.federationId,
      });
      const acceptedRequest = normalizeFriendRequestData(data?.request);
      set((state) => ({
        friendRequests: state.friendRequests.map((candidate) =>
          candidate.id === requestId
            ? {
                ...candidate,
                status: Number(acceptedRequest?.status ?? 2),
                respondedAt: acceptedRequest?.respondedAt ?? candidate.respondedAt,
              }
            : candidate,
        ),
      }));
      await get().loadFriendRequests();
      await get().loadSessions();
      // Retry loadSessions after a short delay to catch the DM conversation
      // that Station creates asynchronously upon friend acceptance.
      setTimeout(() => { get().loadSessions().catch(() => {}); }, 1500);
    } catch (error) {
      log.error('socialChat', 'acceptFriendRequest failed', error);
      throw error;
    }
  },

  rejectFriendRequest: async (request) => {
    try {
      const requestId = request.id;
      const data = await api.socialFriendRequestReject({
        requestId,
        senderPtid: request.senderPtid,
        senderHomeStationPeerId: request.senderHomeStationPeerId,
        federationId: request.federationId,
      });
      const rejectedRequest = normalizeFriendRequestData(data?.request);
      set((state) => ({
        friendRequests: state.friendRequests.map((candidate) =>
          candidate.id === requestId
            ? {
                ...candidate,
                status: Number(rejectedRequest?.status ?? 3),
                respondedAt: rejectedRequest?.respondedAt ?? candidate.respondedAt,
              }
            : candidate,
        ),
      }));
      await get().loadFriendRequests();
    } catch (error) {
      log.error('socialChat', 'rejectFriendRequest failed', error);
      throw error;
    }
  },

  loadGroupUnreadCounts: async () => {
    if (!hasAuthenticatedActor()) return;
    await get().loadSessions();
  },

  loadConversationPreviews: async () => {
    if (!hasAuthenticatedActor()) return;
    await get().loadSessions();
  },

  applyMessageReceipt: (sessionUlid, messageUlid, kind) => {
    set((state) => {
      const next = applyMessageReceiptToList(state.messages[sessionUlid], messageUlid, kind);
      return next ? { messages: { ...state.messages, [sessionUlid]: next } } : state;
    });
  },

  applyTypingState: (sessionUlid, fromActorPtid, typing) => {
    if (!sessionUlid || !fromActorPtid) return;
    set((state) => {
      const next = applyTypingStateToMap(state.typingPeers, sessionUlid, fromActorPtid, typing);
      return next ? { typingPeers: next } : state;
    });
  },

  sweepTypingPeers: (staleBefore) => {
    set((state) => {
      const next = pruneTypingPeers(state.typingPeers, staleBefore);
      return next ? { typingPeers: next } : state;
    });
  },

  ingestRealtimeMessage: async (kind, conversationUlid, message) => {
    if (!conversationUlid || !message.ulid) return;
    set((state) => {
      const existing = state.messages[conversationUlid] ?? [];
      const duplicate = existing.some(candidate => candidate.ulid === message.ulid);
      const active = kind === 'friend'
        ? state.activeTab === 'friend' && state.activeSessionUlid === conversationUlid
        : state.activeTab === 'group' && state.activeGroupUlid === conversationUlid;
      const incoming = message.senderPtid !== state.currentUserPtid;
      return {
        messages: {
          ...state.messages,
          [conversationUlid]: mergeConversationMessages(existing, message),
        },
        lastPreviews: {
          ...state.lastPreviews,
          [conversationUlid]: previewFromMessage(message),
        },
        ...(!duplicate && incoming && !active
          ? {
              groupUnreadCounts: {
                ...state.groupUnreadCounts,
                [conversationUlid]:
                  (state.groupUnreadCounts[conversationUlid] ?? 0) + 1,
              },
            }
          : {}),
      };
    });
    await get().loadMessages(conversationUlid, kind);
  },

  markFriendRead: async (sessionUlid) => {
    try {
      const lastReadSequence = (get().messages[sessionUlid] ?? [])
        .reduce((max, message) => Math.max(max, messageGroupSeq(message)), 0);
      if (lastReadSequence <= 0) return;
      await api.messagingReadCursor(sessionUlid, lastReadSequence);
    } catch (error) {
      log.error('socialChat', 'markFriendRead failed', error);
      throw error;
    }
  },

  markGroupRead: async (groupUlid) => {
    try {
      const lastReadSeq = (get().messages[groupUlid] ?? [])
        .reduce((max, message) => Math.max(max, messageGroupSeq(message)), 0);
      if (lastReadSeq <= 0) return;
      await api.messagingReadCursor(groupUlid, lastReadSeq);
      set((state) => ({
        groupUnreadCounts: { ...state.groupUnreadCounts, [groupUlid]: 0 },
      }));
    } catch (error) {
      log.error('socialChat', 'markGroupRead failed', error);
      throw error;
    }
  },

  updateConversationLocalState: async (kind, ulid, patch) => {
    const key = conversationKey(kind, ulid);
    let committedPatch = patch;
    try {
      const settingsPatch: Partial<MemberSettingsResult> = {
        muted: patch.muted,
        alertEnabled: patch.alertEnabled,
        pinned: patch.sticky,
        background: patch.background,
        backgroundImage: patch.backgroundImage,
      };
      if (Object.values(settingsPatch).some(value => value !== undefined)) {
        const settings = await imServiceV1.messaging.updateMemberSettings(ulid, settingsPatch);
        committedPatch = {
          ...patch,
          ...projectConversationMemberSettings(settings),
        };
      }
    } catch (error) {
      log.error('socialChat', 'update conversation settings failed', { kind, ulid, error });
      throw error;
    }
    set((state) => {
      const nextLocalState = {
        ...state.conversationLocalState,
        [key]: {
          ...state.conversationLocalState[key],
          ...committedPatch,
        },
      };
      saveConversationLocalState(state.currentUserPtid, nextLocalState);
      return { conversationLocalState: nextLocalState };
    });
  },

  setConversationBackgroundPreview: (kind, ulid, previewUrl) => {
    const key = conversationKey(kind, ulid);
    set((state) => {
      const next = { ...state.conversationBackgroundPreviews };
      if (previewUrl) {
        next[key] = previewUrl;
      } else {
        delete next[key];
      }
      return { conversationBackgroundPreviews: next };
    });
  },

  setConversationAvatarPreview: (kind, ulid, previewUrl) => {
    const key = conversationKey(kind, ulid);
    set((state) => {
      const current = state.conversationDisplayOverrides[key];
      if (!current && !previewUrl) return {};
      const next = { ...state.conversationDisplayOverrides };
      if (previewUrl) {
        next[key] = { ...current, avatarPreview: previewUrl };
      } else {
        const entry = current ? { ...current } : {};
        delete entry.avatarPreview;
        if (Object.keys(entry).length === 0) delete next[key];
        else next[key] = entry;
      }
      return { conversationDisplayOverrides: next };
    });
  },

  renameGroupConversation: async (ulid, name) => {
    const trimmed = name.trim();
    if (!ulid || !trimmed) return;
    const key = conversationKey('group', ulid);
    const patchOverride = (field: 'name' | 'avatarPreview', value?: string) => {
      set((state) => {
        const next = { ...state.conversationDisplayOverrides };
        const entry = { ...(next[key] || {}) };
        if (value !== undefined) {
          entry[field] = value;
          next[key] = entry;
        } else {
          delete entry[field];
          if (Object.keys(entry).length === 0) delete next[key];
          else next[key] = entry;
        }
        return { conversationDisplayOverrides: next };
      });
    };

    // Optimistic: the new title renders immediately, before the wire commit.
    patchOverride('name', trimmed);
    try {
      await imServiceV1.messaging.updateConversation(ulid, { name: trimmed });
      await get().loadSessions();
      // Drop the override once the server projection carries the new name.
      const state = get();
      const serverName = state.groups.find((group) => group.ulid === ulid)?.name
        || state.conversations.find((conversation) => conversation.conversationId === ulid)?.name
        || '';
      if (!serverName || serverName === trimmed) {
        patchOverride('name');
      }
    } catch (error) {
      patchOverride('name');
      log.error('socialChat', 'optimistic group rename failed', { ulid, error });
      throw error;
    }
  },

  hideConversation: async (kind, ulid) => {
    const key = conversationKey(kind, ulid);
    const nextEntry: ConversationLocalState = {
      hidden: true,
    };
    set((state) => {
      const nextLocalState = { ...state.conversationLocalState, [key]: nextEntry };
      saveConversationLocalState(state.currentUserPtid, nextLocalState);
      return {
        conversationLocalState: nextLocalState,
        ...(kind === 'friend' && state.activeSessionUlid === ulid ? { activeSessionUlid: null } : {}),
        ...(kind === 'group' && state.activeGroupUlid === ulid ? { activeGroupUlid: null } : {}),
      };
    });
  },

  restoreConversation: (kind, ulid) => {
    const key = conversationKey(kind, ulid);
    set((state) => {
      const current = state.conversationLocalState[key];
      if (!current?.hidden) return {};
      const nextLocalState = {
        ...state.conversationLocalState,
        [key]: { ...current, hidden: false },
      };
      saveConversationLocalState(state.currentUserPtid, nextLocalState);
      return { conversationLocalState: nextLocalState };
    });
  },

  deleteGroupContact: async (groupUlid) => {
    try {
      await imServiceV1.messaging.leaveConversation(groupUlid);
      get().setGroupSecurityState(groupUlid, 'establishing');
    } catch (error) {
      log.error('socialChat', 'deleteGroupContact failed', error);
      throw error;
    }
  },

  getUnifiedConversations: () => {
    const state = get();
    const did = state.currentUserPtid;
    const out: UnifiedConversation[] = [];

    for (const s of state.sessions) {
      if (state.conversationLocalState[conversationKey('friend', s.ulid)]?.hidden) continue;
      const peer = peerOfSession(s, did);
      const identity = resolveActorIdentity({
        ptid: peer.did,
        currentUserPtid: did,
        currentUserProfile: state.currentUserProfile,
        peerProfiles: state.peerProfiles,
        sessions: state.sessions,
      });
      const loadedMsgs = state.messages[s.ulid];
      const loadedMainMsgs = loadedMsgs?.filter((message) => !socialMessageExplicitThreadRootUlid(message));
      const friendPreview = loadedMainMsgs && loadedMainMsgs.length > 0
        ? previewFromMessage(loadedMainMsgs[loadedMainMsgs.length - 1])
        : state.lastPreviews[s.ulid];
      out.push({
        type: 'friend',
        ulid: s.ulid,
        name: actorDisplayName(identity.displayName, 'Friend'),
        avatar: identity.avatarUrl,
        lastActivity: activityFromSession(s),
        unread: visibleConversationUnread(
          friendUnreadForViewer(s, did),
          state.conversationLocalState[conversationKey('friend', s.ulid)],
        ),
        preview: friendPreview,
        friendSession: s,
      });
    }

    for (const g of state.groups) {
      if (state.conversationLocalState[conversationKey('group', g.ulid)]?.hidden) continue;
      const loadedGroupMsgs = state.messages[g.ulid];
      const loadedMainGroupMsgs = loadedGroupMsgs?.filter((message) => !socialMessageExplicitThreadRootUlid(message));
      const groupPreview = loadedMainGroupMsgs && loadedMainGroupMsgs.length > 0
        ? previewFromMessage(loadedMainGroupMsgs[loadedMainGroupMsgs.length - 1])
        : state.lastPreviews[g.ulid];
      const displayOverride = state.conversationDisplayOverrides[conversationKey('group', g.ulid)];
      out.push({
        type: 'group',
        ulid: g.ulid,
        name: displayOverride?.name || g.name || 'Group',
        avatar: displayOverride?.avatarPreview || groupAvatarRemoteUrl(g),
        lastActivity: activityFromGroup(g),
        unread: visibleConversationUnread(
          state.groupUnreadCounts[g.ulid] ?? 0,
          state.conversationLocalState[conversationKey('group', g.ulid)],
        ),
        preview: groupPreview,
        group: g,
      });
    }

    return out.sort((a, b) => {
      const stickyDelta = Number(Boolean(state.conversationLocalState[conversationKey(b.type, b.ulid)]?.sticky))
        - Number(Boolean(state.conversationLocalState[conversationKey(a.type, a.ulid)]?.sticky));
      if (stickyDelta !== 0) return stickyDelta;
      return b.lastActivity.getTime() - a.lastActivity.getTime();
    });
  },

  getIMConversations: () => {
    const state = get();
    const actorPtid = state.currentUserPtid || '';
    const isOwnPtid = (ptid: string): boolean => ptid === actorPtid;
    const out: DesktopIMConversationProjection[] = [];

    for (const conv of state.conversations) {
      const convId = conv.conversationId;
      const isDirect = conv.kind === 1;
      const kind = isDirect ? 'friend' : 'group';
      const localState = state.conversationLocalState[conversationKey(kind, convId)];

      const loadedMsgs = state.messages[convId];
      const loadedMainMsgs = loadedMsgs?.filter((message) => !socialMessageExplicitThreadRootUlid(message));
      const preview = loadedMainMsgs && loadedMainMsgs.length > 0
        ? previewFromMessage(loadedMainMsgs[loadedMainMsgs.length - 1])
        : state.lastPreviews[convId];

      const lastMsgMs = loadedMainMsgs && loadedMainMsgs.length > 0
        ? messageSentMs(loadedMainMsgs[loadedMainMsgs.length - 1])
        : 0;
      const lastActivity = lastMsgMs > 0
        ? new Date(lastMsgMs)
        : (conv.updatedAt ? timestampDate(conv.updatedAt) : new Date(0));

      if (isDirect) {
        const members = state.conversationMembers[convId] || [];
        // A self-direct (Saved Messages) conversation has the current actor
        // as its sole member; there is no foreign peer member.
        const foreignPeer = members.find((m) => m.ptid && !isOwnPtid(m.ptid));
        const isSelfDirect = members.length > 0 && !foreignPeer;
        const peer = foreignPeer || members[0];
        const peerPtid = peer?.ptid || '';
        const profile = state.peerProfiles[peerPtid];
        const friendReq = !isSelfDirect && peerPtid
          ? state.friendRequests.find((r) => r.senderPtid === peerPtid || r.receiverPtid === peerPtid)
          : undefined;
        const selfName = actorDisplayName(state.currentUserProfile?.displayName)
          || actorDisplayName(state.currentUserProfile?.username)
          || '';
        const peerName = isSelfDirect
          ? selfName
          : actorDisplayName(peer?.nickname)
            || actorDisplayName(profile?.display_name)
            || actorDisplayName(profile?.username)
            || actorDisplayName(friendReq ? (friendReq.senderPtid === peerPtid ? friendReq.senderDisplayName : friendReq.receiverDisplayName) : '')
            || 'Friend';
        // Self avatar is the raw actor_get_my_profile value; peer avatars must
        // use canonical identity, never the rotating projected profile token.
        const avatar = (isSelfDirect
          ? state.currentUserProfile?.avatar
          : (profile ? canonicalProfileAvatar(profile) : '')) || '';
        out.push(projectDesktopIMConversation({
          type: 'friend',
          ulid: convId,
          authorityStationId: conv.authorityStationPeerId,
          federationId: conv.federationId,
          name: peerName,
          avatar,
          peerPtid,
          selfDirect: isSelfDirect,
          lastActivity,
          unread: state.groupUnreadCounts[convId] ?? 0,
          muted: localState?.muted ?? (peer?.muted || false),
          alertEnabled: localState?.alertEnabled,
          hidden: localState?.hidden,
          preview,
        }));
      } else {
        const memberCount = (state.conversationMembers[convId] || []).length
          || (state.groupMembers[convId] || []).length
          || Number(conv.maxMembers || 0);
        const displayOverride = state.conversationDisplayOverrides[conversationKey('group', convId)];
        const localRemark = localState?.remark?.trim() || '';
        const canonicalName = conv.name || 'Group';
        out.push(projectDesktopIMConversation({
          type: 'group',
          ulid: convId,
          authorityStationId: conv.authorityStationPeerId,
          federationId: conv.federationId,
          name: localRemark || displayOverride?.name || canonicalName,
          canonicalName,
          description: conv.description || '',
          ownerPtid: conv.ownerPtid || '',
          avatar: displayOverride?.avatarPreview
            || groupAvatarRemoteUrl({ avatarCid: conv.avatarCid || '' }),
          memberCount,
          lastActivity,
          unread: state.groupUnreadCounts[convId] ?? 0,
          muted: localState?.muted,
          alertEnabled: localState?.alertEnabled,
          hidden: localState?.hidden,
          preview,
        }));
      }
    }

    return out.sort((a, b) => {
      const stickyDelta = Number(Boolean(state.conversationLocalState[conversationKey(b.kind, b.id)]?.sticky))
        - Number(Boolean(state.conversationLocalState[conversationKey(a.kind, a.id)]?.sticky));
      if (stickyDelta !== 0) return stickyDelta;
      return b.lastActivityMs - a.lastActivityMs;
    });
  },

  addOptimisticOutbound: (message) => {
    set((state) => ({ optimisticOutbound: [...state.optimisticOutbound, message] }));
  },

  patchOptimisticOutbound: (localId, patch) => {
    set((state) => ({
      optimisticOutbound: state.optimisticOutbound.map((row) =>
        row.localId === localId ? { ...row, ...patch } : row,
      ),
    }));
  },

  retryOptimisticOutbound: (localId, freshSendIntentId) => {
    set((state) => ({
      optimisticOutbound: state.optimisticOutbound.map((row) =>
        row.localId === localId
          ? retryOptimisticMessage(row, freshSendIntentId)
          : row,
      ),
    }));
  },

  removeOptimisticOutbound: (localId) => {
    set((state) => {
      const target = state.optimisticOutbound.find((row) => row.localId === localId);
      if (!target) return state;
      collectPreviewUrls([target]).forEach((url) => URL.revokeObjectURL(url));
      return {
        optimisticOutbound: state.optimisticOutbound.filter((row) => row.localId !== localId),
      };
    });
  },

  reconcileOptimisticOutbound: (visibleMessageIds) => {
    set((state) => {
      const { keep, reconciled } = reconcileOptimisticMessages(
        state.optimisticOutbound,
        visibleMessageIds,
      );
      if (reconciled.length === 0) return state;
      collectPreviewUrls(reconciled).forEach((url) => URL.revokeObjectURL(url));
      return { optimisticOutbound: keep };
    });
  },

  getOptimisticOutbound: (kind, conversationUlid) => {
    const key = optimisticConversationKey(kind, conversationUlid);
    return get()
      .optimisticOutbound
      .filter((row) => optimisticConversationKey(row.kind, row.conversationUlid) === key)
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
  },

  getIMMessages: (kind, conversationUlid) => {
    const state = get();
    return projectMessagesMemoized(
      kind,
      conversationUlid,
      state.messages[conversationUlid] || [],
    );
  },

  isAutomatedConversation: (conversationUlid) => {
    const state = get();
    const selfPtid = currentAuthenticatedActorPtid();
    // Automated Directs use hidden SERVICE or AGENT actors. Actor kind is read
    // from the peer's authoritative profile, not duplicated per membership.
    const peerPtid = (state.conversationMembers[conversationUlid] || [])
      .find((member) => member.ptid && member.ptid !== selfPtid)
      ?.ptid;
    if (!peerPtid) return false;
    const kind = state.peerProfiles[peerPtid]?.kind;
    return kind === ActorKind.AGENT || kind === ActorKind.SERVICE;
  },

  getIMThreadMessages: (kind, conversationUlid, rootUlid) => {
    const state = get();
    const key = socialThreadKey(kind, conversationUlid, rootUlid);
    return projectMessagesMemoized(
      kind,
      conversationUlid,
      state.threadMessages[key] || [],
      rootUlid,
    );
  },

  getIMSenderProfile: (kind, conversationUlid, senderPtid) => {
    const state = get();
    const did = senderPtid.trim();
    const member = kind === 'group'
      ? state.groupMembers[conversationUlid]?.find((item) => item.ptid === did)
      : state.conversationMembers[conversationUlid]?.find((item) => item.ptid === did);
    const request = state.friendRequests.find(
      (item) => item.senderPtid === did || item.receiverPtid === did,
    );
    const sender = request?.senderPtid === did;
    const identity = resolveActorIdentity({
      ptid: did,
      currentUserPtid: state.currentUserPtid,
      currentUserProfile: state.currentUserProfile,
      peerProfiles: state.peerProfiles,
      sessions: state.sessions,
      nickname: member?.nickname,
      fallbackName: sender ? request?.senderDisplayName : request?.receiverDisplayName,
      fallbackAvatar: sender ? request?.senderAvatar : request?.receiverAvatar,
    });
    return {
      id: did,
      name: identity.displayName,
      avatar: identity.avatarUrl,
      isSelf: identity.isSelf,
    };
  },

  searchMessages: async (query, scope, conversationId) => {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      set({ searchResults: [], searchQuery: '' });
      return;
    }
    set({ searchLoading: true, searchQuery: trimmedQuery });
    try {
      const state = get();
      const targets = resolveMessageSearchTargets(
        state.conversations,
        scope,
        conversationId,
      );
      const projected = await Promise.all(targets.map(async target => ({
        ...target,
        messages: await imServiceV1.messaging.searchMessages(
          target.conversationId,
          trimmedQuery,
          { limit: 50 },
        ),
      })));
      if (get().searchQuery !== trimmedQuery) return;
      const results: SearchResult[] = projected.flatMap(({ conversationId, scope, messages }) => {
        let conversationName = '';
        if (scope === 'friend') {
          const session = state.sessions.find((item) => item.ulid === conversationId);
          if (session) {
            conversationName = peerDisplayName(session, state.currentUserPtid)
              || peerOfSession(session, state.currentUserPtid).did;
          }
        } else {
          const group = state.groups.find((item) => item.ulid === conversationId);
          conversationName = group?.name || '';
        }
        return messages
          .map(message => ({
            messageId: message.messageId,
            conversationId,
            scope,
            senderPtid: message.senderPtid,
            content: message.editedText ?? message.plaintext,
            sentAt: message.timestampUnixMs,
            conversationName: conversationName || conversationId.slice(0, 12),
            attachments: message.attachments.map(attachment => ({
              filename: attachment.filename,
              mimeType: attachment.mimeType,
            })),
            hasLoadedThreadReplies: false,
          }));
      }).sort((left, right) => (
        right.sentAt - left.sentAt || right.messageId.localeCompare(left.messageId)
      )).slice(0, 100);
      set({ searchResults: results, searchLoading: false });
    } catch (error) {
      log.error('socialChat', 'searchMessages failed', error);
      if (get().searchQuery === trimmedQuery) {
        set({ searchLoading: false });
      }
      throw error;
    }
  },

  clearSearch: () => set({ searchQuery: '', searchResults: [], searchLoading: false }),

  setScrollToMessageUlid: (ulid) => set({ scrollToMessageUlid: ulid }),

}));
