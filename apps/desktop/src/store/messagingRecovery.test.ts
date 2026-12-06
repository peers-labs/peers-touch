import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { messagingRecoveryService, MessagingRecoveryServiceError } from '../services/messaging-recovery-service';
import { useMessagingRecoveryStore } from './messagingRecovery';
import { useSessionStore } from './session';
import { eventBus } from '../kernel/events';

const backup = {
  backupId: 'revision', revision: 'revision', formatVersion: 1,
  createdAtUnixMs: 123, blobSizeBytes: 456,
};
const identity = {
  ready: true, ptid: 'ptid:peer:alice', deviceId: 'device', fingerprint: 'fingerprint',
};
const status = { readiness: 'active' as const, identity, exists: true, latest: backup, protectionReady: true };
const result = {
  backup, recoveryEpoch: 1, recoveryPoolReady: true, messageCount: 2, conversationCount: 1,
  attachmentCount: 0, verifiedFingerprintCount: 0,
};
const restored = {
  ...result, deviceId: 'device', fingerprint: 'fingerprint',
  actorPtid: 'ptid:peer:alice', profileId: 'profile-alice', stationPeerId: 'station-a',
  conversations: [], attachments: [], verifiedFingerprints: [],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

function authenticate(actorPtid: string) {
  useSessionStore.setState({
    authenticated: true,
    currentUser: { actorPtid, name: 'Test', email: 'test@example.test', loginMethod: 'password' },
  });
}

const actions = ['refresh', 'createRevision', 'restoreLatest'] as const;

function invokeAction(action: typeof actions[number]) {
  const store = useMessagingRecoveryStore.getState();
  return action === 'refresh' ? store.refresh() : store[action]('test-input');
}

function delayAction(action: typeof actions[number]) {
  const pending = deferred<any>();
  vi.mocked(messagingRecoveryService[
    action === 'refresh' ? 'status' : action
  ]).mockReturnValueOnce(pending.promise);
  return { ...pending, result: action === 'refresh' ? status : action === 'createRevision' ? result : restored };
}

describe('authenticated Messaging Recovery projection', () => {
  beforeEach(() => {
    authenticate('ptid:peer:alice');
    useMessagingRecoveryStore.getState().reset();
    vi.spyOn(messagingRecoveryService, 'status').mockResolvedValue(status);
    vi.spyOn(messagingRecoveryService, 'createRevision').mockResolvedValue(result);
    vi.spyOn(messagingRecoveryService, 'retryRevision').mockResolvedValue(result);
    vi.spyOn(messagingRecoveryService, 'restoreLatest').mockResolvedValue(restored);
    vi.spyOn(eventBus, 'publish').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useMessagingRecoveryStore.getState().reset();
    useSessionStore.setState({ authenticated: false, currentUser: null });
  });

  it('loads the authenticated backup status', async () => {
    await invokeAction('refresh');
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      readiness: 'active', identity, latest: backup, exists: true,
      loading: false, statusError: null, operationError: null,
    });
  });

  it('resumes the persisted backup without a phrase and projects key readiness separately', async () => {
    vi.mocked(messagingRecoveryService.status).mockResolvedValueOnce({
      ...status, pending: { revisionId: backup.revision, recoveryEpoch: 1, receiptVerified: false },
    });
    const store = () => useMessagingRecoveryStore.getState();
    await store().refresh();
    expect(store().pending?.receiptVerified).toBe(false);
    vi.mocked(messagingRecoveryService.retryRevision).mockResolvedValueOnce({
      ...result, recoveryPoolReady: false,
    });
    await store().retryRevision(backup.revision);
    expect(messagingRecoveryService.createRevision).not.toHaveBeenCalled();
    expect(messagingRecoveryService.retryRevision).toHaveBeenLastCalledWith(backup.revision);
    expect(store().pending).toEqual({
      revisionId: backup.revision, recoveryEpoch: 1, receiptVerified: true,
    });
    await store().retryRevision(backup.revision);
    expect(store().pending).toBeNull();
  });

  it('projects typed recovery_required readiness so the shell can gate messaging', async () => {
    vi.mocked(messagingRecoveryService.status).mockResolvedValueOnce({
      readiness: 'recovery_required',
      identity: null,
      exists: false,
      latest: null,
    });
    await useMessagingRecoveryStore.getState().refresh();
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      readiness: 'recovery_required',
      identity: null,
      exists: false,
      loading: false,
    });
  });

  it('keeps readiness unknown when the status read fails (never false-gates)', async () => {
    vi.mocked(messagingRecoveryService.status).mockRejectedValueOnce(new Error('edge down'));
    await expect(useMessagingRecoveryStore.getState().refresh()).rejects.toThrow('edge down');
    expect(useMessagingRecoveryStore.getState().readiness).toBe('unknown');
  });

  it('publishes a newly created backup', async () => {
    await expect(invokeAction('createRevision')).resolves.toEqual(result);
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      latest: backup, exists: true, creating: false,
    });
  });

  it('refreshes identity after successful restore', async () => {
    await expect(invokeAction('restoreLatest')).resolves.toEqual(restored);
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      identity, latest: backup, exists: true, restoring: false,
    });
    expect(messagingRecoveryService.status).toHaveBeenCalledExactlyOnceWith();
  });

  it.each(actions)('propagates a current %s failure', async (action) => {
    const failure = new Error('recovery unavailable');
    const pending = delayAction(action);
    const operation = invokeAction(action);
    pending.reject(failure);
    await expect(operation).rejects.toBe(failure);
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      loading: false, creating: false, restoring: false,
    });
    expect(action === 'refresh' ? useMessagingRecoveryStore.getState().statusError
      : useMessagingRecoveryStore.getState().operationError?.message).toBe(failure.message);
  });

  it.each(actions)('discards a %s completion after scope reset', async (action) => {
    const pending = delayAction(action);
    const operation = invokeAction(action);
    useMessagingRecoveryStore.getState().reset();
    pending.resolve(pending.result);
    await operation;
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      identity: null, latest: null, exists: false,
      loading: false, creating: false, restoring: false, statusError: null, operationError: null,
    });
    if (action === 'restoreLatest') {
      expect(messagingRecoveryService.status).not.toHaveBeenCalled();
    }
  });

  it.each(actions)('discards a %s failure after scope reset', async (action) => {
    const pending = delayAction(action);
    const operation = invokeAction(action);
    useMessagingRecoveryStore.getState().reset();
    const failure = new Error('old actor failure');
    pending.reject(failure);
    await expect(operation).rejects.toBe(failure);
    expect(useMessagingRecoveryStore.getState().operationError).toBeNull();
    expect(useMessagingRecoveryStore.getState().statusError).toBeNull();
  });

  it('does not publish an old actor status while the next actor logs in', async () => {
    const pending = delayAction('refresh');
    const operation = invokeAction('refresh');
    authenticate('ptid:peer:bob');
    pending.resolve(status);
    await operation;
    expect(useMessagingRecoveryStore.getState().identity).toBeNull();
    expect(useMessagingRecoveryStore.getState().exists).toBe(false);
  });

  it('publishes committed profile activation before waiting for remote backup status', async () => {
    const pending = deferred<typeof status>();
    vi.mocked(messagingRecoveryService.status).mockReturnValueOnce(pending.promise);
    const operation = invokeAction('restoreLatest');
    await Promise.resolve();
    expect(eventBus.publish).toHaveBeenCalledExactlyOnceWith('messaging.profile_activated', {
      actorPtid: restored.actorPtid, sessionEpoch: useSessionStore.getState().sessionEpoch,
      profileId: restored.profileId, stationPeerId: restored.stationPeerId,
      endpointId: restored.deviceId,
    });
    await expect(invokeAction('restoreLatest')).rejects.toThrow('operation in progress');
    expect(messagingRecoveryService.restoreLatest).toHaveBeenCalledOnce();
    pending.resolve(status);
    await operation;
  });

  it('keeps committed activation observable when remote backup status fails', async () => {
    const failure = new Error('backup status unavailable');
    vi.mocked(messagingRecoveryService.status).mockRejectedValueOnce(failure);
    await expect(invokeAction('restoreLatest')).resolves.toEqual(restored);
    expect(eventBus.publish).toHaveBeenCalledOnce();
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      restoring: false, operationError: null, statusError: failure.message,
    });
  });

  it.each(actions)('discards a %s completion from the previous same-Actor Session', async (action) => {
    const pending = delayAction(action);
    const operation = invokeAction(action);
    useSessionStore.setState((state) => ({ sessionEpoch: state.sessionEpoch + 1 }));
    pending.resolve(pending.result);
    await operation;
    expect(useMessagingRecoveryStore.getState()).toMatchObject({ identity: null, exists: false });
    expect(eventBus.publish).not.toHaveBeenCalled();
  });

  it.each(actions)('discards a %s failure from the previous same-Actor Session', async (action) => {
    const pending = delayAction(action);
    const operation = invokeAction(action);
    useSessionStore.setState((state) => ({ sessionEpoch: state.sessionEpoch + 1 }));
    const failure = new Error('obsolete Session failure');
    pending.reject(failure);
    await expect(operation).rejects.toBe(failure);
    expect(useMessagingRecoveryStore.getState().operationError).toBeNull();
    expect(useMessagingRecoveryStore.getState().statusError).toBeNull();
    expect(eventBus.publish).not.toHaveBeenCalled();
  });

  it('keeps a confirmed backup and pending upload after a later status outage', async () => {
    const pending = { revisionId: 'reserved', recoveryEpoch: 2, receiptVerified: false };
    vi.mocked(messagingRecoveryService.status).mockResolvedValueOnce({ ...status, pending });
    await useMessagingRecoveryStore.getState().refresh();
    vi.mocked(messagingRecoveryService.status).mockRejectedValueOnce(new Error('Station offline'));
    await expect(useMessagingRecoveryStore.getState().refresh()).rejects.toThrow('Station offline');
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      identity, latest: backup, exists: true, pending, readiness: 'active', statusKnown: true,
      statusError: 'Station offline',
    });
  });

  it('retains a newly reserved upload from native failure details even if status is unavailable', async () => {
    const failure = new MessagingRecoveryServiceError('create', 'UNAVAILABLE', 'upload timed out', {
      recoveryStage: 'upload', pendingRevision: 'reserved', recoveryEpoch: 2, receiptVerified: false,
    });
    vi.mocked(messagingRecoveryService.createRevision).mockRejectedValueOnce(failure);
    vi.mocked(messagingRecoveryService.status).mockRejectedValueOnce(new Error('status offline'));
    await expect(invokeAction('createRevision')).rejects.toBe(failure);
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      pending: { revisionId: 'reserved', recoveryEpoch: 2, receiptVerified: false },
      operationError: { stage: 'upload', message: failure.message, revisionId: 'reserved' },
      statusError: 'status offline',
    });
  });

  it('clears an old failure when reconciliation proves that exact backup completed', async () => {
    vi.mocked(messagingRecoveryService.retryRevision).mockRejectedValueOnce(
      new MessagingRecoveryServiceError('create', 'UNAVAILABLE', 'receipt unavailable', {
        recoveryStage: 'receipt', pendingRevision: backup.revision, recoveryEpoch: 1, receiptVerified: false,
      }),
    );
    await expect(useMessagingRecoveryStore.getState().retryRevision(backup.revision)).rejects.toThrow();
    expect(useMessagingRecoveryStore.getState().operationError).toBeNull();
    expect(useMessagingRecoveryStore.getState().pending).toBeNull();
  });

  it('does not treat a different latest revision as proof that the failed upload completed', async () => {
    vi.mocked(messagingRecoveryService.retryRevision).mockRejectedValueOnce(new Error('upload unavailable'));
    await expect(useMessagingRecoveryStore.getState().retryRevision('older')).rejects.toThrow();
    expect(useMessagingRecoveryStore.getState().operationError?.revisionId).toBe('older');
  });

  it('preserves the protection stage and clears it after successful retry without generating another phrase', async () => {
    const issue = { stage: 'lease' as const, message: 'secure content supervisor is not active' };
    vi.mocked(messagingRecoveryService.createRevision).mockResolvedValueOnce({
      ...result, recoveryPoolReady: false, recoveryIssue: issue,
    });
    await invokeAction('createRevision');
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      exists: true, protectionReady: false, pending: { receiptVerified: true, issue },
      operationError: { ...issue, revisionId: backup.revision },
    });
    await useMessagingRecoveryStore.getState().retryRevision(backup.revision);
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      pending: null, operationError: null, protectionReady: true,
    });
    expect(messagingRecoveryService.createRevision).toHaveBeenCalledOnce();
  });

  it('blocks restore during a pending backup and allows it on a fresh device without an engine', async () => {
    useMessagingRecoveryStore.setState({
      pending: { revisionId: 'reserved', recoveryEpoch: 2, receiptVerified: true },
    });
    await expect(invokeAction('restoreLatest')).rejects.toThrow('pending backup');
    expect(messagingRecoveryService.restoreLatest).not.toHaveBeenCalled();
    useMessagingRecoveryStore.setState({ pending: null, identity: null, readiness: 'recovery_required' });
    await expect(invokeAction('restoreLatest')).resolves.toEqual(restored);
  });

  it('discards an older status read that arrives after a new backup completion', async () => {
    const pending = deferred<typeof status>();
    vi.mocked(messagingRecoveryService.status).mockReturnValueOnce(pending.promise);
    const refresh = useMessagingRecoveryStore.getState().refresh();
    await invokeAction('createRevision');
    pending.resolve({ ...status, exists: false, latest: null } as unknown as typeof status);
    await refresh;
    expect(useMessagingRecoveryStore.getState()).toMatchObject({ latest: backup, exists: true });
  });
});
