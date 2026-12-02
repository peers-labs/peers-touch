import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from '@bufbuild/protobuf';
import { emptySearchState, useSearchStore } from '../../store/search';
import { searchRowKey, searchService } from '../../services/search';
import { ResourceRefSchema, ResolvedResourceSchema, SearchResponseSchema, SourceReadStateSchema, SourceState } from '../../gen/proto/domain/search/search_pb';

const registered = vi.hoisted(
  () => ({} as Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>),
);
const state = vi.hoisted(() => ({
  authenticated: false,
  sessionEpoch: 1,
  currentUser: null as { actorPtid: string } | null,
  phaseKind: 'accountGate',
  lifecycleState: 'resuming',
  dataReady: true,
  socialActorPtid: 'ptid:alice',
  engineAvailable: true,
  messages: {} as Record<string, Array<{ ulid: string }>>,
  threadMessages: {} as Record<string, Array<{ ulid: string }>>,
}));
const mocks = vi.hoisted(() => ({
  boot: vi.fn(),
  logout: vi.fn(),
  loginWithPassword: vi.fn(),
  completeCurrentSession: vi.fn(),
  installCriticalRuntimes: vi.fn(),
  hydrate: vi.fn(),
  initEncryption: vi.fn(),
  loadMessages: vi.fn(),
  loadThreadMessages: vi.fn(),
  selectSession: vi.fn(),
  selectGroup: vi.fn(),
  setActiveTab: vi.fn(),
  getIMMessages: vi.fn(),
  getIMThreadMessages: vi.fn(),
  sendMessage: vi.fn(),
}));

const testCredential = 'test-credential';

vi.mock('../../kernel/identityRuntime', () => ({
  identityRuntime: {
    boot: mocks.boot,
    logout: mocks.logout,
    loginWithPassword: mocks.loginWithPassword,
    completeCurrentSession: mocks.completeCurrentSession,
    getSnapshot: () => ({
      phase: { kind: state.phaseKind },
      lifecycle: { state: state.lifecycleState, dataReady: state.dataReady },
    }),
  },
}));
vi.mock('../../store/session', () => ({
  useSessionStore: { getState: () => state },
}));
vi.mock('../../store/socialChat', () => ({
  useSocialChatStore: {
    getState: () => ({
      currentUserPtid: state.socialActorPtid,
      hydrate: mocks.hydrate,
      initEncryption: mocks.initEncryption,
      messages: state.messages,
      threadMessages: state.threadMessages,
      reactions: {},
      pinnedMessages: {},
      loadMessages: mocks.loadMessages,
      loadThreadMessages: mocks.loadThreadMessages,
      selectSession: mocks.selectSession,
      selectGroup: mocks.selectGroup,
      setActiveTab: mocks.setActiveTab,
      getIMMessages: mocks.getIMMessages,
      getIMThreadMessages: mocks.getIMThreadMessages,
    }),
  },
  socialThreadKey: (kind: string, conversation: string, root: string) => `${kind}:${conversation}:${root}`,
}));
vi.mock('../../services/appRuntime', () => ({
  installAuthenticatedCriticalRuntimes: mocks.installCriticalRuntimes,
}));
vi.mock('../../messaging/runtime', () => ({ messagingDomainRuntime: {} }));
vi.mock('../../runtimes/chatStorageRuntime', () => ({
  chatStorageProjectionRuntime: {},
}));
vi.mock('../../services/desktop_api', () => ({ api: {} }));
vi.mock('../../services/eventStream', () => ({
  dispatchRealtimeFrameForAcceptance: vi.fn(),
}));
vi.mock('../../services/im-service', () => ({ imServiceV1: { messaging: { sendMessage: mocks.sendMessage } } }));
vi.mock('../../services/socialRealtime', () => ({
  refreshPeerPresence: vi.fn(),
  refreshSocialProjection: vi.fn(),
}));
vi.mock('../../store/relationships', () => ({ useRelationshipsStore: {} }));
vi.mock('../../store/socialProjection', () => ({ messageGroupSeq: vi.fn() }));
vi.mock('../../modules/groupCall', () => ({ groupCallManager: {} }));
vi.mock('../../modules/p2p/callP2p', () => ({ callP2p: {} }));
vi.mock('./nativeBridge', () => ({ nativeAcceptanceBridge: {} }));
vi.mock('../registry', () => ({
  registerAcceptanceHarness: (
    namespace: string,
    methods: Record<string, (...args: unknown[]) => Promise<unknown>>,
  ) => {
    registered[namespace] = methods;
  },
}));

import { installAcceptanceHarness } from './harness';

function chatHarness() {
  const methods = registered.chat;
  if (!methods) throw new Error('Chat harness was not registered');
  return methods;
}

describe('original interaction write receipt', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('window', {});
    state.messages = {};
    state.threadMessages = {};
    mocks.sendMessage.mockResolvedValue({ messageId: 'written-message', admission: 'admitted', state: 'draft' });
    mocks.getIMMessages.mockReturnValue([]);
    mocks.getIMThreadMessages.mockReturnValue([]);
    installAcceptanceHarness();
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['friend', 'group'] as const)('reads the original %s thread for its one write receipt', async kind => {
    const message = {
      id: 'written-message', content: 'original reply', senderPtid: 'ptid:alice',
      replyToUlid: 'original-root', threadRootUlid: 'original-root', readByPtids: [],
    };
    mocks.loadThreadMessages.mockImplementation(async () => {
      state.threadMessages[`${kind}:conversation:original-root`] = [{ ulid: message.id }];
      mocks.getIMThreadMessages.mockReturnValue([message]);
    });
    await expect(chatHarness().sendInteractionMessage({
      kind, conversationId: 'conversation', content: message.content,
      replyToMessageId: 'original-root', threadRootMessageId: 'original-root',
    })).resolves.toMatchObject({
      messageId: message.id, admission: 'admitted',
      projection: {
        messageId: message.id, content: message.content, senderPtid: message.senderPtid,
        conversationId: 'conversation', replyToMessageId: 'original-root', threadRootMessageId: 'original-root',
      },
    });
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
    expect(mocks.loadThreadMessages).toHaveBeenCalledExactlyOnceWith('conversation', 'original-root', kind);
    expect(mocks.getIMThreadMessages).toHaveBeenCalledWith(kind, 'conversation', 'original-root');
  });
  it('keeps a main-message write receipt on the original main projection', async () => {
    state.messages.conversation = [{ ulid: 'written-message' }];
    mocks.getIMMessages.mockReturnValue([{
      id: 'written-message', content: 'original body', senderPtid: 'ptid:alice', readByPtids: [],
    }]);
    await expect(chatHarness().sendInteractionMessage({
      kind: 'friend', conversationId: 'conversation', content: 'original body',
    })).resolves.toMatchObject({ projection: { messageId: 'written-message', content: 'original body' } });
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
    expect(mocks.loadThreadMessages).not.toHaveBeenCalled();
    expect(mocks.getIMThreadMessages).not.toHaveBeenCalled();
  });
  it('propagates a failed original thread read without manufacturing a projection or another write', async () => {
    mocks.loadThreadMessages.mockRejectedValue(new Error('original thread unavailable'));
    await expect(chatHarness().sendInteractionMessage({
      kind: 'friend', conversationId: 'conversation', content: 'original reply',
      replyToMessageId: 'original-root', threadRootMessageId: 'original-root',
    })).rejects.toThrow('original thread unavailable');
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
    expect(mocks.getIMThreadMessages).not.toHaveBeenCalled();
  });
});

describe('Search original-operation observation harness', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {});
    state.authenticated = true;
    state.currentUser = { actorPtid: 'ptid:alice' };
    state.sessionEpoch = 1;
    useSearchStore.setState(emptySearchState());
    installAcceptanceHarness();
  });

  function capturedRead() {
    const resource = create(ResourceRefSchema, {
      kind: 'social-comment', id: 'comment-id', contentRevision: 'revision',
      anchor: { kind: 'comment', id: 'comment-id' },
      parent: { kind: 'social-post', id: 'post-id', contentRevision: 'parent-revision' },
    });
    const source = create(SourceReadStateSchema, {
      sourceId: 'device.social', bindingId: 'original-private', readScope: 'alice',
      sourceRevision: 'owner-revision', policyRevision: 'policy', noStore: true, state: SourceState.READY,
    });
    const read = {
      requestId: 'original-read-uuid', identity: JSON.stringify([1, 'ptid:alice']),
      partition: 'partition', sources: [source], query: 'history', mode: 'submit' as const,
      filter: 'social' as const, locale: 'en', cursor: '', refresh: false,
    };
    const row = {
      requestId: read.requestId, resource, rowKey: 'opaque-row-key', sourceId: source.sourceId,
      stage: 'final' as const,
    };
    useSearchStore.setState({
      open: true, query: 'history', mode: 'submit', contentFilter: 'social',
      displayedQuery: 'history', displayedMode: 'submit', displayedFilter: 'social', status: 'ready',
      response: create(SearchResponseSchema, {
        partition: read.partition, sources: [source], items: [{ resource, sourceId: source.sourceId }],
      }),
      readObservation: { responseRead: read, reads: [read], rows: [row] },
    });
    return { read, row, resource, source };
  }

  it('serializes original metadata without any read or mutation and rejects a mismatched row', async () => {
    const { read, row, resource } = capturedRead();
    const readState = vi.spyOn(searchService, 'readState');
    const submit = vi.spyOn(searchService, 'submit');
    const resolve = vi.spyOn(searchService, 'resolve');
    const before = useSearchStore.getState();
    // An opaque key must match the real row; resource equality alone cannot qualify it.
    await expect(chatHarness().deviceSearchPresentation()).resolves.toMatchObject({
      currentIntent: true, readObservation: { missingRows: [{ sourceId: row.sourceId }] },
    });
    expect(useSearchStore.getState()).toBe(before);
    const key = searchRowKey(resource);
    useSearchStore.setState({ readObservation: {
      responseRead: read, reads: [read], rows: [{ ...row, rowKey: key }],
    } });
    await expect(chatHarness().deviceSearchPresentation()).resolves.toMatchObject({
      identity: read.identity, readObservation: {
        missingRows: [], responseRead: { requestId: read.requestId },
        rows: [{ requestId: read.requestId, resource: { parent: { id: 'post-id', contentRevision: 'parent-revision' } } }],
        reads: [{ sources: [{ noStore: true, state: 'SOURCE_STATE_READY' }] }],
      },
    });
    expect(readState).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });

  it('requires the exact current Open UUID and cannot return another success or old scope', async () => {
    const { read, row, resource, source } = capturedRead();
    const resolve = vi.spyOn(searchService, 'resolve');
    useSearchStore.setState({ openObservation: {
      requestId: 'current-open-uuid', generation: 7, identity: read.identity,
      resource, sourceId: source.sourceId, rowRead: row, read, phase: 'original-target',
      outcome: 'opened', resolved: create(ResolvedResourceSchema, { resource, resolverBinding: source.bindingId }),
      errorCode: null, errorKey: null,
    } });
    await expect(chatHarness().deviceSearchOpenObservation({ requestId: 'old-open-uuid' }))
      .resolves.toEqual({ accepted: false, reason: 'superseded' });
    await expect(chatHarness().deviceSearchOpenObservation({ requestId: 'current-open-uuid' }))
      .resolves.toMatchObject({ accepted: true, observation: { requestId: 'current-open-uuid', outcome: 'opened' } });
    // Closing Search may clear its response; the actual completed Open remains
    // observable, without hashing a nonexistent page or issuing another read.
    useSearchStore.setState({ open: false, response: null, readObservation: null });
    await expect(chatHarness().deviceSearchPresentation({ includeTextDigests: true }))
      .resolves.toMatchObject({ open: false, openRequestId: 'current-open-uuid', page: null });
    state.sessionEpoch = 2;
    await expect(chatHarness().deviceSearchPresentation())
      .resolves.toMatchObject({ openRequestId: null });
    await expect(chatHarness().deviceSearchOpenObservation({ requestId: 'current-open-uuid' }))
      .resolves.toEqual({ accepted: false, reason: 'scope-changed' });
    useSearchStore.setState(emptySearchState());
    await expect(chatHarness().deviceSearchOpenObservation({ requestId: 'current-open-uuid' }))
      .resolves.toEqual({ accepted: false, reason: 'missing' });
    await expect(chatHarness().deviceSearchPresentation({ includeTextDigests: true }))
      .resolves.toMatchObject({ openRequestId: null, page: null });
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe('Chat authentication harness', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('window', {});
    Object.assign(state, {
      authenticated: false,
      currentUser: null,
      phaseKind: 'accountGate',
      lifecycleState: 'resuming',
      dataReady: true,
      socialActorPtid: 'ptid:alice',
      engineAvailable: true,
    });
    mocks.loginWithPassword.mockImplementation(async () => {
      state.authenticated = true;
      state.currentUser = { actorPtid: 'ptid:alice' };
      state.phaseKind = 'authenticatedPendingCompletion';
    });
    mocks.completeCurrentSession.mockImplementation(async () => {
      state.phaseKind = 'authenticated';
      state.lifecycleState = 'ready';
    });
    mocks.initEncryption.mockImplementation(async () => {
      if (!state.engineAvailable) {
        throw new Error('messaging profile engine is not active');
      }
    });
    installAcceptanceHarness();
  });

  it('completes account-gate authentication and returns the actor identity', async () => {
    await expect(chatHarness().loginWithPassword({
      account: 'alice@p.t',
      password: testCredential,
    })).resolves.toEqual({ authenticated: true, actorPtid: 'ptid:alice' });
    expect(mocks.loginWithPassword).toHaveBeenCalledWith(
      'alice@p.t', testCredential,
    );
    expect(mocks.completeCurrentSession).toHaveBeenCalledOnce();
    expect(mocks.logout).not.toHaveBeenCalled();
  });

  it('authenticates a replacement device before Engine recovery and Social hydration', async () => {
    state.socialActorPtid = 'ptid:previous-actor';
    state.engineAvailable = false;

    await expect(chatHarness().loginWithPassword({
      account: 'alice@p.t',
      password: testCredential,
    })).resolves.toEqual({ authenticated: true, actorPtid: 'ptid:alice' });
    expect(mocks.installCriticalRuntimes).toHaveBeenCalledWith('ptid:alice');
    expect(mocks.hydrate).not.toHaveBeenCalled();
    expect(mocks.initEncryption).not.toHaveBeenCalled();
  });

  it('propagates rejected authentication without completing or hydrating a session', async () => {
    mocks.loginWithPassword.mockRejectedValueOnce(new Error('invalid credentials'));

    await expect(chatHarness().loginWithPassword({
      account: 'alice@p.t',
      password: testCredential,
    })).rejects.toThrow('invalid credentials');
    expect(mocks.completeCurrentSession).not.toHaveBeenCalled();
    expect(mocks.hydrate).not.toHaveBeenCalled();
    expect(mocks.initEncryption).not.toHaveBeenCalled();
  });

  it('requires an active Engine when explicit Chat hydration is requested', async () => {
    state.authenticated = true;
    state.currentUser = { actorPtid: 'ptid:alice' };
    state.engineAvailable = false;

    await expect(chatHarness().hydrateActiveActor()).rejects.toThrow(
      'messaging profile engine is not active',
    );
    expect(mocks.hydrate).toHaveBeenCalledWith('ptid:alice');
    expect(mocks.initEncryption).toHaveBeenCalledOnce();
  });
});
