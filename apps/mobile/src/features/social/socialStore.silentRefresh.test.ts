import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MobileAuthSession } from '../auth/authSession';
import type { NotificationGateway, SocialGateway } from '../../services/gateways';
import { normalizeFriendRequest } from './socialNormalizers';
import { useSocialStore } from './socialStore';

const session: MobileAuthSession = {
  stationPeerId: 'station-a',
  stationUrl: 'https://station.example',
  sessionId: 'session-a',
  deviceId: 'device-a',
  lifecycleGeneration: 1,
  actorRef: { ptid: 'ptid:alice' },
  authenticatedAt: 1,
};

function emptyGateways() {
  const socialGateway = {
    listFriendRequests: vi.fn(async () => ({
      ok: true,
      data: { requests: [], total: 0 },
    })),
    listBlockedUsers: vi.fn(async () => ({ ok: true, data: [] })),
  } as unknown as SocialGateway;
  const notificationGateway = {
    listNotifications: vi.fn(async () => ({
      ok: true,
      data: { notifications: [], nextCursor: '' },
    })),
    getUnreadCounts: vi.fn(async () => ({ ok: true, data: { total: 0 } })),
  } as unknown as NotificationGateway;
  return { socialGateway, notificationGateway };
}

afterEach(() => {
  useSocialStore.setState(useSocialStore.getInitialState(), true);
});

describe('silent background reconcile', () => {
  it('arms initialLoading only for the first session reconcile and settles it', async () => {
    const { socialGateway, notificationGateway } = emptyGateways();
    useSocialStore.setState({
      authSession: session,
      socialGateway,
      notificationGateway,
    });

    const pending = useSocialStore.getState().reconcile();
    expect(useSocialStore.getState().initialLoading).toBe(true);
    expect(useSocialStore.getState().backgroundRefreshing).toBe(false);

    await pending;

    const state = useSocialStore.getState();
    expect(state.initialLoading).toBe(false);
    expect(state.backgroundRefreshing).toBe(false);
    expect(state.initialReconcileSettled).toBe(true);
    expect(state.lastReconcileAt).not.toBeNull();
  });

  it('keeps initialLoading false on every later (periodic) reconcile and retains data until new data arrives', async () => {
    let resolveRequests!: (value: unknown) => void;
    let deferred = false;
    const socialGateway = {
      listFriendRequests: vi.fn(() => {
        if (!deferred) {
          return Promise.resolve({ ok: true, data: { requests: [], total: 0 } });
        }
        return new Promise((resolve) => {
          resolveRequests = resolve;
        });
      }),
      listBlockedUsers: vi.fn(async () => ({ ok: true, data: [] })),
    } as unknown as SocialGateway;
    const notificationGateway = {
      listNotifications: vi.fn(async () => ({
        ok: true,
        data: { notifications: [], nextCursor: '' },
      })),
      getUnreadCounts: vi.fn(async () => ({ ok: true, data: { total: 0 } })),
    } as unknown as NotificationGateway;

    useSocialStore.setState({
      authSession: session,
      socialGateway,
      notificationGateway,
    });
    await useSocialStore.getState().reconcile();

    // Seed retained data after the initial settle, like a populated page.
    const retainedRequest = normalizeFriendRequest({
      requestId: 'request-keep',
      senderPtid: 'ptid:bob',
      receiverPtid: 'ptid:alice',
      federationId: 'federation',
      status: 2,
    });
    useSocialStore.setState({ friendRequests: [retainedRequest] });

    // The 30s periodic tick routes here through the projection runtime.
    deferred = true;
    const periodic = useSocialStore.getState().reconcile();

    const inFlight = useSocialStore.getState();
    expect(inFlight.initialLoading).toBe(false);
    expect(inFlight.backgroundRefreshing).toBe(true);
    // Old data stays mounted while the fresh response is in flight.
    expect(inFlight.friendRequests.map((request) => request.requestId)).toEqual([
      'request-keep',
    ]);

    resolveRequests({ ok: true, data: { requests: [], total: 0 } });
    await periodic;

    const settled = useSocialStore.getState();
    expect(settled.initialLoading).toBe(false);
    expect(settled.backgroundRefreshing).toBe(false);
    expect(settled.initialReconcileSettled).toBe(true);
  });

  it('does not re-arm initialLoading when a background reconcile fails', async () => {
    const socialGateway = {
      listFriendRequests: vi.fn(async () => {
        throw new Error('network down');
      }),
      listBlockedUsers: vi.fn(async () => ({ ok: true, data: [] })),
    } as unknown as SocialGateway;
    const notificationGateway = {
      listNotifications: vi.fn(async () => ({
        ok: true,
        data: { notifications: [], nextCursor: '' },
      })),
      getUnreadCounts: vi.fn(async () => ({ ok: true, data: { total: 0 } })),
    } as unknown as NotificationGateway;
    useSocialStore.setState({
      authSession: session,
      socialGateway,
      notificationGateway,
    });

    await expect(useSocialStore.getState().reconcile()).resolves.toBeUndefined();
    expect(useSocialStore.getState().initialLoading).toBe(false);
    expect(useSocialStore.getState().initialReconcileSettled).toBe(true);

    await expect(useSocialStore.getState().reconcile()).resolves.toBeUndefined();
    expect(useSocialStore.getState().initialLoading).toBe(false);
    expect(useSocialStore.getState().backgroundRefreshing).toBe(false);
  });
});
