import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settingsStore = vi.hoisted(() => ({
  refreshActiveAccount: vi.fn(),
  loadAgents: vi.fn(),
  loadHooks: vi.fn(),
  loadChatPreferences: vi.fn(),
  loadProviderPreferences: vi.fn(),
  resetPersonalization: vi.fn(),
}));

const sessionStore = vi.hoisted(() => ({
  subscribe: vi.fn(),
}));

const i18n = vi.hoisted(() => ({
  applyPersonalizedLanguage: vi.fn().mockResolvedValue(undefined),
  resetPersonalizedLanguage: vi.fn().mockResolvedValue(undefined),
}));

const events = vi.hoisted(() => ({
  handlers: new Map<string, (payload: any) => void>(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
}));
const identity = vi.hoisted(() => ({
  scope: { actorPtid: 'actor-a', stationPeerId: 'station-a', sessionEpoch: 1 } as
    { actorPtid: string; stationPeerId: string; sessionEpoch: number } | null,
}));
vi.mock('../kernel/events/bus', () => ({
  eventBus: {
    subscribe: (key: string, handler: (payload: any) => void) => {
      events.subscribe(key); events.handlers.set(key, handler);
      return () => { events.unsubscribe(key); events.handlers.delete(key); };
    },
  },
}));
vi.mock('./personalization', () => ({
  capturePersonalizationScope: () => identity.scope,
}));
vi.mock('../store/settings', () => ({
  useSettingsStore: {
    getState: () => settingsStore,
  },
}));

vi.mock('../store/session', () => ({
  useSessionStore: sessionStore,
}));

vi.mock('../i18n', () => ({
  applyPersonalizedLanguage: i18n.applyPersonalizedLanguage,
  resetPersonalizedLanguage: i18n.resetPersonalizedLanguage,
}));

import { settingsRuntime } from './settingsRuntime';
import { EVENT } from '../kernel/events/catalog';

describe('settingsRuntime', () => {
  beforeEach(() => {
    settingsRuntime.teardown();
    vi.clearAllMocks();
    vi.useFakeTimers();
    identity.scope = { actorPtid: 'actor-a', stationPeerId: 'station-a', sessionEpoch: 1 };
    settingsStore.refreshActiveAccount.mockResolvedValue(undefined);
    settingsStore.loadAgents.mockResolvedValue(undefined);
    settingsStore.loadHooks.mockResolvedValue(undefined);
    settingsStore.loadChatPreferences.mockResolvedValue(undefined);
    settingsStore.loadProviderPreferences.mockResolvedValue(undefined);
    sessionStore.subscribe.mockReturnValue(() => undefined);
  });
  afterEach(() => {
    settingsRuntime.teardown();
    vi.useRealTimers();
  });

  it('is session scoped so its bootstrap runs per authenticated actor', () => {
    expect(settingsRuntime.scope).toBe('session');
  });

  it('bootstraps actor-scoped projection data and applies the actor language', async () => {
    await settingsRuntime.bootstrap('actor-a');

    expect(settingsStore.refreshActiveAccount).toHaveBeenCalledTimes(1);
    expect(settingsStore.loadAgents).toHaveBeenCalledTimes(1);
    expect(settingsStore.loadHooks).toHaveBeenCalledTimes(1);
    expect(settingsStore.loadChatPreferences).toHaveBeenCalledTimes(1);
    expect(settingsStore.loadProviderPreferences).toHaveBeenCalledTimes(1);
    expect(i18n.applyPersonalizedLanguage).toHaveBeenCalledWith();
  });

  it('does not apply actor language without an identity', async () => {
    await settingsRuntime.bootstrap(null);

    expect(i18n.applyPersonalizedLanguage).not.toHaveBeenCalled();
    expect(settingsStore.loadHooks).not.toHaveBeenCalled();
  });

  it('tears personalization back to defaults on logout / actor switch', () => {
    settingsRuntime.teardown();

    expect(settingsStore.resetPersonalization).toHaveBeenCalledTimes(1);
    expect(i18n.resetPersonalizedLanguage).toHaveBeenCalledTimes(1);
  });

  it('reconciles settings-owned projection data', async () => {
    await settingsRuntime.reconcile?.('test');

    expect(settingsStore.refreshActiveAccount).toHaveBeenCalledTimes(1);
    expect(settingsStore.loadAgents).toHaveBeenCalledTimes(1);
    expect(settingsStore.loadChatPreferences).toHaveBeenCalledTimes(1);
    expect(settingsStore.loadProviderPreferences).toHaveBeenCalledTimes(1);
  });

  it('installs once, consumes only the original Actor/Station events and releases every subscription', () => {
    settingsRuntime.install();
    settingsRuntime.install();
    expect(events.subscribe).toHaveBeenCalledTimes(5);
    const topic = events.handlers.get(EVENT.AGENT_TOPIC_PROJECTION_INVALIDATED)!;
    topic({ actorPtid: 'actor-b', stationPeerId: 'station-a', sessionEpoch: 1 });
    topic({ actorPtid: 'actor-a', stationPeerId: 'station-b', sessionEpoch: 1 });
    topic({ actorPtid: 'actor-a', stationPeerId: 'station-a', sessionEpoch: 2 });
    expect(settingsStore.loadHooks).not.toHaveBeenCalled();
    topic({ actorPtid: 'actor-a', stationPeerId: 'station-a', sessionEpoch: 1 });
    expect(settingsStore.loadHooks).toHaveBeenCalledTimes(1);
    settingsRuntime.teardown();
    expect(events.unsubscribe).toHaveBeenCalledTimes(5);
    expect(events.handlers.size).toBe(0);
  });

  it('refreshes original turnless Hook records only in the active Actor/Station/epoch', () => {
    settingsRuntime.install();
    const hook = events.handlers.get(EVENT.AGENT_HOOK_RUN_INVALIDATED)!;
    const original = { ...identity.scope!, agentId: 'agent-a', runId: 'run-a',
      conversationId: 'conversation-a', sessionId: 'conversation-a' };
    hook({ ...original, actorPtid: 'actor-b' });
    hook({ ...original, stationPeerId: 'station-b' });
    hook({ ...original, sessionEpoch: 2 });
    expect(settingsStore.loadHooks).not.toHaveBeenCalled();
    hook(original);
    expect(settingsStore.loadHooks).toHaveBeenCalledTimes(1);
    expect(settingsStore.loadAgents).not.toHaveBeenCalled();
    identity.scope = { ...identity.scope!, sessionEpoch: 3 };
    hook(original);
    expect(settingsStore.loadHooks).toHaveBeenCalledTimes(1);
  });

  it('recovers dropped Hook events with one timer and retires it on logout', () => {
    settingsRuntime.install();
    settingsRuntime.install();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(60_000);
    expect(settingsStore.loadHooks).toHaveBeenCalledTimes(1);
    expect(settingsStore.loadAgents).not.toHaveBeenCalled();
    identity.scope = null;
    vi.advanceTimersByTime(60_000);
    expect(settingsStore.loadHooks).toHaveBeenCalledTimes(1);
    settingsRuntime.teardown();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(settingsStore.loadHooks).toHaveBeenCalledTimes(1);
    identity.scope = { actorPtid: 'actor-b', stationPeerId: 'station-b', sessionEpoch: 2 };
    settingsRuntime.install();
    vi.advanceTimersByTime(60_000);
    expect(settingsStore.loadHooks).toHaveBeenCalledTimes(2);
  });
});
