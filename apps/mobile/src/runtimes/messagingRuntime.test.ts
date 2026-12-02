import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ports = vi.hoisted(() => {
  const session = {
    stationPeerId: 'station-a',
    stationUrl: 'https://station.example',
    sessionId: 'session-a',
    deviceId: 'device-a',
    lifecycleGeneration: 1,
    actorRef: { ptid: 'ptid:alice' },
    authenticatedAt: 1,
  };
  const social = {
    authSession: session,
    sessions: [{ ulid: 'direct-a' }, { ulid: 'direct-b' }],
    messagingConversations: [
      { conversationId: 'direct-a', kind: 1 },
      { conversationId: 'direct-b', kind: 1 },
      { conversationId: 'group-a', kind: 2 },
      { conversationId: 'group-b', kind: 2 },
    ],
    messages: {} as Record<string, never[]>,
    activeSessionUlid: null as string | null,
    refreshSessions: vi.fn(async () => undefined),
    refreshConversationSettings: vi.fn(async () => undefined),
    refreshGroupCommandOutcomes: vi.fn(async () => undefined),
    loadMessages: vi.fn(async (_id: string) => undefined),
  };
  const readinessReady = vi.fn();
  const readinessFail = vi.fn();
  return {
    session, social,
    authSession: session,
    accessGranted: true,
    events: new Map<string, (event: { payload: unknown }) => void>(),
    unlisten: vi.fn(),
    unsubscribe: vi.fn(),
    list: vi.fn(async () => [
      { conversationId: 'direct-a', kind: 1 },
      { conversationId: 'direct-b', kind: 1 },
      { conversationId: 'group-a', kind: 2 },
      { conversationId: 'group-b', kind: 2 },
    ]),
    reconcile: vi.fn(async () => ({})),
    deactivate: vi.fn(async () => undefined),
    activate: vi.fn(async () => ({
      profileId: 'profile-a', deviceId: 'device-a',
      activationGeneration: 1, laneSequence: 0,
    })),
    recoveryPreflight: vi.fn(async () => ({ recoveryAvailable: true })),
    recoverIdentity: vi.fn(async () => ({
      profileId: 'profile-a', deviceId: 'device-a',
      activationGeneration: 2, laneSequence: 0,
    })),
    readinessReady,
    readinessFail,
    beginReadinessUpdate: vi.fn(() => ({
      isCurrent: () => true,
      waitForDependencies: async () => true,
      ready: readinessReady,
      fail: readinessFail,
    })),
  };
});

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, callback: (event: { payload: unknown }) => void) => {
    ports.events.set(name, callback);
    return ports.unlisten;
  }),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock('../features/auth/authSession', () => ({ isAccessGranted: () => ports.accessGranted }));
vi.mock('../features/auth/authStore', () => ({
  useAuthStore: {
    getState: () => ({ session: ports.authSession, accessDecision: {} }),
    subscribe: () => ports.unsubscribe,
  },
}));
vi.mock('../features/social/socialStore', () => ({
  useSocialStore: { getState: () => ports.social },
}));
vi.mock('../services/mobileCommands', () => ({
  messagingActivate: ports.activate,
  messagingDeactivate: ports.deactivate,
  messagingListConversations: ports.list,
  messagingReconcile: ports.reconcile,
  messagingRecoveryPreflight: ports.recoveryPreflight,
  messagingRecoverIdentity: ports.recoverIdentity,
}));

import {
  createMessagingRuntimeDescriptor,
  currentMessagingProjectionScope,
  MOBILE_MESSAGING_PROJECTION_CHANGED_EVENT,
  MOBILE_MESSAGING_RUNTIME_ERROR_EVENT,
  reconcileActiveMessagingSession,
  preflightActiveMessagingIdentityRecovery,
  recoverActiveMessagingIdentity,
  wakeActiveMessagingSession,
} from './messagingRuntime';

const descriptors: ReturnType<typeof createMessagingRuntimeDescriptor>[] = [];
const context = {
  generation: 1,
  beginReadinessUpdate: ports.beginReadinessUpdate,
};

async function start() {
  const descriptor = createMessagingRuntimeDescriptor();
  descriptors.push(descriptor);
  await descriptor.bootstrap(context);
}

function deliver(conversationId: string, laneSequence = 1, activationGeneration = 1) {
  ports.events.get(MOBILE_MESSAGING_PROJECTION_CHANGED_EVENT)?.({
    payload: {
      stationPeerId: ports.session.stationPeerId,
      actorPtid: ports.session.actorRef.ptid,
      profileId: 'profile-a',
      activationGeneration,
      cycleId: laneSequence,
      conversationId,
      eventId: `event-${laneSequence}`,
      laneSequence,
    },
  });
}

describe('Messaging projection hydration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ports.events.clear();
    ports.session.sessionId = 'session-a';
    ports.authSession = ports.session;
    ports.accessGranted = true;
    ports.social.authSession = ports.session;
    ports.social.messages = {};
    ports.social.activeSessionUlid = null;
    vi.stubGlobal('window', new EventTarget());
  });

  afterEach(async () => {
    for (const descriptor of descriptors.splice(0)) {
      await descriptor.teardown({ reason: 'app-unmount' });
    }
    vi.unstubAllGlobals();
  });

  it('refreshes summaries without materializing unopened histories', async () => {
    await start();
    expect(ports.social.refreshSessions).toHaveBeenCalledOnce();
    expect(ports.social.refreshConversationSettings).toHaveBeenCalledOnce();
    expect(ports.social.refreshGroupCommandOutcomes).toHaveBeenCalledOnce();
    expect(ports.social.loadMessages).not.toHaveBeenCalled();
  });

  it('retries one transient startup cycle before exposing runtime degradation', async () => {
    ports.reconcile.mockRejectedValueOnce(new Error('enrollment publication race'));

    await start();

    expect(ports.reconcile).toHaveBeenCalledTimes(2);
    expect(ports.readinessFail).not.toHaveBeenCalled();
    expect(ports.social.refreshSessions).toHaveBeenCalledOnce();
  });

  it('checks the authenticated backup when identity recovery prevents activation', async () => {
    ports.activate.mockRejectedValueOnce(new Error(
      'MOBILE_MESSAGING_IDENTITY_RECOVERY_REQUIRED',
    ));
    await expect(start()).rejects.toThrow('MOBILE_MESSAGING_IDENTITY_RECOVERY_REQUIRED');
    expect(currentMessagingProjectionScope()).toBeNull();

    await expect(preflightActiveMessagingIdentityRecovery()).resolves.toBe(true);
    expect(ports.recoveryPreflight).toHaveBeenCalledExactlyOnceWith({
      stationPeerId: 'station-a', actorPtid: 'ptid:alice',
      deviceId: 'device-a', lifecycleGeneration: 1, sessionId: 'session-a',
    });
  });

  it('restores and publishes the native scope after failed identity activation', async () => {
    ports.activate.mockRejectedValueOnce(new Error(
      'MOBILE_MESSAGING_IDENTITY_RECOVERY_REQUIRED',
    ));
    await expect(start()).rejects.toThrow('MOBILE_MESSAGING_IDENTITY_RECOVERY_REQUIRED');

    await recoverActiveMessagingIdentity();

    expect(ports.recoverIdentity).toHaveBeenCalledExactlyOnceWith({
      stationPeerId: 'station-a', actorPtid: 'ptid:alice',
      deviceId: 'device-a', lifecycleGeneration: 1, sessionId: 'session-a',
    });
    expect(currentMessagingProjectionScope()).toMatchObject({
      stationPeerId: 'station-a', actorPtid: 'ptid:alice',
      profileId: 'profile-a', deviceId: 'device-a', activationGeneration: 2,
    });
    expect(ports.reconcile).toHaveBeenCalledOnce();
    expect(ports.readinessReady).toHaveBeenCalledOnce();
  });

  it('rejects recovery operations without granted account access', async () => {
    ports.accessGranted = false;

    await expect(preflightActiveMessagingIdentityRecovery()).rejects.toThrow(
      'mobile.messaging.identityRecoveryScopeMissing',
    );
    await expect(recoverActiveMessagingIdentity()).rejects.toThrow(
      'mobile.messaging.identityRecoveryScopeMissing',
    );
    expect(ports.recoveryPreflight).not.toHaveBeenCalled();
    expect(ports.recoverIdentity).not.toHaveBeenCalled();
  });

  it('rejects a backup result after its authenticated session was replaced', async () => {
    await start();
    let resolve!: (value: { recoveryAvailable: boolean }) => void;
    ports.recoveryPreflight.mockImplementationOnce(
      () => new Promise((accept) => { resolve = accept; }),
    );
    const pending = preflightActiveMessagingIdentityRecovery();
    ports.authSession = { ...ports.session, sessionId: 'replacement-session' };
    resolve({ recoveryAvailable: true });

    await expect(pending).rejects.toThrow('mobile.messaging.identityRecoveryScopeMissing');
  });

  it('does not publish a restored engine to a replacement authenticated session', async () => {
    await start();
    const previousScope = currentMessagingProjectionScope();
    ports.reconcile.mockClear();
    ports.readinessReady.mockClear();
    let resolve!: (value: Awaited<ReturnType<typeof ports.recoverIdentity>>) => void;
    ports.recoverIdentity.mockImplementationOnce(
      () => new Promise((accept) => { resolve = accept; }),
    );
    const pending = recoverActiveMessagingIdentity();
    const rejected = expect(pending).rejects.toThrow('mobile.messaging.identityRecoveryScopeMissing');
    ports.authSession = { ...ports.session, sessionId: 'replacement-session' };
    resolve({
      profileId: 'profile-a', deviceId: 'device-a',
      activationGeneration: 2, laneSequence: 0,
    });

    await rejected;
    expect(currentMessagingProjectionScope()).toEqual(previousScope);
    expect(ports.reconcile).not.toHaveBeenCalled();
    expect(ports.readinessReady).not.toHaveBeenCalled();
  });

  it('refreshes active and previously materialized histories only', async () => {
    ports.social.messages = { 'direct-a': [] };
    ports.social.activeSessionUlid = 'group-b';
    await start();
    expect(ports.social.loadMessages.mock.calls).toEqual([
      ['direct-a'],
      ['group-b'],
    ]);
    await reconcileActiveMessagingSession();
    expect(ports.social.loadMessages).toHaveBeenCalledTimes(4);
  });

  it('routes inactive Direct events to summaries without marking history read', async () => {
    await start();
    deliver('direct-b');
    await vi.waitFor(() => expect(ports.social.refreshSessions).toHaveBeenCalledTimes(2));
    expect(ports.social.loadMessages).not.toHaveBeenCalled();
  });

  it('routes inactive Group events to summaries without hydrating history', async () => {
    await start();
    deliver('group-a');
    await vi.waitFor(() => expect(ports.social.refreshSessions).toHaveBeenCalledTimes(2));
    expect(ports.social.loadMessages).not.toHaveBeenCalled();
  });

  it('updates a materialized target and deduplicates its lane sequence', async () => {
    await start();
    ports.social.messages = { 'direct-a': [] };
    deliver('direct-a');
    deliver('direct-a');
    await vi.waitFor(() => expect(ports.social.refreshSessions).toHaveBeenCalledTimes(2));
    expect(ports.social.loadMessages.mock.calls).toEqual([['direct-a']]);
  });

  it('ignores events from a previous native activation', async () => {
    await start();
    deliver('direct-a', 1, 0);
    await Promise.resolve();
    await Promise.resolve();
    expect(ports.list).not.toHaveBeenCalled();
    expect(ports.social.loadMessages).not.toHaveBeenCalled();
  });

  it('does not refresh replacement-account stores after a delayed lookup', async () => {
    await start();
    let resolve!: (rows: Awaited<ReturnType<typeof ports.list>>) => void;
    ports.list.mockImplementationOnce(() => new Promise((accept) => { resolve = accept; }));
    deliver('group-a');
    await vi.waitFor(() => expect(ports.list).toHaveBeenCalledOnce());
    ports.social.authSession = {
      ...ports.session, actorRef: { ptid: 'ptid:bob' },
    };
    resolve([{ conversationId: 'group-a', kind: 2 }]);
    await Promise.resolve();
    await Promise.resolve();
    expect(ports.social.refreshSessions).toHaveBeenCalledOnce();
    expect(ports.social.loadMessages).not.toHaveBeenCalled();
  });

  it('publishes a failed worker cycle to lifecycle readiness and clears it after recovery', async () => {
    await start();
    ports.reconcile.mockClear();
    await wakeActiveMessagingSession({ onlyIfFailed: true });
    expect(ports.reconcile).not.toHaveBeenCalled();
    ports.beginReadinessUpdate.mockClear();
    ports.readinessFail.mockClear();
    ports.readinessReady.mockClear();
    ports.reconcile.mockRejectedValueOnce(new Error('private worker failure'));

    await expect(wakeActiveMessagingSession()).rejects.toThrow(
      'private worker failure',
    );
    expect(ports.readinessFail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'mobile.lifecycle.runtimeFailed' }),
    );
    expect(ports.readinessReady).not.toHaveBeenCalled();

    ports.reconcile.mockRejectedValueOnce(new Error('messaging service unavailable'));
    await expect(wakeActiveMessagingSession({ onlyIfFailed: true })).rejects.toThrow(
      'messaging service unavailable',
    );
    expect(ports.readinessReady).not.toHaveBeenCalled();

    await wakeActiveMessagingSession({ onlyIfFailed: true });
    expect(ports.readinessReady).toHaveBeenCalledOnce();
    expect(ports.beginReadinessUpdate).toHaveBeenCalledTimes(2);
    expect(ports.reconcile).toHaveBeenCalledTimes(3);
    await wakeActiveMessagingSession({ onlyIfFailed: true });
    expect(ports.reconcile).toHaveBeenCalledTimes(3);
  });

  it('does not assign Social stream ownership failures to Messaging readiness', async () => {
    await start();
    ports.beginReadinessUpdate.mockClear();
    ports.readinessFail.mockClear();

    window.dispatchEvent(new CustomEvent(MOBILE_MESSAGING_RUNTIME_ERROR_EVENT, {
      detail: {
        operation: 'realtime-stream',
        message: 'social stream failed',
      },
    }));

    expect(ports.beginReadinessUpdate).not.toHaveBeenCalled();
    expect(ports.readinessFail).not.toHaveBeenCalled();
  });

  it('requests native stop before draining a pending startup reconciliation', async () => {
    let resolve!: (value: {}) => void;
    ports.reconcile.mockImplementationOnce(() => new Promise((accept) => { resolve = accept; }));
    const starting = start();
    await vi.waitFor(() => expect(ports.reconcile).toHaveBeenCalledOnce());
    const stopping = descriptors[0].teardown({ reason: 'app-unmount' });
    try {
      expect(currentMessagingProjectionScope()).toBeNull();
      expect(ports.deactivate).toHaveBeenCalledOnce();
    } finally {
      resolve({});
      await starting;
      await stopping;
    }
    expect(currentMessagingProjectionScope()).toBeNull();
    expect(ports.social.refreshSessions).not.toHaveBeenCalled();
    expect(ports.readinessReady).not.toHaveBeenCalled();
  });

  it('fences a queued projection before draining its native lookup', async () => {
    await start();
    let resolve!: (rows: Awaited<ReturnType<typeof ports.list>>) => void;
    ports.list.mockImplementationOnce(() => new Promise((accept) => { resolve = accept; }));
    deliver('group-a');
    await vi.waitFor(() => expect(ports.list).toHaveBeenCalledOnce());
    const stopping = descriptors[0].teardown({ reason: 'app-unmount' });
    try {
      expect(currentMessagingProjectionScope()).toBeNull();
      expect(ports.deactivate).toHaveBeenCalledOnce();
    } finally {
      resolve([{ conversationId: 'group-a', kind: 2 }]);
      await stopping;
    }
    expect(ports.social.refreshSessions).toHaveBeenCalledOnce();
    expect(ports.social.loadMessages).not.toHaveBeenCalled();
  });

  it('stops an activation that returns after teardown began without publishing it', async () => {
    let resolve!: (value: Awaited<ReturnType<typeof ports.activate>>) => void;
    ports.activate.mockImplementationOnce(() => new Promise((accept) => { resolve = accept; }));
    const starting = start();
    await vi.waitFor(() => expect(ports.activate).toHaveBeenCalledOnce());
    const stopping = descriptors[0].teardown({ reason: 'app-unmount' });
    resolve({
      profileId: 'profile-a', deviceId: 'device-a',
      activationGeneration: 1, laneSequence: 0,
    });
    await starting;
    await stopping;
    expect(ports.deactivate).toHaveBeenCalledOnce();
    expect(currentMessagingProjectionScope()).toBeNull();
    expect(ports.reconcile).not.toHaveBeenCalled();
    expect(ports.social.refreshSessions).not.toHaveBeenCalled();
    expect(ports.readinessReady).not.toHaveBeenCalled();
  });
});
