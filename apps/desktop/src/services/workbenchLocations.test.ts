import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  key: 'topic-1' as string | null, epoch: 1,
  device: vi.fn(), init: vi.fn(), create: vi.fn(), openTab: vi.fn(),
  openTool: vi.fn(), openFile: vi.fn(), presentError: vi.fn(),
  sessions: [] as { sessionId: string; live: boolean; status: string }[],
  active: 'browser-1',
}));
vi.mock('../i18n', () => ({ default: { t: (key: string) => key } }));
vi.mock('../store/chat', () => ({ useChatStore: { getState: () => ({ currentSessionKey: state.key }) } }));
vi.mock('../store/session', () => ({ useSessionStore: { getState: () => ({ sessionEpoch: state.epoch }) } }));
vi.mock('../store/workbenchTabs', () => ({ useWorkbenchTabsStore: { getState: () => ({ openTool: state.openTool }) } }));
vi.mock('../store/workspaceFs', () => ({ useWorkspaceFsStore: { getState: () => ({ openToolLocation: state.openFile }) } }));
vi.mock('../store/browserSessions', () => ({
  resolveBrowserDeviceId: state.device,
  useBrowserSessionsStore: { getState: () => ({
    initConversation: state.init, createSession: state.create, openTab: state.openTab,
    sessionsByConversation: { 'topic-1': state.sessions },
    activeSessionByConversation: { 'topic-1': state.active },
  }) },
}));
vi.mock('./errorPresenter', () => ({
  presentError: state.presentError, errorMessage: (cause: Error) => cause.message,
}));
import { openAgentBrowserLocation, openToolFileLocation } from './workbenchLocations';

beforeEach(() => {
  vi.resetAllMocks();
  state.key = 'topic-1'; state.epoch = 1; state.sessions = []; state.active = 'browser-1';
  state.device.mockResolvedValue('device-1');
});

describe('right workbench location lifecycle', () => {
  it('opens the File tab only after the authorized current file finishes reading', async () => {
    let finish!: () => void;
    state.openFile.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    const opening = openToolFileLocation('call-1', 'summary.md');
    expect(state.openFile).toHaveBeenCalledWith('call-1', 'summary.md', 'file');
    expect(state.openTool).not.toHaveBeenCalled();
    finish();
    await opening;
    expect(state.openTool).toHaveBeenCalledWith('file');
  });
  it('shows a file authority failure without opening stale content', async () => {
    state.openFile.mockRejectedValue(new Error('locationUnavailable'));
    await openToolFileLocation('call-1', 'summary.md');
    expect(state.openTool).not.toHaveBeenCalled();
    expect(state.presentError).toHaveBeenCalledWith(new Error('locationUnavailable'));
  });
  it.each(['Topic', 'account'] as const)(
    'ignores late file success after switching the %s', async owner => {
      let finish!: () => void;
      state.openFile.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
      const opening = openToolFileLocation('call-1', 'summary.md');
      if (owner === 'Topic') state.key = 'topic-2';
      else state.epoch++;
      finish();
      await opening;
      expect(state.openTool).not.toHaveBeenCalled();
      expect(state.presentError).not.toHaveBeenCalled();
    },
  );
  it.each(['Topic', 'account'] as const)(
    'ignores late file failure after switching the %s', async owner => {
      let fail!: (reason: Error) => void;
      state.openFile.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
      const opening = openToolFileLocation('call-1', 'summary.md');
      if (owner === 'Topic') state.key = 'topic-2';
      else state.epoch++;
      fail(new Error('old location failure'));
      await opening;
      expect(state.openTool).not.toHaveBeenCalled();
      expect(state.presentError).not.toHaveBeenCalled();
    },
  );

  it.each([
    { sessionId: 'browser-1', live: false, status: 'active' },
    { sessionId: 'browser-1', live: true, status: 'closed' },
    { sessionId: 'another-browser', live: true, status: 'active' },
  ])('creates a current browser when the selected session is unavailable: %j', async session => {
    state.sessions = [session];
    await openAgentBrowserLocation('https://example.org/reference');
    expect(state.init).toHaveBeenCalledWith('topic-1', 'device-1');
    expect(state.create).toHaveBeenCalledWith({
      conversationId: 'topic-1', deviceId: 'device-1', initialUrl: 'https://example.org/reference',
    });
    expect(state.openTab).not.toHaveBeenCalled();
    expect(state.openTool).toHaveBeenCalledWith('browser');
  });
  it('opens a tab in the real active session and shows the board after navigation', async () => {
    state.sessions = [{ sessionId: 'browser-1', live: true, status: 'active' }];
    let finish!: () => void;
    state.openTab.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    const opening = openAgentBrowserLocation('https://example.org/reference');
    await vi.waitFor(() => expect(state.openTab).toHaveBeenCalledWith('topic-1', 'https://example.org/reference'));
    expect(state.openTool).not.toHaveBeenCalled();
    finish();
    await opening;
    expect(state.create).not.toHaveBeenCalled();
    expect(state.openTool).toHaveBeenCalledWith('browser');
  });
  it.each(['device', 'inventory', 'navigation'] as const)(
    'ignores late %s completion after switching the Topic or account', async phase => {
      let finish!: () => void;
      const paused = new Promise<void>(resolve => { finish = resolve; });
      if (phase === 'device') state.device.mockReturnValue(paused.then(() => 'device-1'));
      if (phase === 'inventory') state.init.mockReturnValue(paused);
      if (phase === 'navigation') state.create.mockReturnValue(paused);
      const opening = openAgentBrowserLocation('https://example.org');
      await vi.waitFor(() => expect(phase === 'device' ? state.device
        : phase === 'inventory' ? state.init : state.create).toHaveBeenCalledOnce());
      state.key = 'topic-2'; state.epoch++;
      finish();
      await opening;
      if (phase === 'device') expect(state.init).not.toHaveBeenCalled();
      if (phase !== 'navigation') expect(state.create).not.toHaveBeenCalled();
      expect(state.openTool).not.toHaveBeenCalled();
      expect(state.presentError).not.toHaveBeenCalled();
    },
  );
  it('opens the current browser error surface when navigation fails', async () => {
    state.create.mockRejectedValue(new Error('browser unavailable'));
    await openAgentBrowserLocation('https://example.org');
    expect(state.openTool).toHaveBeenCalledWith('browser');
    expect(state.presentError).toHaveBeenCalledWith(new Error('browser unavailable'));
  });
  it('ignores an old navigation failure after a Topic switch', async () => {
    let fail!: (reason: Error) => void;
    state.create.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    const opening = openAgentBrowserLocation('https://example.org');
    await vi.waitFor(() => expect(state.create).toHaveBeenCalledOnce());
    state.key = 'topic-2';
    fail(new Error('old failure'));
    await opening;
    expect(state.openTool).not.toHaveBeenCalled();
    expect(state.presentError).not.toHaveBeenCalled();
  });
  it.each(['', 'javascript:alert(1)', 'file:///secret', 'about:blank'])(
    'does not navigate a non-web location: %s', async address => {
      await openAgentBrowserLocation(address);
      expect(state.device).not.toHaveBeenCalled();
    },
  );
  it('requires a current Topic before creating a browser', async () => {
    state.key = null;
    await openAgentBrowserLocation('https://example.org');
    expect(state.device).not.toHaveBeenCalled();
  });
});
