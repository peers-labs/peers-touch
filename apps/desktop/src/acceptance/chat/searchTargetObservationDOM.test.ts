// @vitest-environment jsdom
import * as timeOwner from '../../components/chat/message/chatMessageModel';
import { webcrypto } from 'node:crypto';
import { create } from '@bufbuild/protobuf';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveDrawerAssembly } from '@peers-touch/ui';
import { ChatLeafSurface } from '@peers-touch/ui-composite/chat';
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


function message(id: string, content: string, parent?: string): SocialMessage {
  return { ulid: id, content, senderPtid: 'bob', sessionUlid: 'conversation',
    type: 1, attachments: [], sentAt: { seconds: 1n, nanos: 0 }, threadRootUlid: parent, replyToUlid: parent };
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
  const row = (message: ReturnType<typeof projectDesktopIMMessages>[number], threaded: boolean) =>
    `<div ${threaded ? 'data-thread-message-id' : 'data-message-ulid'}="${message.id}">
      <span data-chat-avatar-ptid="${message.senderPtid}"><span style="background:rgb(1,2,3)">B</span></span>
      <span class="${threaded ? 'sc-thread__time' : 'sc-msg-time'}">${timeOwner.formatChatMessageTime(message.sentAtMs, threaded ? 'thread' : 'main')}</span>
    </div>`;
  const projected = owner.social.getIMMessages('friend', 'conversation');
  document.body.innerHTML = `<div data-pt-conversation-item="conversation">
      <span class="sc-session-row__name-text">Actual Bob</span><span class="sc-session-row__time">time</span>
    </div><div class="sc-sessions" data-chat-conversation-pane="true" data-rail-tab="chats"></div>
    <section class="sc-conversation" data-chat-conversation-pane="conversation">${projected.filter(m => !m.threadRootUlid)
      .map(m => row(m, false)).join('')}</section>${thread ? `<aside data-chat-thread-panel="open" data-chat-thread-root="root">${
      row(projected[0], true)}${row(projected[2], true)}</aside>` : ''}`;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 30 } as DOMRect);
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
  owner.acquire.mockClear();
  owner.display = { accepted: true, label: 'actual' };
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });


describe('real original presentation inside the digest fence (candidate SOURCE_CHECK)', () => {
  it('observes a loaded inline conversation image and its actual backdrop without mutation', async () => {
    fixture();
    const avatar = 'data:image/svg+xml;base64,PHN2Zy8+';
    const project = owner.social.getIMConversations;
    owner.social.getIMConversations = () => project().map(item => ({ ...item, avatar }));
    const conversation = document.querySelector<HTMLElement>('[data-pt-conversation-item]')!;
    conversation.insertAdjacentHTML('afterbegin',
      `<span class="sc-session-avatar"><img src="${avatar}" style="background:rgb(1,2,3)"></span>`);
    const image = conversation.querySelector('img')!;
    Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 128 } });
    const before = document.body.innerHTML, active = document.activeElement;
    const result = await observe();
    expect(result.accepted).toBe(true);
    if (!result.accepted) throw new Error(result.reason);
    expect(result.presentation.conversation.avatar).toEqual({ status: 'acquired', value: avatar });
    expect(result.presentation.conversation.tone).toEqual({
      status: 'acquired', value: getComputedStyle(image).backgroundColor,
    });
    expect(result.conversationDisplay.avatar).toBe(avatar);
    expect(document.body.innerHTML).toBe(before);
    expect(document.activeElement).toBe(active);
    expect(owner.acquire).not.toHaveBeenCalled();
  });

  it('captures actual mounted and thread-root evidence without acquiring or mutating UI', async () => {
    fixture(true); const before = document.body.innerHTML, focused = document.activeElement;
    const result = await observe();
    expect(result.accepted).toBe(true);
    if (!result.accepted) throw new Error(result.reason);
    expect(result.presentation.messages[0].timeEvidence).toMatchObject({
      owner: 'desktop.chatMessageModel.formatChatMessageTime', surface: 'main', sentAtMs: 1000, domState: 'mounted' });
    expect(result.presentation.threadRoot!.timeEvidence.surface).toBe('thread');
    expect(result.presentation.messages[2].timeEvidence.domState).toBe('not-on-surface');
    expect(document.body.innerHTML).toBe(before); expect(document.activeElement).toBe(focused);
    expect(owner.acquire).not.toHaveBeenCalled();
  });
  it.each([800, 1200])('feeds original thread DOM at %spx into the unchanged common replay mapper', async width => {
    // Load the prototype's own compilation boundary at runtime; Desktop's
    // ES2020 typecheck does not compile the Portal's ES2022 source graph.
    const mapperPath = new URL('../../../../../packages/prototypes/shared/ui-system/search/search-replay-chat-common.ts',
      import.meta.url).pathname;
    const { originalMessagingFields } = await import(/* @vite-ignore */ mapperPath);
    fixture(true);
    const pose = resolveDrawerAssembly(width, 300, 1, 1, 800);
    expect(pose.leafDocked).toBe(width === 1200);
    expect(pose.workInteractive).toBe(width === 1200);
    const pane = document.querySelector<HTMLElement>('section')!;
    const conversation = document.querySelector<HTMLElement>('[data-pt-conversation-item]')!;
    const panel = document.querySelector<HTMLElement>('aside')!;
    conversation.dataset.chatConversationUnread = '0';
    conversation.insertAdjacentHTML('afterbegin',
      '<span class="sc-session-avatar"><span style="background:rgb(1,2,3)">B</span></span>');
    const layout = document.createElement('div');
    layout.setAttribute('data-social-chat-layout', 'true');
    Object.assign(layout.dataset, { drawerAssembly: 'shared', chatSidePanelOpen: 'true',
      navigationProgress: '1', leafProgress: '1' });
    layout.innerHTML = `<div class="sc-catalog-guide" data-drawer-catalog="true" inert aria-hidden="true"></div>
      <div data-drawer-work="true" data-visible="true" aria-hidden="false">
        ${renderToStaticMarkup(createElement('div', { className: 'sc-chat-work__body',
          inert: !pose.workInteractive, 'aria-hidden': !pose.workInteractive }))}</div>
      ${renderToStaticMarkup(createElement(ChatLeafSurface, { width: pose.leafWidth,
        offset: pose.leafX, visible: true, interactive: true, docked: pose.leafDocked,
        kind: 'thread', content: null }))}`;
    document.body.append(layout);
    layout.querySelector('[data-drawer-catalog]')!.append(conversation);
    layout.querySelector('.sc-chat-work__body')!.append(pane);
    layout.querySelector('[data-drawer-leaf]')!.append(panel);
    const before = document.body.innerHTML, active = document.activeElement;
    const observed = await observe();
    if (!observed.accepted) throw new Error(observed.reason);
    expect(observed.presentation.inactiveTracks).toMatchObject({
      main: pose.workInteractive ? 'interactive' : 'inert', catalog: 'inert',
    });
    const fields = originalMessagingFields(JSON.parse(JSON.stringify(observed)),
      new Map(owner.social.messages.conversation.map(message => [message.ulid, message.content])));
    expect(fields.conversation.name).toBe('Actual Bob');
    expect(fields.messages.map((message: { id: string }) => message.id)).toEqual(['root', 'filler', 'reply']);
    expect(fields.threads?.root.map((reply: { id: string }) => reply.id)).toEqual(['reply']);
    expect(fields.timeEvidence[0].main.map((time: { domState: string }) => time.domState))
      .toEqual(['mounted', 'mounted', 'not-on-surface']);
    expect(fields.timeEvidence[0].thread?.root.domState).toBe('mounted');
    expect(document.body.innerHTML).toBe(before);
    expect(document.activeElement).toBe(active);
    expect(owner.acquire).not.toHaveBeenCalled();
  });
  it.each(['same-minute-timestamp', 'sender', 'unmount', 'hidden', 'duplicate', 'time-text',
    'time-whitespace', 'time-node', 'pane-owner', 'root-owner', 'foreign-pane', 'foreign-panel',
    'empty-panel-marker', 'invalid-panel-marker', 'closed-panel-marker',
    'loaded-root-timestamp', 'loaded-root-body', 'formatter-evidence'])(
    'rejects real %s drift during a held first digest await', async change => {
      fixture(true);
      const originalDigest = crypto.subtle.digest.bind(crypto.subtle);
      let release!: () => void;
      vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce((algorithm, data) =>
        new Promise<ArrayBuffer>((resolve, reject) => {
          release = () => { originalDigest(algorithm, data).then(resolve, reject); };
        }));
      const pending = observe();
      expect(release).toBeTypeOf('function');
      const pane = document.querySelector<HTMLElement>('section')!, row = pane.firstElementChild as HTMLElement;
      const time = row.querySelector('.sc-msg-time')!;
      if (change === 'same-minute-timestamp') owner.social.messages.conversation[0].sentAt = { seconds: 1n, nanos: 1e6 };
      if (change === 'sender') owner.social.messages.conversation[0].senderPtid = 'foreign';
      if (change === 'unmount') row.remove();
      if (change === 'hidden') row.hidden = true;
      if (change === 'duplicate') pane.append(row.cloneNode(true));
      if (change === 'time-text') time.textContent = 'changed';
      if (change === 'time-whitespace') time.textContent = ` ${time.textContent} `;
      if (change === 'time-node') time.remove();
      if (change === 'pane-owner') pane.dataset.chatConversationPane = 'foreign';
      if (change === 'root-owner') document.querySelector<HTMLElement>('aside')!.dataset.chatThreadRoot = 'foreign';
      if (change === 'foreign-pane') {
        const foreign = pane.cloneNode(true) as HTMLElement;
        foreign.dataset.chatConversationPane = 'foreign'; document.body.append(foreign);
      }
      if (change === 'foreign-panel') {
        const foreign = document.querySelector<HTMLElement>('aside')!.cloneNode(true) as HTMLElement;
        foreign.dataset.chatThreadRoot = 'foreign'; document.body.append(foreign);
      }
      if (['empty-panel-marker', 'invalid-panel-marker', 'closed-panel-marker'].includes(change)) {
        const foreign = document.querySelector<HTMLElement>('aside')!.cloneNode(true) as HTMLElement;
        foreign.dataset.chatThreadRoot = 'foreign';
        foreign.dataset.chatThreadPanel = change === 'empty-panel-marker' ? ''
          : change === 'invalid-panel-marker' ? 'invalid' : 'closed';
        document.body.append(foreign);
      }
      if (change === 'loaded-root-timestamp' || change === 'loaded-root-body') {
        const root = structuredClone(owner.social.messages.conversation[0]);
        if (change === 'loaded-root-timestamp') root.sentAt = { seconds: 1n, nanos: 1e6 };
        else root.content = 'changed';
        owner.social.threadMessages['friend:conversation:root'].unshift(root);
      }
      if (change === 'formatter-evidence') vi.spyOn(timeOwner, 'formatChatMessageTime').mockReturnValue('changed');
      release();
      expect(await pending).toEqual({ accepted: false, reason: 'scope-or-content-changed' });
      expect(owner.acquire).not.toHaveBeenCalled();
    });
  it('uses the renderer selection with a loaded root and preserves complete raw loaded order', async () => {
    fixture(true);
    owner.social.threadMessages['friend:conversation:root'].unshift(
      structuredClone(owner.social.messages.conversation[0]));
    const result = await observe();
    expect(result.accepted).toBe(true);
    if (!result.accepted) throw new Error(result.reason);
    expect(result.thread!.loadedMessageIds).toEqual(['root', 'reply']);
    expect(result.thread!.replySource).toBe('loaded-thread');
    expect(result.thread!.replies.map(message => message.id)).toEqual(['reply']);
    expect(result.presentation.threadRoot!.timeEvidence.sentAtMs).toBe(1000);
    expect(result.presentation.replies!.map(message => message.id)).toEqual(['reply']);
    expect(owner.acquire).not.toHaveBeenCalled();
  });
  it.each(['root-only', 'empty-loaded', 'unloaded'])('retains renderer fallback and truthful %s metadata', async state => {
    fixture(true);
    const key = 'friend:conversation:root';
    if (state === 'root-only') owner.social.threadMessages[key] = [structuredClone(owner.social.messages.conversation[0])];
    if (state === 'empty-loaded') owner.social.threadMessages[key] = [];
    if (state === 'unloaded') delete owner.social.threadMessages[key];
    const result = await observe();
    expect(result.accepted).toBe(true);
    if (!result.accepted) throw new Error(result.reason);
    expect(result.thread!.loadedMessageIds).toEqual(state === 'root-only' ? ['root'] : []);
    expect(result.thread!.replySource).toBe('current-messages');
    expect(result.thread!.window!.loaded).toBe(state !== 'unloaded');
    expect(result.thread!.replies.map(message => message.id)).toEqual(['reply']);
    expect(owner.acquire).not.toHaveBeenCalled();
  });
  it.each(['timestamp', 'body', 'sender', 'unsupported', 'duplicate'])(
    'rejects inconsistent or unsupported raw loaded root %s before hashing', async change => {
      fixture(true);
      const root = structuredClone(owner.social.messages.conversation[0]);
      if (change === 'timestamp') root.sentAt = { seconds: 1n, nanos: 1e6 };
      if (change === 'body') root.content = 'changed';
      if (change === 'sender') root.senderPtid = 'foreign';
      if (change === 'unsupported') root.attachments = [{ filename: 'file' }];
      owner.social.threadMessages['friend:conversation:root'].unshift(root);
      if (change === 'duplicate') owner.social.threadMessages['friend:conversation:root'].push(root);
      const hash = vi.spyOn(crypto.subtle, 'digest');
      const result = await observe();
      if (change === 'duplicate') {
        expect(result).toEqual({ accepted: false, reason: 'unsupported-loaded-window' });
      } else {
        const differingFields = change === 'timestamp' ? ['sentAtMs']
          : change === 'body' ? ['content']
          : change === 'sender' ? ['senderPtid'] : ['attachments'];
        expect(result).toEqual({ accepted: false, reason: 'mixed-loaded-thread', differingFields });
      }
      expect(hash).not.toHaveBeenCalled(); expect(owner.acquire).not.toHaveBeenCalled();
    });
  it.each([false, true])('keeps all 55 rows and 53 absent DOM rows; same-minute drift=%s', async drift => {
    fixture();
    const fillers = Array.from({ length: 53 }, (_, index) =>
      ({ ...structuredClone(owner.social.messages.conversation[1]), ulid: `absent-${index}` }));
    owner.social.messages.conversation.splice(1, 0, ...fillers);
    const expectedIds = owner.social.messages.conversation.map(message => message.ulid);
    const before = document.body.innerHTML, focused = document.activeElement;
    const originalDigest = crypto.subtle.digest.bind(crypto.subtle);
    let release!: () => void;
    vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce((algorithm, data) =>
      new Promise<ArrayBuffer>((resolve, reject) => {
        release = () => { originalDigest(algorithm, data).then(resolve, reject); };
      }));
    const pending = observe();
    if (drift) owner.social.messages.conversation[53].sentAt = { seconds: 1n, nanos: 1e6 };
    release();
    const result = await pending;
    if (drift) expect(result).toEqual({ accepted: false, reason: 'scope-or-content-changed' });
    else {
      if (!result.accepted) throw new Error(result.reason);
      expect(result.messages.map(message => message.id)).toEqual(expectedIds);
      expect(result.presentation.messages).toHaveLength(55);
      const absent = result.presentation.messages.filter(message => message.timeEvidence.domState === 'not-mounted');
      expect(absent).toHaveLength(53);
      for (const message of absent) {
        expect(message.at).toEqual({ status: 'unknown' });
        expect(message.tone).toEqual({ status: 'unknown' });
        expect(message.timeEvidence.domAt).toEqual({ status: 'unknown' });
        expect(message.timeEvidence.resolved).toBe(timeOwner.formatChatMessageTime(1000, 'main'));
      }
    }
    expect(document.body.innerHTML).toBe(before); expect(document.activeElement).toBe(focused);
    expect(owner.acquire).not.toHaveBeenCalled();
  });
  it.each([false, true])('rejects whitespace-only zero DOM, held await=%s', async held => {
    fixture();
    owner.social.messages.conversation[0].sentAt = { seconds: 0n, nanos: 0 };
    const time = document.querySelector<HTMLElement>('section .sc-msg-time')!;
    time.textContent = '';
    const originalDigest = crypto.subtle.digest.bind(crypto.subtle);
    let release!: () => void;
    if (held) vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce((algorithm, data) =>
      new Promise<ArrayBuffer>((resolve, reject) => {
        release = () => { originalDigest(algorithm, data).then(resolve, reject); };
      }));
    if (!held) time.textContent = ' ';
    const pending = observe();
    if (held) { time.textContent = ' '; release(); }
    expect(await pending).toEqual({ accepted: false, reason: held
      ? 'scope-or-content-changed' : 'messaging-presentation:main:root:time-mismatch' });
  });
  it('propagates first observation failure before hashing or snapshot admission', async () => {
    fixture(); document.querySelector<HTMLElement>('section')!.hidden = true;
    const digest = vi.spyOn(crypto.subtle, 'digest');
    expect(await observe()).toEqual({ accepted: false, reason: 'messaging-presentation:conversation-pane:hidden-owner' });
    expect(digest).not.toHaveBeenCalled(); expect(owner.acquire).not.toHaveBeenCalled();
  });
});
