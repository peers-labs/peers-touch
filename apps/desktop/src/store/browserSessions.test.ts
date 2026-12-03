import { beforeEach, describe, expect, it, vi } from 'vitest';

const transport = vi.hoisted(() => ({
  browserStationCreate: vi.fn(), browserStationList: vi.fn(), browserStationReconcile: vi.fn(),
  browserStationUpdate: vi.fn(), browserWorkerList: vi.fn(), browserWorkerCreate: vi.fn(),
  browserWorkerInspect: vi.fn(), browserWorkerOpenTab: vi.fn(), browserWorkerCloseTab: vi.fn(),
  browserWorkerScreencastStop: vi.fn(), browserWorkerNavigate: vi.fn(), browserWorkerRemove: vi.fn(),
}));
const chat = vi.hoisted(() => ({ draftPromotions: {} as Record<string, string> }));
vi.mock('../services/desktop_api', () => transport);
vi.mock('./chat', () => ({ useChatStore: { getState: () => chat } }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
import { useBrowserSessionsStore } from './browserSessions';

const tab = { tabId: 'tab-a', generation: 1, title: 'Example', url: 'https://example.com/' };
const live = { sessionId: 'brows-session', engine: 'chromium', status: 'active', lease: 'agent', tabs: [tab] };
const row = { ...live, conversationId: 'conv-a', status: 'BROWSER_SESSION_STATUS_ACTIVE' };
const draft = 'draft:agent-a:draft-a';
const view = { ...live, conversationId: draft, live: true, status: 'active' as const, lease: 'agent' as const };

describe('browser draft ownership and tab lifecycle', () => {
  beforeEach(() => {
    vi.resetAllMocks();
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
});
