// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const transport = vi.hoisted(() => ({
  browserStationCreate: vi.fn(), browserStationList: vi.fn(), browserStationReconcile: vi.fn(),
  browserStationUpdate: vi.fn(), browserWorkerList: vi.fn(), browserWorkerCreate: vi.fn(),
  browserWorkerInspect: vi.fn(), browserWorkerOpenTab: vi.fn(), browserWorkerCloseTab: vi.fn(),
  browserWorkerScreencastStop: vi.fn(), browserWorkerNavigate: vi.fn(), browserWorkerRemove: vi.fn(),
  browserStationRemove: vi.fn(), browserWorkerControl: vi.fn(),
}));
const chat = vi.hoisted(() => ({ draftPromotions: {} as Record<string, string> }));
const identity = vi.hoisted(() => ({
  currentUser: { actorPtid: 'actor-a' }, stationPeerId: 'station-a', sessionEpoch: 1,
}));
const events = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
vi.mock('../services/desktop_api', () => transport);
vi.mock('./chat', () => ({ useChatStore: { getState: () => chat } }));
vi.mock('./session', () => ({ useSessionStore: { getState: () => identity } }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
import { listen } from '@tauri-apps/api/event';
import { resolveAddressDraft, useBrowserSessionsStore } from './browserSessions';

const tab = { tabId: 'tab-a', generation: 1, title: 'Example', url: 'https://example.com/' };
const live = { sessionId: 'brows-session', engine: 'chromium', status: 'active', lease: 'agent', tabs: [tab] };
const row = { ...live, conversationId: 'conv-a', status: 'BROWSER_SESSION_STATUS_ACTIVE' };
const draft = 'draft:agent-a:draft-a';
const view = { ...live, conversationId: draft, live: true, status: 'active' as const, lease: 'agent' as const };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => { resolve = finish; });
  return { promise, resolve };
}

describe('browser draft ownership and tab lifecycle', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.localStorage.clear();
    identity.currentUser = { actorPtid: 'actor-a' };
    identity.stationPeerId = 'station-a';
    identity.sessionEpoch = 1;
    vi.mocked(listen).mockImplementation(async (name, handler) => {
      events.set(name, handler as (event: { payload: unknown }) => void);
      return () => {};
    });
    chat.draftPromotions = {};
    useBrowserSessionsStore.setState({
      sessionsByConversation: {}, activeSessionByConversation: {}, activeTabByConversation: {},
      addressDraftByTab: {}, closedTabUrlsByConversation: {}, frameByTab: {}, deviceId: 'device-a',
    });
    transport.browserWorkerList.mockResolvedValue([live]);
    transport.browserStationList.mockResolvedValue([]);
    transport.browserStationReconcile.mockResolvedValue([]);
    transport.browserStationCreate.mockResolvedValue(row);
    transport.browserStationUpdate.mockResolvedValue(undefined);
    transport.browserWorkerRemove.mockResolvedValue(undefined);
    transport.browserStationRemove.mockResolvedValue(undefined);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('retains hidden native page failures across tab selection and reconciles only recovered metadata', async () => {
    const hidden = { ...tab, tabId: 'tab-hidden' };
    const nativeLive = { ...live, engine: 'webkit/embedded', tabs: [tab, hidden] };
    transport.browserWorkerList.mockResolvedValue([nativeLive]);
    transport.browserStationList.mockResolvedValue([{ ...row, engine: nativeLive.engine }]);
    await useBrowserSessionsStore.getState().probeHost();
    await useBrowserSessionsStore.getState().initConversation('conv-a', 'device-a');
    const event = events.get('peers-touch://browser-session-event');
    expect(event).toBeTypeOf('function');
    event!({ payload: { sessionId: live.sessionId, kind: 'meta', meta: {
      ...nativeLive, tabs: [tab, { ...hidden, crashed: true, pageError: 'Reload this tab.' }],
    } } });
    expect(useBrowserSessionsStore.getState().activeTabByConversation['conv-a']).toBe(tab.tabId);
    useBrowserSessionsStore.getState().selectTab('conv-a', hidden.tabId);
    expect(useBrowserSessionsStore.getState().sessionsByConversation['conv-a'][0].tabs[1])
      .toMatchObject({ crashed: true, pageError: 'Reload this tab.' });
    event!({ payload: { sessionId: live.sessionId, kind: 'meta', meta: {
      ...nativeLive, tabs: [tab, { ...hidden, crashed: false, pageError: null }],
    } } });
    expect(useBrowserSessionsStore.getState().sessionsByConversation['conv-a'][0].tabs[1])
      .toMatchObject({ crashed: false, pageError: null });
  });

  it('retains the live draft page when Station only has an unbound registration', async () => {
    useBrowserSessionsStore.setState({ sessionsByConversation: { [draft]: [view] } });
    await useBrowserSessionsStore.getState().initConversation(draft, 'device-a');
    expect(useBrowserSessionsStore.getState().sessionsByConversation[draft][0].tabs).toEqual([tab]);
    expect(useBrowserSessionsStore.getState().activeTabByConversation[draft]).toBe(tab.tabId);
    expect(transport.browserStationCreate).not.toHaveBeenCalled();
  });

  it('binds the original page once and retires only its promoted draft keys', async () => {
    chat.draftPromotions[draft] = 'conv-a';
    transport.browserStationList.mockResolvedValue([row]);
    useBrowserSessionsStore.setState({
      sessionsByConversation: { [draft]: [view], 'draft:other': [] },
      activeSessionByConversation: { [draft]: live.sessionId },
      activeTabByConversation: { [draft]: tab.tabId },
    });
    const store = useBrowserSessionsStore.getState();
    await store.initConversation('conv-a', 'device-a');
    await store.initConversation('conv-a', 'device-a');
    expect(transport.browserStationCreate).toHaveBeenCalledTimes(1);
    expect(transport.browserStationCreate).toHaveBeenCalledWith({
      sessionId: live.sessionId, conversationId: 'conv-a', deviceId: 'device-a', engine: 'chromium',
    });
    const state = useBrowserSessionsStore.getState();
    expect(state.sessionsByConversation[draft]).toBeUndefined();
    expect(state.activeSessionByConversation[draft]).toBeUndefined();
    expect(state.activeTabByConversation[draft]).toBeUndefined();
    expect(state.sessionsByConversation['draft:other']).toEqual([]);
    expect(state.activeTabByConversation['conv-a']).toBe(tab.tabId);
  });

  it('keeps the original draft and selection when binding fails', async () => {
    chat.draftPromotions[draft] = 'conv-a';
    transport.browserStationCreate.mockRejectedValue(new Error('ownership denied'));
    useBrowserSessionsStore.setState({
      sessionsByConversation: { [draft]: [view] },
      activeSessionByConversation: { [draft]: live.sessionId },
      activeTabByConversation: { [draft]: tab.tabId },
    });
    await expect(useBrowserSessionsStore.getState().initConversation('conv-a', 'device-a'))
      .rejects.toThrow('ownership denied');
    expect(useBrowserSessionsStore.getState().sessionsByConversation[draft]).toEqual([view]);
  });

  it('preserves draft ownership when the worker inventory is temporarily unavailable', async () => {
    useBrowserSessionsStore.setState({ sessionsByConversation: { [draft]: [view] } });
    transport.browserWorkerList.mockRejectedValueOnce(new Error('worker transport unavailable'));
    await expect(useBrowserSessionsStore.getState().initConversation(draft, 'device-a'))
      .rejects.toThrow('worker transport unavailable');
    expect(useBrowserSessionsStore.getState().sessionsByConversation[draft]).toEqual([view]);
    await useBrowserSessionsStore.getState().initConversation(draft, 'device-a');
    expect(useBrowserSessionsStore.getState().activeTabByConversation[draft]).toBe(tab.tabId);
  });

  it('retains the promoted association when Station readback fails after binding', async () => {
    chat.draftPromotions[draft] = 'conv-a';
    useBrowserSessionsStore.setState({ sessionsByConversation: { [draft]: [view] } });
    transport.browserStationList.mockRejectedValueOnce(new Error('readback unavailable'));
    await expect(useBrowserSessionsStore.getState().initConversation('conv-a', 'device-a'))
      .rejects.toThrow('readback unavailable');
    expect(useBrowserSessionsStore.getState().sessionsByConversation['conv-a'][0].sessionId).toBe(live.sessionId);
    transport.browserStationList.mockResolvedValue([row]);
    await useBrowserSessionsStore.getState().initConversation('conv-a', 'device-a');
    expect(transport.browserStationCreate).toHaveBeenCalledTimes(1);
  });

  it('keeps the registered browser editable when its initial navigation fails', async () => {
    transport.browserWorkerCreate.mockResolvedValue(live);
    transport.browserWorkerNavigate.mockRejectedValue(new Error('navigation failed'));
    await expect(useBrowserSessionsStore.getState().createSession({
      conversationId: draft, deviceId: 'device-a', initialUrl: 'https://unavailable.example/',
    })).rejects.toThrow('navigation failed');
    const state = useBrowserSessionsStore.getState();
    expect(state.sessionsByConversation[draft][0].tabs).toEqual([tab]);
    expect(state.activeTabByConversation[draft]).toBe(tab.tabId);
    expect(transport.browserWorkerRemove).not.toHaveBeenCalled();
  });

  it('closes only the selected tab and reopens its URL in the same live session', async () => {
    const otherTab = { ...tab, tabId: 'tab-other', url: 'https://other.example/' };
    let inventory = [tab, otherTab];
    transport.browserWorkerOpenTab.mockImplementation(async (_session: string, url: string) => {
      const opened = { ...tab, tabId: `tab-${inventory.length}`, url };
      inventory = [...inventory, opened];
      return opened;
    });
    transport.browserWorkerCloseTab.mockImplementation(async (_session: string, id: string) => {
      inventory = inventory.filter(item => item.tabId !== id);
    });
    transport.browserWorkerScreencastStop.mockResolvedValue(undefined);
    transport.browserWorkerInspect.mockImplementation(async () => ({ ...live, tabs: inventory }));
    transport.browserWorkerList.mockImplementation(async () => [{ ...live, tabs: inventory }]);
    useBrowserSessionsStore.setState({
      sessionsByConversation: { [draft]: [{ ...view, tabs: inventory }] },
      activeSessionByConversation: { [draft]: live.sessionId },
      activeTabByConversation: { [draft]: tab.tabId },
    });
    await useBrowserSessionsStore.getState().closeTab(draft, tab.tabId);
    expect(useBrowserSessionsStore.getState().sessionsByConversation[draft][0].tabs).toEqual([otherTab]);
    await useBrowserSessionsStore.getState().reopenTab(draft);
    expect(transport.browserWorkerOpenTab).toHaveBeenLastCalledWith(live.sessionId, tab.url);
    expect(useBrowserSessionsStore.getState().closedTabUrlsByConversation[draft]).toEqual([]);
  });

  it.each(['worker', 'station'] as const)(
    'retires a pending %s creation and cleans its late resources before close completes', async stage => {
      const worker = deferred<typeof live>();
      const registration = deferred<typeof row>();
      transport.browserWorkerCreate.mockImplementation(async sessionId => stage === 'worker'
        ? worker.promise : { ...live, sessionId });
      transport.browserStationCreate.mockReturnValue(registration.promise);
      transport.browserWorkerList.mockResolvedValue([]);
      transport.browserWorkerNavigate.mockResolvedValue(undefined);
      transport.browserWorkerInspect.mockImplementation(async sessionId => ({ ...live, sessionId }));
      useBrowserSessionsStore.setState({ addressDraftByTab: { [draft]: {
        url: '', value: 'https://example.com/',
      } } });
      const store = useBrowserSessionsStore.getState();
      const creation = store.createSession({
        conversationId: draft, deviceId: 'device-a', initialUrl: tab.url,
      });
      const outcome = creation.then(value => ({ value, error: null }), error => ({ value: null, error }));
      await Promise.resolve();
      const closing = store.removeSession(draft);
      const sessionId = transport.browserWorkerCreate.mock.calls[0][0];
      worker.resolve({ ...live, sessionId });
      registration.resolve({ ...row, sessionId });
      const result = await outcome;
      await closing;
      expect(result.error).toBeInstanceOf(Error);
      expect(result.error.message).toBe('browser session creation cancelled');
      expect(transport.browserWorkerRemove).toHaveBeenCalledWith(sessionId);
      if (stage === 'worker') expect(transport.browserStationCreate).not.toHaveBeenCalled();
      else expect(transport.browserStationRemove).toHaveBeenCalledWith(sessionId);
      expect(transport.browserWorkerNavigate).not.toHaveBeenCalled();
      expect(useBrowserSessionsStore.getState().sessionsByConversation[draft] ?? []).toEqual([]);
      expect(useBrowserSessionsStore.getState().activeSessionByConversation[draft] || '').toBe('');
      expect(useBrowserSessionsStore.getState().addressDraftByTab[draft]).toBeUndefined();
    },
  );

  it('preserves the replacement session and selected tab when an old close finishes late', async () => {
    const removed = deferred<void>();
    const replacementTabs = [{ ...tab, tabId: 'replacement-first' }, { ...tab, tabId: 'replacement-selected' }];
    let replacement = { ...live, sessionId: '', tabs: replacementTabs };
    transport.browserWorkerRemove.mockImplementation(id =>
      id === live.sessionId ? removed.promise : Promise.resolve());
    transport.browserWorkerCreate.mockImplementation(async sessionId => {
      replacement = { ...replacement, sessionId };
      return replacement;
    });
    transport.browserWorkerList.mockImplementation(async () => [replacement]);
    useBrowserSessionsStore.setState({
      sessionsByConversation: { [draft]: [view] },
      activeSessionByConversation: { [draft]: live.sessionId },
      activeTabByConversation: { [draft]: tab.tabId },
    });
    const store = useBrowserSessionsStore.getState();
    const closing = store.removeSession(draft);
    await store.createSession({ conversationId: draft, deviceId: 'device-a' });
    store.selectTab(draft, replacementTabs[1].tabId);
    removed.resolve();
    await closing;
    expect(useBrowserSessionsStore.getState().activeSessionByConversation[draft]).toBe(replacement.sessionId);
    expect(useBrowserSessionsStore.getState().activeTabByConversation[draft]).toBe(replacementTabs[1].tabId);
    expect(transport.browserWorkerRemove).not.toHaveBeenCalledWith(replacement.sessionId);
  });

  it('does not rehydrate a closed session from inventory read before its retirement', async () => {
    const inventory = deferred<typeof live[]>();
    transport.browserWorkerList.mockReturnValueOnce(inventory.promise).mockResolvedValue([]);
    transport.browserStationList.mockResolvedValueOnce([row]).mockResolvedValue([]);
    useBrowserSessionsStore.setState({
      sessionsByConversation: { 'conv-a': [{ ...view, conversationId: 'conv-a' }] },
      activeSessionByConversation: { 'conv-a': live.sessionId },
      activeTabByConversation: { 'conv-a': tab.tabId },
    });
    const store = useBrowserSessionsStore.getState();
    const reconciliation = store.initConversation('conv-a', 'device-a');
    await store.removeSession('conv-a');
    inventory.resolve([live]);
    await reconciliation;
    expect(useBrowserSessionsStore.getState().activeSessionByConversation['conv-a'] || '').toBe('');
    expect(useBrowserSessionsStore.getState().sessionsByConversation['conv-a'] ?? []).toEqual([]);
  });

  it('cleans a published creation only once when closed during initial navigation', async () => {
    const started = deferred<void>();
    const navigation = deferred<void>();
    transport.browserWorkerCreate.mockImplementation(async sessionId => ({ ...live, sessionId }));
    transport.browserWorkerNavigate.mockImplementation(() => {
      started.resolve();
      return navigation.promise;
    });
    transport.browserWorkerList.mockResolvedValue([]);
    const store = useBrowserSessionsStore.getState();
    const creation = store.createSession({ conversationId: draft, deviceId: 'device-a', initialUrl: tab.url });
    const outcome = creation.then(() => null, error => error);
    await started.promise;
    const closing = store.removeSession(draft);
    navigation.resolve();
    expect((await outcome).message).toBe('browser session creation cancelled');
    await closing;
    expect(transport.browserWorkerRemove).toHaveBeenCalledTimes(1);
    expect(transport.browserStationRemove).toHaveBeenCalledTimes(1);
    expect(useBrowserSessionsStore.getState().sessionsByConversation[draft] ?? []).toEqual([]);
  });

  it('reports failed cleanup to both the retired creation and its closing caller', async () => {
    const worker = deferred<typeof live>();
    const failure = new Error('worker close failed');
    transport.browserWorkerCreate.mockReturnValue(worker.promise);
    transport.browserWorkerRemove.mockRejectedValue(failure);
    const store = useBrowserSessionsStore.getState();
    const creation = store.createSession({ conversationId: draft, deviceId: 'device-a' });
    const creationOutcome = creation.then(() => null, error => error);
    const closing = store.removeSession(draft);
    const closeOutcome = closing.then(() => null, error => error);
    worker.resolve({ ...live, sessionId: transport.browserWorkerCreate.mock.calls[0][0] });
    const creationError = await creationOutcome;
    const closeError = await closeOutcome;
    expect(creationError.code).toBe('BROWSER_SESSION_CLEANUP_FAILED');
    expect(creationError.failures).toContain(failure);
    expect(closeError.code).toBe('BROWSER_SESSION_CLEANUP_FAILED');
    expect(closeError.failures).toContain(creationError);
  });

  it('retains the original takeover version after Station commits but worker receipt is lost', async () => {
    const handoff = {
      requestId: 'question-a', turnId: 'turn-a', attemptId: 'attempt-a',
      tabId: tab.tabId, origin: 'https://example.com', state: 'waiting' as const,
    };
    const worker = { ...live, leaseVersion: 0, handoffRequestId: handoff.requestId };
    const waiting = { ...row, leaseVersion: 0, handoff,
      lease: 'BROWSER_CONTROL_LEASE_AGENT' };
    transport.browserWorkerList.mockResolvedValue([worker]);
    transport.browserStationList.mockResolvedValue([waiting]);
    await useBrowserSessionsStore.getState().initConversation('conv-a', 'device-a');
    transport.browserWorkerControl.mockImplementationOnce(async () => {
      transport.browserStationList.mockResolvedValue([{ ...waiting, leaseVersion: 1,
        lease: 'BROWSER_CONTROL_LEASE_HUMAN', handoff: { ...handoff, state: 'human' },
      }]);
      throw new Error('committed response lost before worker confirmation');
    });
    await expect(useBrowserSessionsStore.getState().changeControl('conv-a', handoff.requestId, 'takeover'))
      .rejects.toThrow('committed response lost');
    // Reentry sees Station version one but the worker remains version zero.
    // Exact recovery must retain the originally authorized expected version.
    await useBrowserSessionsStore.getState().initConversation('conv-a', 'device-a');
    transport.browserWorkerControl.mockRejectedValueOnce(new Error('recovery probe'));
    await useBrowserSessionsStore.getState().changeControl('conv-a', handoff.requestId, 'takeover')
      .catch(() => undefined);
    expect(transport.browserWorkerControl).toHaveBeenCalledTimes(2);
    expect(transport.browserWorkerControl.mock.calls[1][0].expectedLeaseVersion).toBe(0);
    expect(transport.browserWorkerControl.mock.calls[1][0]).toMatchObject({
      sessionId: live.sessionId, conversationId: 'conv-a',
      requestId: handoff.requestId, tabId: tab.tabId, action: 'takeover',
      expectedLeaseVersion: 0,
    });
  });

  it('recovers replacement from the old source with both original clocks after the handoff moves', async () => {
    const handoff = {
      requestId: 'question-replace', turnId: 'turn-a', attemptId: 'attempt-a',
      tabId: tab.tabId, origin: 'https://example.com', state: 'waiting' as const,
    };
    const replacementTab = { ...tab, tabId: 'replacement-tab' };
    const replacementWorker = { ...live, sessionId: 'brows-replacement', tabs: [replacementTab],
      leaseVersion: 9, handoffRequestId: '' };
    const source = { ...row, leaseVersion: 2, handoff, lease: 'BROWSER_CONTROL_LEASE_AGENT' };
    const target = { ...row, sessionId: replacementWorker.sessionId, tabs: [replacementTab],
      leaseVersion: 9, lease: 'BROWSER_CONTROL_LEASE_AGENT' };
    transport.browserWorkerList.mockResolvedValue([{ ...live, leaseVersion: 2 }, replacementWorker]);
    transport.browserStationList.mockResolvedValue([source, target]);
    await useBrowserSessionsStore.getState().initConversation('conv-a', 'device-a');
    transport.browserWorkerControl.mockImplementationOnce(async () => {
      transport.browserStationList.mockResolvedValue([
        { ...source, handoff: undefined },
        { ...target, leaseVersion: 10, lease: 'BROWSER_CONTROL_LEASE_HUMAN',
          handoff: { ...handoff, tabId: replacementTab.tabId, state: 'human' } },
      ]);
      throw new Error('replacement committed, response lost');
    });
    const replacement = { sessionId: replacementWorker.sessionId, tabId: replacementTab.tabId };
    await expect(useBrowserSessionsStore.getState().changeControl('conv-a', handoff.requestId, 'replace', replacement))
      .rejects.toThrow('response lost');
    await useBrowserSessionsStore.getState().initConversation('conv-a', 'device-a');
    transport.browserWorkerControl.mockRejectedValueOnce(new Error('exact recovery probe'));
    await useBrowserSessionsStore.getState().changeControl('conv-a', handoff.requestId, 'replace', replacement)
      .catch(() => undefined);
    expect(transport.browserWorkerControl).toHaveBeenCalledTimes(2);
    for (const [input] of transport.browserWorkerControl.mock.calls) expect(input).toMatchObject({
      sessionId: live.sessionId, conversationId: 'conv-a', requestId: handoff.requestId,
      tabId: replacementTab.tabId, action: 'replace', expectedLeaseVersion: 2,
      replacementSessionId: replacementWorker.sessionId, replacementExpectedLeaseVersion: 9,
    });
  });

  it('refuses the first transfer when its exact intent cannot be durably written', async () => {
    const handoff = {
      requestId: 'question-quota', turnId: 'turn-a', attemptId: 'attempt-a',
      tabId: tab.tabId, origin: 'https://example.com', state: 'waiting' as const,
    };
    useBrowserSessionsStore.setState({ sessionsByConversation: { 'conv-a': [{
      ...view, conversationId: 'conv-a', handoff, leaseVersion: 0,
    }] } });
    transport.browserWorkerControl.mockResolvedValue({ ...live, leaseVersion: 1,
      lease: 'human', handoffRequestId: handoff.requestId });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage quota unavailable'); });
    await expect(useBrowserSessionsStore.getState().changeControl('conv-a', handoff.requestId, 'takeover'))
      .rejects.toThrow('storage');
    expect(transport.browserWorkerControl).not.toHaveBeenCalled();
  });

  it('restores the original replacement intent after renderer restart and epoch renewal', async () => {
    const handoff = {
      requestId: 'question-restart', turnId: 'turn-a', attemptId: 'attempt-a',
      tabId: tab.tabId, origin: 'https://example.com', state: 'waiting' as const,
    };
    const replacementTab = { ...tab, tabId: 'restart-target-tab' };
    const replacementWorker = {
      ...live, sessionId: 'brows-restart-target', tabs: [replacementTab], leaseVersion: 9,
    };
    const source = {
      ...row, leaseVersion: 2, handoff, lease: 'BROWSER_CONTROL_LEASE_AGENT',
    };
    const target = {
      ...row, sessionId: replacementWorker.sessionId, tabs: [replacementTab],
      leaseVersion: 9, lease: 'BROWSER_CONTROL_LEASE_AGENT',
    };
    transport.browserWorkerList.mockResolvedValue([{ ...live, leaseVersion: 2 }, replacementWorker]);
    transport.browserStationList.mockResolvedValue([source, target]);
    await useBrowserSessionsStore.getState().initConversation('conv-a', 'device-a');
    transport.browserWorkerControl.mockImplementationOnce(async () => {
      transport.browserStationList.mockResolvedValue([
        { ...source, handoff: undefined },
        { ...target, leaseVersion: 10, lease: 'BROWSER_CONTROL_LEASE_HUMAN',
          handoff: { ...handoff, tabId: replacementTab.tabId, state: 'human' } },
      ]);
      throw new Error('replacement committed before renderer restart');
    });
    const replacement = { sessionId: replacementWorker.sessionId, tabId: replacementTab.tabId };
    await expect(useBrowserSessionsStore.getState().changeControl(
      'conv-a', handoff.requestId, 'replace', replacement,
    )).rejects.toThrow('renderer restart');

    // A new module has no volatile recovery map; the renewed epoch must not
    // change the persisted actor/Station/device/request identity.
    vi.resetModules();
    identity.sessionEpoch += 1;
    const { useBrowserSessionsStore: restored } = await import('./browserSessions');
    await restored.getState().initConversation('conv-a', 'device-a');
    transport.browserWorkerControl.mockRejectedValueOnce(new Error('restart recovery probe'));
    await restored.getState().changeControl('conv-a', handoff.requestId, 'replace', replacement)
      .catch(() => undefined);
    expect(transport.browserWorkerControl).toHaveBeenCalledTimes(2);
    expect(transport.browserWorkerControl.mock.calls[1][0]).toMatchObject({
      sessionId: live.sessionId, conversationId: 'conv-a', requestId: handoff.requestId,
      action: 'replace', tabId: replacementTab.tabId, expectedLeaseVersion: 2,
      replacementSessionId: replacementWorker.sessionId, replacementExpectedLeaseVersion: 9,
    });
  });

  it('fences a late worker result after epoch renewal for the same actor and Station', async () => {
    const handoff = {
      requestId: 'question-epoch', turnId: 'turn-a', attemptId: 'attempt-a',
      tabId: tab.tabId, origin: 'https://example.com', state: 'waiting' as const,
    };
    useBrowserSessionsStore.setState({ sessionsByConversation: { 'conv-a': [{
      ...view, conversationId: 'conv-a', handoff, leaseVersion: 0,
    }] } });
    const response = deferred<typeof live & { leaseVersion: number; handoffRequestId: string }>();
    transport.browserWorkerControl.mockReturnValue(response.promise);
    const transfer = useBrowserSessionsStore.getState().changeControl(
      'conv-a', handoff.requestId, 'takeover',
    ).catch(() => undefined);
    await vi.waitFor(() => expect(transport.browserWorkerControl).toHaveBeenCalledTimes(1));
    identity.sessionEpoch += 1;
    useBrowserSessionsStore.setState({
      sessionsByConversation: {}, activeSessionByConversation: {}, activeTabByConversation: {},
    });
    response.resolve({
      ...live, leaseVersion: 1, lease: 'human', handoffRequestId: handoff.requestId,
    });
    await transfer;
    expect(transport.browserStationList).not.toHaveBeenCalled();
    expect(useBrowserSessionsStore.getState().sessionsByConversation['conv-a']).toBeUndefined();
    expect(useBrowserSessionsStore.getState().activeSessionByConversation['conv-a']).toBeUndefined();
  });

  it('does not publish an old worker result into a replacement actor and Station', async () => {
    const handoff = {
      requestId: 'question-identity', turnId: 'turn-a', attemptId: 'attempt-a',
      tabId: tab.tabId, origin: 'https://example.com', state: 'waiting' as const,
    };
    useBrowserSessionsStore.setState({ sessionsByConversation: { 'conv-a': [{
      ...view, conversationId: 'conv-a', handoff, leaseVersion: 0,
    }] } });
    const response = deferred<typeof live & { leaseVersion: number; handoffRequestId: string }>();
    transport.browserWorkerControl.mockReturnValue(response.promise);
    const transfer = useBrowserSessionsStore.getState().changeControl('conv-a', handoff.requestId, 'takeover');
    const outcome = transfer.catch(() => undefined);
    await vi.waitFor(() => expect(transport.browserWorkerControl).toHaveBeenCalledTimes(1));
    identity.currentUser = { actorPtid: 'actor-b' };
    identity.stationPeerId = 'station-b';
    identity.sessionEpoch = 2;
    useBrowserSessionsStore.setState({
      sessionsByConversation: {}, activeSessionByConversation: {}, activeTabByConversation: {},
    });
    response.resolve({ ...live, leaseVersion: 1, lease: 'human', handoffRequestId: handoff.requestId });
    await outcome;
    expect(useBrowserSessionsStore.getState().sessionsByConversation['conv-a']).toBeUndefined();
    expect(useBrowserSessionsStore.getState().activeSessionByConversation['conv-a']).toBeUndefined();
    expect(transport.browserStationList).not.toHaveBeenCalled();
  });
});

describe('resolveAddressDraft', () => {
  const typed = { url: '', value: 'example.com' };

  it('keeps the start-form draft before a tab exists', () => {
    expect(resolveAddressDraft({
      conversationId: 'conv-a', drafts: { 'conv-a': typed },
    })).toBe('example.com');
  });

  it('does not clear the draft when createSession publishes an about:blank tab', () => {
    // The draft still lives under the conversation key; the new tab key is empty.
    expect(resolveAddressDraft({
      tabId: 'tab-new', conversationId: 'conv-a', tabUrl: 'about:blank',
      drafts: { 'conv-a': typed },
    })).toBe('example.com');
  });

  it('shows the canonical tab URL once navigation commits', () => {
    expect(resolveAddressDraft({
      tabId: 'tab-new', conversationId: 'conv-a', tabUrl: 'https://example.com/',
      drafts: { 'conv-a': typed },
    })).toBe('https://example.com/');
  });

  it('prefers the tab-keyed draft while editing an existing tab', () => {
    expect(resolveAddressDraft({
      tabId: 'tab-a', conversationId: 'conv-a', tabUrl: 'https://old.example/',
      drafts: { 'tab-a': { url: 'https://old.example/', value: 'https://new.example' } },
    })).toBe('https://new.example');
  });

  it('falls back to the live tab URL when no draft exists', () => {
    expect(resolveAddressDraft({
      tabId: 'tab-a', conversationId: 'conv-a', tabUrl: 'https://example.com/', drafts: {},
    })).toBe('https://example.com/');
    expect(resolveAddressDraft({
      conversationId: 'conv-a', tabUrl: 'about:blank', drafts: {},
    })).toBe('');
  });
});
