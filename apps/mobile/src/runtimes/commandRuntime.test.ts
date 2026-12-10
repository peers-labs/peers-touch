// @ts-nocheck -- Vitest is supplied by the repository test runner.

import { create, toBinary } from '@bufbuild/protobuf';
import { timestampFromMs } from '@bufbuild/protobuf/wkt';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
}));

import {
  MobileDraftEnvelopeV2Schema,
  MobileDraftSurfaceKind,
  MobileDurableCommandState,
  MomentDraftPayloadSchema,
} from '../gen/proto/domain/mobile/reliability_pb';
import {
  applyReliabilityCommandRecoveryAction,
  applyReliabilityProjectionCheckpoints,
  discardReliabilityDrafts,
  draftsRequiringRestoreDecision,
  fenceDraftRestoration,
  getDraftRestorationPort,
  nextReliabilityRetryDelay,
  notifyReliabilityCommandChanged,
  prepareReliabilityScopeExit,
  readReliabilityRuntimeStatus,
  reliabilityCommandRecoveryActions,
  registerDraftRestorationConsumer,
  registerAgentCommandRecovery,
  registerReliabilityReconciliationWake,
  restoreReliabilityDrafts,
  type CommandProjection,
  type DraftProjection,
} from './commandRuntime';

describe('commandRuntime draft recovery', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    fenceDraftRestoration();
  });

  it('revalidates and delivers every restored draft through its typed consumer', async () => {
    const draft = momentDraft('live-consumer');
    const consumer = vi.fn();
    const unregister = registerDraftRestorationConsumer(
      draft.stationPeerId,
      draft.actorPtid,
      draft.surfaceKind,
      draft.targetId,
      consumer,
    );
    invokeMock.mockResolvedValue(
      Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)),
    );

    try {
      await expect(restoreReliabilityDrafts([projection(draft)]))
        .resolves.toEqual([draft]);
    } finally {
      unregister();
    }
    expect(consumer).toHaveBeenCalledOnce();
    expect(consumer).toHaveBeenCalledWith(draft);
    expect(invokeMock).toHaveBeenCalledWith('draft_load', {
      input: {
        stationPeerId: 'station-a',
        actorPtid: 'ptid:alice',
        surfaceKind: MobileDraftSurfaceKind.MOMENT_COMPOSER,
        targetId: 'live-consumer',
      },
    });
  });

  it('restores Agent envelopes through their own surface without classifying them as Moments', async () => {
    const draft = create(MobileDraftEnvelopeV2Schema, {
      schemaRevision: 2, stationPeerId: 'station-a', actorPtid: 'ptid:alice',
      surfaceKind: MobileDraftSurfaceKind.AGENT_COMPOSER, targetId: 'agent-conversation',
      updatedAt: timestampFromMs(1_800_000_000_000),
      payload: { case: 'agent', value: {
        requestSnapshot: { conversationId: 'agent-conversation', agentId: 'original-agent', userInput: '保留草稿' },
        pendingCommandId: 'original-submit',
        pendingRequest: { conversationId: 'agent-conversation', agentId: 'original-agent', userInput: '已发送请求', clientIdempotencyKey: 'original-submit' },
      } },
    });
    const bytes = Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft));
    invokeMock.mockResolvedValueOnce([bytes]).mockResolvedValueOnce(bytes);
    const drafts = await getDraftRestorationPort().list('station-a', 'ptid:alice');
    expect(drafts[0]).toMatchObject({ kind: 'agent', surfaceKind: 'agent' });
    await restoreReliabilityDrafts(drafts);
    const consumer = vi.fn();
    const unregister = registerDraftRestorationConsumer('station-a', 'ptid:alice',
      MobileDraftSurfaceKind.AGENT_COMPOSER, 'agent-conversation', consumer);
    expect(consumer).toHaveBeenCalledWith(draft);
    expect(draftsRequiringRestoreDecision(drafts)).toEqual([]);
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual(['draft_list', 'draft_load']);
    unregister();
  });

  it('delivers a restored draft when its non-alive composer mounts later', async () => {
    const draft = momentDraft('deferred-consumer');
    const candidate = projection(draft);
    const consumer = vi.fn();
    invokeMock.mockResolvedValue(
      Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)),
    );

    expect(draftsRequiringRestoreDecision([candidate])).toEqual([candidate]);
    await restoreReliabilityDrafts([candidate]);
    expect(consumer).not.toHaveBeenCalled();
    const otherActor = projection({ ...draft, actorPtid: 'ptid:bob' });
    const otherStation = projection({ ...draft, stationPeerId: 'station-b' });
    expect(draftsRequiringRestoreDecision([candidate, otherActor, otherStation]))
      .toEqual([otherActor, otherStation]);
    expect(draftsRequiringRestoreDecision([candidate])).toEqual([]);
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual(['draft_load']);

    const unregister = registerDraftRestorationConsumer(
      draft.stationPeerId,
      draft.actorPtid,
      draft.surfaceKind,
      draft.targetId,
      consumer,
    );
    try {
      expect(consumer).toHaveBeenCalledOnce();
      expect(consumer).toHaveBeenCalledWith(draft);
    } finally {
      unregister();
    }
    expect(draftsRequiringRestoreDecision([candidate])).toEqual([]);
  });

  it('returns a deferred draft to recovery when its later consumer rejects it', async () => {
    const draft = momentDraft('deferred-delivery-failure');
    const candidate = projection(draft);
    invokeMock.mockResolvedValue(
      Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)),
    );
    await restoreReliabilityDrafts([candidate]);

    expect(draftsRequiringRestoreDecision([candidate])).toEqual([]);
    expect(() => registerDraftRestorationConsumer(
      draft.stationPeerId,
      draft.actorPtid,
      draft.surfaceKind,
      draft.targetId,
      () => { throw new Error('consumer rejected draft'); },
    )).toThrow('consumer rejected draft');
    expect(draftsRequiringRestoreDecision([candidate])).toEqual([candidate]);
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual(['draft_load']);
  });

  it('returns a deferred draft to recovery if its durable source disappears before delivery', async () => {
    const draft = momentDraft('deferred-source-missing');
    const candidate = projection(draft);
    invokeMock.mockResolvedValueOnce(
      Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)),
    ).mockResolvedValueOnce(null);
    await restoreReliabilityDrafts([candidate]);

    expect(draftsRequiringRestoreDecision([candidate])).toEqual([]);
    await expect(getDraftRestorationPort().load(
      draft.stationPeerId,
      draft.actorPtid,
      draft.surfaceKind,
      draft.targetId,
    )).rejects.toThrow('mobile.reliability.draftMissing');
    expect(draftsRequiringRestoreDecision([candidate])).toEqual([candidate]);
  });

  it('lets an existing direct port consumer claim a deferred typed draft', async () => {
    const draft = momentDraft('direct-consumer');
    const encoded = Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft));
    invokeMock.mockResolvedValue(encoded);

    await restoreReliabilityDrafts([projection(draft)]);
    await expect(getDraftRestorationPort().load(
      draft.stationPeerId,
      draft.actorPtid,
      draft.surfaceKind,
      draft.targetId,
    )).resolves.toEqual(draft);

    const consumer = vi.fn();
    const unregister = registerDraftRestorationConsumer(
      draft.stationPeerId,
      draft.actorPtid,
      draft.surfaceKind,
      draft.targetId,
      consumer,
    );
    try {
      expect(consumer).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it('does not surface a draft already consumed by an editor as crash recovery', async () => {
    const draft = momentDraft('active-composer');
    const candidate = projection(draft);
    invokeMock.mockResolvedValue(
      Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)),
    );

    expect(draftsRequiringRestoreDecision([candidate])).toEqual([candidate]);
    await getDraftRestorationPort().load(
      draft.stationPeerId,
      draft.actorPtid,
      draft.surfaceKind,
      draft.targetId,
    );

    expect(draftsRequiringRestoreDecision([candidate])).toEqual([]);
  });

  it('lists a persisted draft without claiming its restoration consumer', async () => {
    const draft = momentDraft('acceptance-write-readback');
    invokeMock.mockResolvedValue([
      Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)),
    ]);

    const listed = await getDraftRestorationPort().list(
      draft.stationPeerId,
      draft.actorPtid,
      draft.surfaceKind,
    );

    expect(listed).toEqual([projection(draft)]);
    expect(draftsRequiringRestoreDecision(listed)).toEqual(listed);
    expect(invokeMock).toHaveBeenCalledWith('draft_list', {
      input: {
        stationPeerId: draft.stationPeerId,
        actorPtid: draft.actorPtid,
        surfaceKind: draft.surfaceKind,
      },
    });
  });

  it('claims a newly authored draft only after its durable save completes', async () => {
    const draft = momentDraft('newly-authored-draft');
    const candidate = projection(draft);
    const otherActor = projection({ ...draft, actorPtid: 'ptid:bob' });
    const otherStation = projection({ ...draft, stationPeerId: 'station-b' });
    const otherTarget = projection(momentDraft('unopened-draft'));
    const port = getDraftRestorationPort();
    invokeMock.mockResolvedValueOnce(null);
    await port.load(draft.stationPeerId, draft.actorPtid, draft.surfaceKind, draft.targetId);
    let completeSave;
    invokeMock.mockImplementationOnce(() => new Promise(resolve => {
      completeSave = resolve;
    }));

    const saving = port.save(draft);
    expect(draftsRequiringRestoreDecision([candidate])).toEqual([candidate]);
    completeSave(undefined);
    await saving;

    expect(draftsRequiringRestoreDecision([
      candidate, otherActor, otherStation, otherTarget,
    ])).toEqual([otherActor, otherStation, otherTarget]);
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      'draft_load', 'draft_save',
    ]);
  });

  it('does not claim an unconsumed draft when saving its new revision fails', async () => {
    const draft = momentDraft('failed-authored-draft');
    const candidate = projection(draft);
    invokeMock.mockRejectedValueOnce(new Error('durable save failed'));

    await expect(getDraftRestorationPort().save(draft))
      .rejects.toThrow('durable save failed');
    expect(draftsRequiringRestoreDecision([candidate])).toEqual([candidate]);
  });

  it('keeps a claimed draft out of crash recovery after the editor closes', async () => {
    const draft = momentDraft('mounted-composer');
    const candidate = projection(draft);
    invokeMock.mockResolvedValue(
      Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)),
    );
    const unregister = registerDraftRestorationConsumer(
      draft.stationPeerId,
      draft.actorPtid,
      draft.surfaceKind,
      draft.targetId,
      vi.fn(),
    );

    try {
      expect(draftsRequiringRestoreDecision([candidate])).toEqual([]);
      await getDraftRestorationPort().load(
        draft.stationPeerId,
        draft.actorPtid,
        draft.surfaceKind,
        draft.targetId,
      );
    } finally {
      unregister();
    }
    expect(draftsRequiringRestoreDecision([candidate])).toEqual([]);
  });

  it.each(['save', 'load'])('requires a new recovery decision after fencing a draft claimed by %s', async (operation) => {
    const draft = momentDraft('fenced-claimed-draft');
    const candidate = projection(draft);
    invokeMock.mockResolvedValue(
      Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)),
    );
    const port = getDraftRestorationPort();
    if (operation === 'save') {
      await port.save(draft);
    } else {
      await port.load(draft.stationPeerId, draft.actorPtid, draft.surfaceKind, draft.targetId);
    }
    expect(draftsRequiringRestoreDecision([candidate])).toEqual([]);

    fenceDraftRestoration();

    expect(draftsRequiringRestoreDecision([candidate])).toEqual([candidate]);
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([`draft_${operation}`]);
  });

  it('drops old consumer and deferred handoffs without deleting their durable drafts', async () => {
    const mounted = momentDraft('fenced-mounted-draft');
    const deferred = momentDraft('fenced-deferred-draft');
    const consumer = vi.fn();
    const unregister = registerDraftRestorationConsumer(
      mounted.stationPeerId, mounted.actorPtid, mounted.surfaceKind, mounted.targetId, consumer,
    );
    invokeMock.mockResolvedValue(
      Array.from(toBinary(MobileDraftEnvelopeV2Schema, deferred)),
    );
    await restoreReliabilityDrafts([projection(deferred)]);

    fenceDraftRestoration();

    const candidates = [projection(mounted), projection(deferred)];
    expect(draftsRequiringRestoreDecision(candidates)).toEqual(candidates);
    const unregisterCurrent = registerDraftRestorationConsumer(
      mounted.stationPeerId, mounted.actorPtid, mounted.surfaceKind, mounted.targetId, consumer,
    );
    unregister();
    expect(draftsRequiringRestoreDecision(candidates)).toEqual([projection(deferred)]);
    unregisterCurrent();
    const unregisterDeferred = registerDraftRestorationConsumer(
      deferred.stationPeerId, deferred.actorPtid, deferred.surfaceKind, deferred.targetId, consumer,
    );
    expect(consumer).not.toHaveBeenCalled();
    unregisterDeferred();
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual(['draft_load']);
  });

  it('does not let a save from the old runtime claim a draft after fencing', async () => {
    const draft = momentDraft('fenced-saving-draft');
    const pending = Promise.withResolvers();
    invokeMock.mockReturnValueOnce(pending.promise);
    const saving = getDraftRestorationPort().save(draft);
    fenceDraftRestoration();
    pending.resolve(undefined);
    await saving;

    expect(draftsRequiringRestoreDecision([projection(draft)])).toEqual([projection(draft)]);
  });

  it.each([true, false])('rejects a stale load without consuming the new handoff (present=%s)', async (present) => {
    const draft = momentDraft('fenced-loading-draft');
    const bytes = Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft));
    const pending = Promise.withResolvers();
    invokeMock.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(bytes);
    const loading = getDraftRestorationPort().load(
      draft.stationPeerId, draft.actorPtid, draft.surfaceKind, draft.targetId,
    );
    fenceDraftRestoration();
    await restoreReliabilityDrafts([projection(draft)]);
    pending.resolve(present ? bytes : null);

    await expect(loading).rejects.toThrow('mobile.reliability.draftRestorationSuperseded');
    const consumer = vi.fn();
    const unregister = registerDraftRestorationConsumer(
      draft.stationPeerId, draft.actorPtid, draft.surfaceKind, draft.targetId, consumer,
    );
    expect(consumer).toHaveBeenCalledExactlyOnceWith(draft);
    unregister();
  });

  it('rejects an old restore decision instead of handing it to the new runtime', async () => {
    const draft = momentDraft('fenced-restoring-draft');
    const pending = Promise.withResolvers();
    invokeMock.mockReturnValueOnce(pending.promise);
    const restoring = restoreReliabilityDrafts([projection(draft)]);
    fenceDraftRestoration();
    const consumer = vi.fn();
    const unregister = registerDraftRestorationConsumer(
      draft.stationPeerId, draft.actorPtid, draft.surfaceKind, draft.targetId, consumer,
    );
    pending.resolve(Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)));

    await expect(restoring).rejects.toThrow('mobile.reliability.draftRestorationSuperseded');
    expect(consumer).not.toHaveBeenCalled();
    unregister();
    expect(draftsRequiringRestoreDecision([projection(draft)])).toEqual([projection(draft)]);
  });

  it('rejects an old discard completion without clearing a new restore handoff', async () => {
    const draft = momentDraft('fenced-discarding-draft');
    const pending = Promise.withResolvers();
    const readStarted = Promise.withResolvers();
    invokeMock.mockResolvedValueOnce(true).mockImplementationOnce(() => {
      readStarted.resolve(undefined);
      return pending.promise;
    });
    const discarding = discardReliabilityDrafts([projection(draft)]);
    const rejected = expect(discarding)
      .rejects.toThrow('mobile.reliability.draftRestorationSuperseded');
    await readStarted.promise;
    fenceDraftRestoration();
    invokeMock.mockResolvedValueOnce(Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)));
    await restoreReliabilityDrafts([projection(draft)]);
    pending.resolve(null);

    await rejected;
    const consumer = vi.fn();
    const unregister = registerDraftRestorationConsumer(
      draft.stationPeerId, draft.actorPtid, draft.surfaceKind, draft.targetId, consumer,
    );
    expect(consumer).toHaveBeenCalledExactlyOnceWith(draft);
    unregister();
  });

  it('propagates consumer delivery failure instead of fabricating no draft', async () => {
    const draft = momentDraft('delivery-failure');
    const unregister = registerDraftRestorationConsumer(
      draft.stationPeerId,
      draft.actorPtid,
      draft.surfaceKind,
      draft.targetId,
      () => {
        throw new Error('consumer rejected draft');
      },
    );
    invokeMock.mockResolvedValue(
      Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)),
    );

    try {
      await expect(restoreReliabilityDrafts([projection(draft)]))
        .rejects.toThrow('consumer rejected draft');
    } finally {
      unregister();
    }
    expect(draftsRequiringRestoreDecision([projection(draft)]))
      .toEqual([projection(draft)]);
  });

  it('keeps recovery visible when a projected draft is no longer readable', async () => {
    invokeMock.mockResolvedValue(null);

    await expect(restoreReliabilityDrafts([projection(momentDraft())]))
      .rejects.toThrow('mobile.reliability.draftMissing');
  });

  it('verifies logical absence before completing explicit discard', async () => {
    invokeMock
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(null);

    await expect(discardReliabilityDrafts([projection(momentDraft())]))
      .resolves.toBeUndefined();
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      'draft_remove',
      'draft_load',
    ]);
  });

  it('fails closed when the Rust owner still returns a discarded draft', async () => {
    const draft = momentDraft();
    invokeMock
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(
        Array.from(toBinary(MobileDraftEnvelopeV2Schema, draft)),
      );

    await expect(discardReliabilityDrafts([projection(draft)]))
      .rejects.toThrow('mobile.reliability.draftDiscardIncomplete');
  });

  it('schedules the earliest persisted retry without exceeding timer bounds', () => {
    const commands = [
      retryProjection(8_000),
      retryProjection(6_000),
      { ...retryProjection(5_000), state: 'unknown-outcome' },
    ];

    expect(nextReliabilityRetryDelay(commands, 4_000)).toBe(2_000);
    expect(nextReliabilityRetryDelay(commands, 9_000)).toBe(0);
    expect(nextReliabilityRetryDelay([], 4_000)).toBeNull();
  });

  it('routes command admission wakeups to the single runtime owner', () => {
    const wake = vi.fn();
    const unregister = registerReliabilityReconciliationWake(wake);
    try {
      notifyReliabilityCommandChanged();
      expect(wake).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
    notifyReliabilityCommandChanged();
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it('derives only state-valid recovery actions from the generated state', () => {
    expect(reliabilityCommandRecoveryActions(
      commandProjection(MobileDurableCommandState.QUEUED),
    )).toEqual(['cancel']);
    expect(reliabilityCommandRecoveryActions(
      commandProjection(MobileDurableCommandState.RETRY_WAIT),
    )).toEqual(['cancel']);
    expect(reliabilityCommandRecoveryActions(
      commandProjection(MobileDurableCommandState.UNRESOLVED),
    )).toEqual(['reconcile', 'discard-tracking']);
    expect(reliabilityCommandRecoveryActions(
      commandProjection(MobileDurableCommandState.FAILED_TERMINAL),
    )).toEqual(['acknowledge']);
    expect(reliabilityCommandRecoveryActions(
      commandProjection(MobileDurableCommandState.COMMITTED),
    )).toEqual([]);
  });

  it('routes command recovery actions through the Rust owner', async () => {
    invokeMock.mockResolvedValue(undefined);
    const queued = commandProjection(MobileDurableCommandState.QUEUED);
    const unresolved = commandProjection(MobileDurableCommandState.UNRESOLVED);
    const failed = commandProjection(MobileDurableCommandState.FAILED_TERMINAL);

    await applyReliabilityCommandRecoveryAction('cancel', [queued, unresolved]);
    await applyReliabilityCommandRecoveryAction('discard-tracking', [unresolved]);
    await applyReliabilityCommandRecoveryAction('acknowledge', [failed]);
    await applyReliabilityCommandRecoveryAction('reconcile', [unresolved]);

    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      'reliability_cancel_command',
      'reliability_discard_unresolved',
      'reliability_acknowledge_terminal_failure',
      'social_friend_request_reconcile',
      'social_relationship_reconcile',
    ]);
  });

  it('reads exact record and byte capacity with the native exhaustion cause', async () => {
    const status = {
      active: true,
      stationPeerId: 'station-a',
      actorPtid: 'ptid:alice',
      runtimeGeneration: 7,
      admissionOpen: true,
      pendingCommands: 64,
      unknownCommands: 0,
      draftCount: 0,
      archivedLegacyFiles: 0,
      commandCapacity: {
        recordCount: 64,
        recordLimit: 512,
        byteUsage: 16_700_000,
        byteLimit: 16_777_216,
        exhaustionCauses: ['byte-capacity'],
      },
    };
    invokeMock.mockResolvedValue(status);

    await expect(readReliabilityRuntimeStatus()).resolves.toEqual(status);
    expect(invokeMock).toHaveBeenCalledWith('reliability_status');
  });

  it('prepares scope exit through the exact Station, actor, and generation', async () => {
    invokeMock.mockResolvedValue({
      active: true,
      stationPeerId: 'station-a',
      actorPtid: 'ptid:alice',
      runtimeGeneration: 7,
      admissionOpen: false,
      pendingCommands: 0,
      unknownCommands: 0,
      draftCount: 2,
      archivedLegacyFiles: 0,
    });

    await prepareReliabilityScopeExit('station-a', 'ptid:alice', 7);

    expect(invokeMock).toHaveBeenCalledWith(
      'reliability_prepare_scope_exit',
      {
        input: {
          stationPeerId: 'station-a',
          actorPtid: 'ptid:alice',
          runtimeGeneration: 7,
        },
      },
    );
  });

  it('replays projection application after a checkpoint acknowledgement interruption', async () => {
    const checkpoint = {
      commandId: 'command-checkpoint',
      payloadSha256: [1, 2, 3],
      authoritativeLookupBytes: [4, 5, 6],
      createdAtMs: 42,
    };
    const applyProjection = vi.fn().mockResolvedValue(undefined);
    invokeMock
      .mockResolvedValueOnce([checkpoint])
      .mockRejectedValueOnce(new Error('ack interrupted'))
      .mockResolvedValueOnce([checkpoint])
      .mockResolvedValueOnce(undefined);

    await expect(
      applyReliabilityProjectionCheckpoints(
        'station-a',
        'ptid:alice',
        7,
        applyProjection,
      ),
    ).rejects.toThrow('ack interrupted');
    await expect(
      applyReliabilityProjectionCheckpoints(
        'station-a',
        'ptid:alice',
        7,
        applyProjection,
      ),
    ).resolves.toBe(1);

    expect(applyProjection).toHaveBeenCalledTimes(2);
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      'reliability_list_projection_checkpoints',
      'reliability_acknowledge_projection',
      'reliability_list_projection_checkpoints',
      'reliability_acknowledge_projection',
    ]);
  });

  it('coalesces concurrent projection application for one runtime scope', async () => {
    const checkpoint = {
      commandId: 'command-checkpoint',
      payloadSha256: [1, 2, 3],
      authoritativeLookupBytes: [4, 5, 6],
      createdAtMs: 42,
    };
    let releaseProjection!: () => void;
    const projectionApplied = new Promise<void>((resolve) => {
      releaseProjection = resolve;
    });
    const applyProjection = vi.fn(() => projectionApplied);
    invokeMock
      .mockResolvedValueOnce([checkpoint])
      .mockResolvedValueOnce(undefined);

    const first = applyReliabilityProjectionCheckpoints(
      'station-a',
      'ptid:alice',
      7,
      applyProjection,
    );
    const second = applyReliabilityProjectionCheckpoints(
      'station-a',
      'ptid:alice',
      7,
      applyProjection,
    );
    releaseProjection();

    await expect(Promise.all([first, second])).resolves.toEqual([1, 1]);
    expect(applyProjection).toHaveBeenCalledOnce();
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      'reliability_list_projection_checkpoints',
      'reliability_acknowledge_projection',
    ]);
  });

  it('does not let Social projection acknowledgement consume Agent checkpoints', async () => {
    invokeMock.mockResolvedValueOnce([{
      commandId: 'agent-original', payloadCase: 'agent', payloadSha256: [1],
      authoritativeLookupBytes: [2], createdAtMs: 1,
    }]);
    const apply = vi.fn(async () => undefined);
    await expect(applyReliabilityProjectionCheckpoints('station-a', 'ptid:alice', 7, apply)).resolves.toBe(0);
    expect(apply).not.toHaveBeenCalled();
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual(['reliability_list_projection_checkpoints']);
  });

  it('routes Agent recovery to its live original consumer without Social dispatch', async () => {
    const recovery = vi.fn(async () => undefined);
    const unregister = registerAgentCommandRecovery(recovery);
    const unresolved = commandProjection(MobileDurableCommandState.UNRESOLVED);
    unresolved.envelope.payload = { case: 'agent', value: {} };
    await applyReliabilityCommandRecoveryAction('reconcile', [unresolved]);
    expect(recovery).toHaveBeenCalledOnce();
    expect(invokeMock).not.toHaveBeenCalled();
    unregister();
  });
});

function momentDraft(targetId = 'compose') {
  return create(MobileDraftEnvelopeV2Schema, {
    schemaRevision: 2,
    stationPeerId: 'station-a',
    actorPtid: 'ptid:alice',
    surfaceKind: MobileDraftSurfaceKind.MOMENT_COMPOSER,
    targetId,
    updatedAt: timestampFromMs(42),
    payload: {
      case: 'moment',
      value: create(MomentDraftPayloadSchema, {
        text: 'retained draft',
        mediaRefs: [],
      }),
    },
  });
}

function projection(
  envelope: ReturnType<typeof momentDraft>,
): DraftProjection {
  return {
    key: `${envelope.surfaceKind}:${envelope.targetId}`,
    kind: 'moments',
    surfaceKind: 'moment',
    targetId: envelope.targetId,
    updatedAtMs: 42,
    envelope,
  };
}

function retryProjection(nextAttemptAtMs: number): CommandProjection {
  return {
    commandId: `command-${nextAttemptAtMs}`,
    orderingKey: 'friend:ptid:bob',
    state: 'failed-retryable',
    attemptCount: 1,
    typedLastError: 0,
    createdAtMs: 1,
    updatedAtMs: 2,
    nextAttemptAtMs,
    envelope: {},
  } as CommandProjection;
}

function commandProjection(state: MobileDurableCommandState): CommandProjection {
  return {
    commandId: `command-${state}`,
    orderingKey: 'friend:ptid:bob',
    state: 'unknown-outcome',
    attemptCount: 1,
    typedLastError: 0,
    createdAtMs: 1,
    updatedAtMs: 2,
    nextAttemptAtMs: null,
    envelope: {
      commandId: `command-${state}`,
      stationPeerId: 'station-a',
      actorPtid: 'ptid:alice',
      state,
      payload: { case: 'friendRequest', value: {} },
    },
  } as CommandProjection;
}
