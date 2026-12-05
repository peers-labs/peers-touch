import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  actor: { authenticated: true, currentUser: { actorPtid: 'actor-a' } },
  projection: {
    selectedBindingId: null as string | null,
    detailsByBindingId: {},
    detailLoadingByBindingId: {},
    bindings: [] as string[],
    loadBindings: vi.fn(),
    loadBindingDetail: vi.fn(),
    setActorScope: vi.fn(),
    reset: vi.fn(),
  },
  unsubscribeSession: vi.fn(),
  unsubscribeEvent: vi.fn(),
  unsubscribeForeground: vi.fn(),
}));

vi.mock('../store/channel', () => ({ useChannelStore: { getState: () => fixture.projection } }));
vi.mock('../store/session', () => ({
  useSessionStore: { getState: () => fixture.actor, subscribe: () => fixture.unsubscribeSession },
}));
vi.mock('../kernel/events', () => ({
  EVENT: { REALTIME_RESYNC: 'resync', OAUTH_CONNECTIONS_CHANGED: 'oauth' },
  eventBus: { subscribe: () => fixture.unsubscribeEvent },
}));
vi.mock('../kernel/documentVisibility', () => ({
  isDocumentHidden: () => false,
  onDocumentForeground: () => fixture.unsubscribeForeground,
}));
vi.mock('../utils/logger', () => ({ log: { warn: vi.fn() } }));

import { channelRuntime, refreshChannelProjection } from './channelRuntime';

describe('Channel projection mutation readback', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    fixture.projection.bindings = [];
    fixture.projection.loadBindings.mockResolvedValue(undefined);
    fixture.projection.loadBindingDetail.mockResolvedValue(undefined);
  });

  afterEach(() => {
    channelRuntime.teardown();
    vi.useRealTimers();
  });

  it('reads a confirmed connection after an older background snapshot settles', async () => {
    let finishOldRead!: () => void;
    fixture.projection.loadBindings
      .mockImplementationOnce(() => new Promise<void>((resolve) => {
        finishOldRead = () => {
          fixture.projection.bindings = [];
          resolve();
        };
      }))
      .mockImplementationOnce(async () => {
        fixture.projection.bindings = ['confirmed-binding'];
      });
    channelRuntime.install();
    const confirmed = refreshChannelProjection('provisioning-confirmed');
    finishOldRead();
    await confirmed;
    expect(fixture.projection.bindings).toEqual(['confirmed-binding']);
  });

  it('does not restart projection reads when shutdown retires a pending mutation refresh', async () => {
    let finishOldRead!: () => void;
    fixture.projection.loadBindings.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishOldRead = resolve;
    }));
    channelRuntime.install();
    const pending = refreshChannelProjection('provisioning-confirmed');
    channelRuntime.teardown();
    finishOldRead();
    await pending;
    expect(fixture.projection.loadBindings).toHaveBeenCalledTimes(1);
    expect(fixture.unsubscribeSession).toHaveBeenCalledOnce();
    expect(fixture.unsubscribeEvent).toHaveBeenCalledTimes(2);
    expect(fixture.unsubscribeForeground).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
