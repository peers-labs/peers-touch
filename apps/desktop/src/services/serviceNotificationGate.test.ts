import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  listeners: new Map<string, (event: any) => unknown>(),
  session: { sessionEpoch: 1, stationPeerId: 'station-a' },
  actor: 'actor-a',
  preferences: vi.fn(),
  list: vi.fn(),
  show: vi.fn(),
  open: vi.fn(),
}));
vi.mock('../i18n', () => ({ default: { t: (_key: string, fallback: string) => fallback } }));
vi.mock('../utils/logger', () => ({ log: { info: vi.fn(), warn: vi.fn() } }));
vi.mock('../kernel/events', () => ({
  eventBus: {
    subscribe: (key: string, handler: (event: any) => unknown) => {
      fixture.listeners.set(key, handler);
      return () => fixture.listeners.delete(key);
    },
  },
}));
vi.mock('../store/session', () => ({
  currentAuthenticatedActorPtid: () => fixture.actor,
  useSessionStore: { getState: () => fixture.session },
}));
vi.mock('./desktop_api', () => ({
  api: {
    notificationPreferences: fixture.preferences,
    notificationList: fixture.list,
    nativeNotificationShow: fixture.show,
  },
}));
vi.mock('./openAgentChatSession', () => ({ openExistingAgentConversation: fixture.open }));

import { EVENT } from '../kernel/events/catalog';
import { installServiceNotificationGate, teardownServiceNotificationGate } from './serviceNotificationGate';

function row(id = 'due') {
  return {
    id, recipientPtid: 'actor-a', targetType: 'agent-conversation', targetId: 'conversation-a',
    title: 'Scheduled work', body: 'Continue', metadata: { agent_id: 'agent-a', scheduled_phase: 'due' },
    createdAt: Date.now(), category: 4, type: 4,
  };
}
function deliver(id = 'due', age = 0) {
  return fixture.listeners.get(EVENT.REALTIME_SERVICE_NOTIFICATION)!({
    notificationId: id, recipientActorPtid: 'actor-a', category: 4,
    createdTsUnixMs: Date.now() - age,
  });
}

describe('original scheduled Notification delivery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
    fixture.session = { sessionEpoch: 1, stationPeerId: 'station-a' };
    fixture.actor = 'actor-a';
    fixture.preferences.mockResolvedValue({ preferences: [] });
    fixture.list.mockImplementation(async () => ({ notifications: [row()] }));
    fixture.show.mockResolvedValue(undefined);
    fixture.open.mockResolvedValue(undefined);
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => true });
    installServiceNotificationGate();
  });
  afterEach(() => {
    teardownServiceNotificationGate();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('wakes the running app and opens the exact conversation even if OS delivery fails', async () => {
    fixture.show.mockRejectedValue(new Error('notification permission denied'));
    await deliver();
    await deliver();
    expect(fixture.show).toHaveBeenCalledOnce();
    expect(fixture.show).toHaveBeenCalledWith(expect.objectContaining({
      activateWindow: true, target: 'agent/agent-a/conversation-a',
    }));
    expect(fixture.open).toHaveBeenCalledExactlyOnceWith('agent-a', 'conversation-a');
  });

  it('honors category mute and keeps stale due events in history', async () => {
    fixture.preferences.mockResolvedValue({ preferences: [{ category: 4, pushEnabled: false }] });
    await deliver();
    expect(fixture.show).not.toHaveBeenCalled();
    expect(fixture.open).not.toHaveBeenCalled();
    teardownServiceNotificationGate();
    fixture.preferences.mockResolvedValue({ preferences: [] });
    installServiceNotificationGate();
    await deliver('due', 121_000);
    expect(fixture.show).not.toHaveBeenCalled();
    expect(fixture.open).not.toHaveBeenCalled();
  });

  it('keeps a recent pre-start due event in history after reopening', async () => {
    await deliver('due', 30_000);
    expect(fixture.show).not.toHaveBeenCalled();
    expect(fixture.open).not.toHaveBeenCalled();
  });

  it('rejects a delayed old actor or teardown result before native effects', async () => {
    let resolve!: (value: unknown) => void;
    fixture.preferences.mockImplementation(() => new Promise(done => { resolve = done; }));
    const pending = deliver();
    fixture.session = { sessionEpoch: 2, stationPeerId: 'station-b' };
    fixture.actor = 'actor-b';
    teardownServiceNotificationGate();
    resolve({ preferences: [] });
    await pending;
    expect(fixture.list).not.toHaveBeenCalled();
    expect(fixture.show).not.toHaveBeenCalled();
    expect(fixture.open).not.toHaveBeenCalled();
  });

  it('recovers missed notifications once through the original reconnect event', async () => {
    vi.advanceTimersByTime(1000);
    fixture.listeners.get(EVENT.REALTIME_CONNECTION_STATE)!({ connected: true });
    await vi.runAllTimersAsync();
    expect(fixture.show).toHaveBeenCalledOnce();
    await deliver();
    expect(fixture.show).toHaveBeenCalledOnce();
    expect(fixture.open).toHaveBeenCalledOnce();
  });
});
