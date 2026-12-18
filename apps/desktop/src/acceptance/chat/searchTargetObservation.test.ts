import { webcrypto } from 'node:crypto';
import { create } from '@bufbuild/protobuf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationSchema, ConversationKind, ConversationStatus } from '../../gen/proto/domain/chat/conversation_pb';
import { ResourceRefSchema, ResolvedResourceSchema, SourceReadStateSchema } from '../../gen/proto/domain/search/search_pb';
import { emptySearchState, useSearchStore } from '../../store/search';
import { captureSearchIdentity, searchRowKey } from '../../services/search';
import { projectDesktopIMConversation, projectDesktopIMMessages, type SocialMessage } from '../../store/socialProjection';
import type { useSocialChatStore } from '../../store/socialChat';
import { observeSearchMessagingTarget } from './searchTargetObservation';

type Social = Pick<ReturnType<typeof useSocialChatStore.getState>,
  'currentUserPtid' | 'activeTab' | 'activeSessionUlid' | 'activeGroupUlid' | 'openThreadRootUlid'
  | 'conversations' | 'messages' | 'threadMessages' | 'messageHasMore' | 'messageNextBeforeCursor'
  | 'messageLoadingMore' | 'threadLoading' | 'threadLoadingMore' | 'threadHasMore' | 'threadNextCursor'
  | 'threadError' | 'threadCounts' | 'loading' | 'getIMConversations' | 'getIMMessages'
  | 'getIMThreadMessages' | 'getIMSenderProfile' | 'reactions' | 'pinnedMessages'>;
const owner = vi.hoisted(() => ({
  session: { authenticated: true, currentUser: { actorPtid: 'alice' }, sessionEpoch: 2, stationPeerId: 'station' },
  scope: { actorPtid: 'alice', stationPeerId: 'station', profileId: 'profile',
    endpointId: 'device', activationGeneration: 7 },
  current: true, social: {} as Social, acquire: vi.fn(), display: { accepted: true, label: 'actual' },
}));
vi.mock('../../store/session', () => ({ useSessionStore: { getState: () => owner.session } }));
vi.mock('../../store/socialChat', () => ({
  useSocialChatStore: { getState: () => owner.social },
  socialThreadKey: (kind: string, conversationId: string, rootId: string) => `${kind}:${conversationId}:${rootId}`,
}));
vi.mock('../../messaging/runtime', () => ({ messagingDomainRuntime: {
  captureScope: () => ({ ...owner.scope }), isCurrent: () => owner.current,
} }));
vi.mock('../../services/desktop_api', () => ({ api: {} }));
vi.mock('./searchTargetPresentation', () => ({ observeMessagingPresentation: () => owner.display }));

function message(id: string, content: string, parent?: string): SocialMessage {
  return { ulid: id, content, senderPtid: 'bob', sessionUlid: 'conversation',
    type: 1, attachments: [], threadRootUlid: parent, replyToUlid: parent };
}
function fixture(thread = false) {
  const root = message('root', '原始消息😀');
  const filler = message('filler', '原始后续消息');
  const reply = message('reply', '原始回复', 'root');
  const messages = thread ? [root, filler, reply] : [root, filler];
  const threadKey = 'friend:conversation:root';
  owner.social = {
    currentUserPtid: 'alice', activeTab: 'friend', activeSessionUlid: 'conversation', activeGroupUlid: null,
    openThreadRootUlid: thread ? 'root' : null,
    conversations: [create(ConversationSchema, { conversationId: 'conversation',
      kind: ConversationKind.DIRECT, status: ConversationStatus.ACTIVE, authorityStationPeerId: 'station' })],
    messages: { conversation: messages }, threadMessages: { [threadKey]: [reply] },
    messageHasMore: { conversation: true }, messageNextBeforeCursor: { conversation: 'mp1.cursor-12' },
    messageLoadingMore: { conversation: false }, loading: false, threadLoading: { [threadKey]: false },
    threadLoadingMore: {}, threadHasMore: {}, threadNextCursor: {}, threadError: {}, threadCounts: {},
    reactions: { root: [{ actorPtid: 'alice', emoji: '👍' }] }, pinnedMessages: {},
    getIMMessages: (kind, id) => projectDesktopIMMessages(kind, id, owner.social.messages[id]),
    getIMThreadMessages: (kind, id) => projectDesktopIMMessages(kind, id, owner.social.threadMessages[threadKey] ?? []),
    getIMConversations: () => [projectDesktopIMConversation({
      ulid: 'conversation', type: 'friend', name: 'Actual Bob', authorityStationId: 'station',
      unread: 0, lastActivity: new Date(12),
      preview: { content: '原始后续消息', type: 1, senderPtid: 'bob' },
    })],
    getIMSenderProfile: (_kind, _id, actorId) => ({ id: actorId, name: 'Actual Bob', avatar: '', isSelf: false }),
    // Any acquisition or navigation would violate this port's boundary.
    ...{ loadMessages: owner.acquire, loadThreadMessages: owner.acquire, selectSession: owner.acquire },
  };
  const resource = create(ResourceRefSchema, { kind: 'message', id: thread ? 'reply' : 'root',
    conversationId: 'conversation', messageId: thread ? 'reply' : 'root',
    authorityNamespace: 'station:station', contentRevision: 'actual-revision',
    anchor: { kind: 'message', id: thread ? 'reply' : 'root' } });
  const read = { requestId: 'actual-read', identity: captureSearchIdentity(), partition: 'original',
    sources: [create(SourceReadStateSchema, { sourceId: 'device.messaging' })],
    query: 'query', mode: 'submit' as const, filter: 'messages' as const, locale: 'en', cursor: '', refresh: false };
  useSearchStore.setState({ openObservation: {
    requestId: 'actual-open', generation: 4, identity: captureSearchIdentity(),
    rowRead: { requestId: read.requestId, rowKey: searchRowKey(resource), sourceId: 'device.messaging', resource, stage: 'final' },
    read, resource, sourceId: 'device.messaging', phase: 'original-target', outcome: 'opened',
    resolved: create(ResolvedResourceSchema, { resource, resolverBinding: 'messaging.device.open' }),
    errorCode: null, errorKey: null,
  } });
}
const observe = () => observeSearchMessagingTarget({ originalRequestId: 'actual-open' });
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  useSearchStore.setState(emptySearchState());
  owner.session.sessionEpoch = 2; owner.current = true; owner.scope.activationGeneration = 7;
  owner.scope.profileId = 'profile';
  owner.acquire.mockClear();
  owner.display = { accepted: true, label: 'actual' };
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('original Messaging loaded target observation', () => {
  it.each([false, true])('keeps the complete loaded context thread=%s without acquisition or plaintext', async thread => {
    fixture(thread);
    const before = useSearchStore.getState(), social = owner.social;
    const result = await observe();
    expect(result).toMatchObject({ accepted: true, originalRequestId: 'actual-open',
      readRequestId: 'actual-read', messagingScope: {
        actorPtid: owner.scope.actorPtid, stationPeerId: owner.scope.stationPeerId,
        endpointId: owner.scope.endpointId, activationGeneration: owner.scope.activationGeneration,
        profileIdSha256: Buffer.from(await webcrypto.subtle.digest(
          'SHA-256', new TextEncoder().encode(owner.scope.profileId))).toString('hex'),
      },
      window: { loaded: true, hasMore: true, nextBeforeCursor: 'mp1.cursor-12' } });
    if (!result.accepted) throw new Error(result.reason);
    expect(result.messages.map(item => item.id)).toEqual(thread ? ['root', 'filler', 'reply'] : ['root', 'filler']);
    expect(result.messages[0]).toMatchObject({ from: 'peer', authorId: 'bob' });
    expect(result.preview).toMatchObject({ id: 'filler', senderPtid: 'bob' });
    if (thread) expect(result).toMatchObject({ destination: { kind: 'thread', rootId: 'root', replyId: 'reply' },
      thread: { replies: [{ id: 'reply', threadRootUlid: 'root', replyToUlid: 'root' }],
        window: { loaded: true } } });
    const bytes = new TextEncoder().encode('原始消息😀');
    expect(result.messages[0]).toMatchObject({ body: {
      byteLength: bytes.byteLength, sha256: Buffer.from(await webcrypto.subtle.digest('SHA-256', bytes)).toString('hex'),
    } });
    expect(JSON.stringify(result)).not.toMatch(/原始/);
    expect(useSearchStore.getState()).toBe(before);
    expect(owner.social).toBe(social);
    expect(owner.acquire).not.toHaveBeenCalled();
  });

  it.each(['station:local:password:alice', 'station:local:github:123'])(
    'exports a one-way local profile identity for %s', async profileId => {
      fixture();
      owner.scope.profileId = profileId;
      const result = await observe();
      if (!result.accepted) throw new Error(result.reason);
      expect(result.messagingScope).not.toHaveProperty('profileId');
      expect(result.messagingScope.profileIdSha256).toBe(Buffer.from(
        await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(profileId))).toString('hex'));
      expect(JSON.stringify(result)).not.toContain(profileId);
      expect(owner.acquire).not.toHaveBeenCalled();
    });

  it.each(['epoch', 'activation', 'profile', 'open', 'content', 'order', 'cursor', 'reaction', 'destination', 'thread', 'display'])(
    'rejects %s changing across the original digest await', async change => {
      fixture(true);
      const pending = observe();
      if (change === 'epoch') owner.session.sessionEpoch++;
      if (change === 'activation') owner.scope.activationGeneration++;
      if (change === 'profile') owner.scope.profileId = 'replacement-profile';
      if (change === 'open') useSearchStore.setState({ openObservation: { ...useSearchStore.getState().openObservation! } });
      if (change === 'content') owner.social.messages.conversation[0].content = 'changed';
      if (change === 'order') owner.social.messages.conversation.reverse();
      if (change === 'cursor') owner.social.messageNextBeforeCursor.conversation = 'mp1.cursor-13';
      if (change === 'reaction') owner.social.reactions.root = [];
      if (change === 'destination') owner.social.activeSessionUlid = 'different';
      if (change === 'thread') owner.social.threadMessages['friend:conversation:root'] = [];
      if (change === 'display') owner.display = { accepted: true, label: 'changed' };
      expect(await pending).toEqual({ accepted: false, reason: 'scope-or-content-changed' });
      expect(owner.acquire).not.toHaveBeenCalled();
    },
  );

  it.each(['missing-open', 'missing-read', 'scope', 'authority', 'conversation', 'media', 'service', 'duplicate'])(
    'refuses %s before issuing any original-owner operation', async change => {
      fixture();
      const open = useSearchStore.getState().openObservation!;
      if (change === 'missing-open') useSearchStore.setState({ openObservation: null });
      if (change === 'missing-read') open.read = null;
      if (change === 'scope') owner.current = false;
      if (change === 'authority') open.resolved!.resource!.authorityNamespace = 'forged';
      if (change === 'conversation') owner.social.conversations = [];
      if (change === 'media') owner.social.messages.conversation[0].attachments = [{ filename: 'file' }];
      if (change === 'service') owner.social.messages.conversation[0].type = 2;
      if (change === 'duplicate') owner.social.messages.conversation.push(owner.social.messages.conversation[0]);
      expect(await observe()).toMatchObject({ accepted: false });
      expect(owner.acquire).not.toHaveBeenCalled();
    },
  );

  it('fails its original byte budget before hashing an oversized window', async () => {
    fixture(); owner.social.messages.conversation[0].content = 'x'.repeat(8 * 1024 * 1024);
    const hash = vi.spyOn(crypto.subtle, 'digest');
    expect(await observe()).toEqual({ accepted: false, reason: 'observation-budget-exceeded' });
    expect(hash).not.toHaveBeenCalled();
  });

  it('binds an equal-text preview to the last original main message ID', async () => {
    fixture(true);
    owner.social.messages.conversation[0].content = '原始后续消息';
    expect(await observe()).toMatchObject({ accepted: true, preview: { id: 'filler' } });
    expect(owner.acquire).not.toHaveBeenCalled();
  });

  it('rejects a cached preview outside the original loaded main window', async () => {
    fixture();
    owner.social.messages.conversation[1].content = 'another loaded message';
    expect(await observe()).toEqual({ accepted: false, reason: 'unbound-conversation-preview' });
    expect(owner.acquire).not.toHaveBeenCalled();
  });
});
