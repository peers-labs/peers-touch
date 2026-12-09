import { beforeEach, describe, expect, it, vi } from 'vitest';

const transport = vi.hoisted(() => ({
  browserStationCreate: vi.fn(), browserStationList: vi.fn(), browserStationReconcile: vi.fn(),
  browserStationUpdate: vi.fn(), browserWorkerList: vi.fn(), browserWorkerCreate: vi.fn(),
  browserWorkerInspect: vi.fn(), browserWorkerOpenTab: vi.fn(), browserWorkerCloseTab: vi.fn(),
  browserWorkerScreencastStop: vi.fn(), browserWorkerNavigate: vi.fn(), browserWorkerRemove: vi.fn(),
  browserStationRemove: vi.fn(),
}));
const chat = vi.hoisted(() => ({ draftPromotions: {} as Record<string, string> }));
const events = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
vi.mock('../services/desktop_api', () => transport);
vi.mock('./chat', () => ({ useChatStore: { getState: () => chat } }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
import { listen } from '@tauri-apps/api/event';
import { useBrowserSessionsStore } from './browserSessions';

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
});
