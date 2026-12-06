import { create, toJson } from '@bufbuild/protobuf';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { ListTurnDirectionsResponseSchema, SubmitTurnDirectionRequestSchema, TurnDirectionSchema, type SubmitTurnDirectionRequest } from '../gen/proto/domain/agent/agent_pb';
import type { AgentTurnStreamEventPayload } from '../kernel/events/types';
import { turnDirectionKey, useChatTurnDirectionsStore } from '../store/chatTurnDirections';
import { createChatTurnDirectionsOwner } from './chatTurnDirections';

const mocks = vi.hoisted(() => ({
  session: { authenticated: true, currentUser: { actorPtid: 'actor' }, stationPeerId: 'station', sessionEpoch: 1 },
  chat: {
    currentSessionKey: 'topic', messages: [{ turnId: 'turn' }],
    composerDrafts: { topic: 'use the revised rule' } as Record<string, string>,
    composerDraftRevisions: {} as Record<string, number>,
    composerAttachments: {} as Record<string, unknown[]>,
    turnQueues: {} as Record<string, { entries: Array<{ admitted_turn_id: string }> }>,
    operations: {} as Record<string, unknown>,
    setComposerDraft: vi.fn(),
  },
  listeners: new Set<() => void>(),
  projectionEpoch: 0,
  list: vi.fn(), submit: vi.fn(), cancel: vi.fn(),
  saved: [] as unknown[],
  write: vi.fn(), read: vi.fn(),
}));
vi.mock('../store/session', () => ({ useSessionStore: { getState: () => mocks.session } }));
vi.mock('../store/chat', () => ({
  getChatProjectionEpoch: () => mocks.projectionEpoch,
  useChatStore: { getState: () => mocks.chat, subscribe: (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  } },
}));
vi.mock('../services/desktop_api', () => ({
  turnDirectionApi: { list: mocks.list, submit: mocks.submit, cancel: mocks.cancel },
}));
vi.mock('../storage/desktopClientStorage', () => ({
  createDesktopClientStorageRuntime: () => ({
    repositories: { agentComposerDrafts: { readValue: mocks.read, write: mocks.write } },
  }),
}));

const boundary = () => create(ListTurnDirectionsResponseSchema, {
  attemptId: 'attempt', toolBatchId: 'batch', boundaryIteration: 1, boundaryState: 'running_tool',
});
function accepted(request: SubmitTurnDirectionRequest) {
  return { direction: create(TurnDirectionSchema, {
    directionId: 'direction', conversationId: request.conversationId, turnId: request.turnId,
    attemptId: request.attemptId, toolBatchId: request.toolBatchId,
    boundaryIteration: request.boundaryIteration, seq: 1, text: request.text, status: 'pending',
  }) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
async function settle() { for (let i = 0; i < 12; i++) await Promise.resolve(); }

describe('original Turn direction projection', () => {
  let owner: ReturnType<typeof createChatTurnDirectionsOwner>;
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session = { authenticated: true, currentUser: { actorPtid: 'actor' }, stationPeerId: 'station', sessionEpoch: 1 };
    mocks.chat.currentSessionKey = 'topic';
    mocks.chat.messages = [{ turnId: 'turn' }];
    mocks.chat.composerDrafts = { topic: 'use the revised rule' };
    mocks.chat.composerDraftRevisions = {};
    mocks.projectionEpoch = 0;
    mocks.chat.composerAttachments = {};
    mocks.chat.operations = {};
    mocks.chat.turnQueues = {};
    mocks.listeners.clear();
    mocks.saved = [];
    mocks.write.mockImplementation(async (_key, value) => { mocks.saved = value; });
    mocks.read.mockImplementation(async () => mocks.saved);
    mocks.list.mockImplementation(async () => boundary());
    mocks.submit.mockImplementation(async (request) => accepted(request));
    owner = createChatTurnDirectionsOwner();
  });
  afterEach(() => owner.teardown());

  it('persists the exact boundary before dispatch and clears only the acknowledged draft', async () => {
    owner.bootstrap();
    await settle();
    expect(await owner.submit()).toBe(true);
    const request = mocks.submit.mock.calls[0][0] as SubmitTurnDirectionRequest;
    expect(request).toMatchObject({
      conversationId: 'topic', turnId: 'turn', attemptId: 'attempt', toolBatchId: 'batch',
      boundaryIteration: 1, text: 'use the revised rule',
    });
    expect(request.clientIdempotencyKey).not.toBe('');
    expect(mocks.write.mock.invocationCallOrder[0]).toBeLessThan(mocks.submit.mock.invocationCallOrder[0]);
    expect(mocks.chat.setComposerDraft).toHaveBeenCalledWith('topic', '');
  });

  it('preserves a new draft edited while the original submit is pending', async () => {
    const pending = deferred<ReturnType<typeof accepted>>();
    mocks.submit.mockReturnValueOnce(pending.promise);
    owner.bootstrap();
    await settle();
    const work = owner.submit();
    await settle();
    const request = mocks.submit.mock.calls[0][0];
    mocks.chat.composerDrafts.topic = 'a newer unsent requirement';
    pending.resolve(accepted(request));
    expect(await work).toBe(true);
    expect(mocks.chat.setComposerDraft).not.toHaveBeenCalled();
  });

  it.each(['edit-back', 'reset', 'new-target'])('preserves an identical draft after %s while submit is pending', async action => {
    const pending = deferred<ReturnType<typeof accepted>>();
    mocks.submit.mockReturnValueOnce(pending.promise);
    owner.bootstrap();
    await settle();
    const work = owner.submit();
    await settle();
    const request = mocks.submit.mock.calls[0][0];
    if (action === 'edit-back') {
      mocks.chat.composerDrafts.topic = 'temporary edit';
      mocks.chat.composerDraftRevisions.topic = 1;
      mocks.chat.composerDrafts.topic = request.text;
      mocks.chat.composerDraftRevisions.topic = 2;
    }
    if (action === 'reset') {
      mocks.projectionEpoch += 1;
      mocks.chat.composerDraftRevisions = {};
    }
    if (action === 'new-target') {
      mocks.chat.operations = { topic: { sessionKey: 'topic', turnId: 'next', runState: 'streaming' } };
      owner.reconcile();
      await settle();
    }
    pending.resolve(accepted(request));
    expect(await work).toBe(true);
    expect(mocks.chat.setComposerDraft).not.toHaveBeenCalled();
    expect(mocks.chat.composerDrafts.topic).toBe(request.text);
    expect(mocks.saved).toEqual(expect.arrayContaining([
      expect.objectContaining({ confirmed: true, request: expect.objectContaining({ text: request.text }) }),
    ]));
  });

  it('does not clear identical composer text when explicitly checking an older original request', async () => {
    mocks.submit.mockRejectedValueOnce(new Error('lost response'));
    owner.bootstrap();
    await settle();
    expect(await owner.submit()).toBe(false);
    const original = mocks.submit.mock.calls[0][0];
    mocks.chat.operations = { topic: { sessionKey: 'topic', turnId: 'next', runState: 'streaming' } };
    owner.reconcile();
    await settle();
    expect(await owner.submit(turnDirectionKey('topic', 'turn'))).toBe(true);
    expect(mocks.submit.mock.calls[1][0]).toEqual(original);
    expect(mocks.chat.composerDrafts.topic).toBe(original.text);
    expect(mocks.chat.setComposerDraft).not.toHaveBeenCalled();
  });

  it('retains the draft on failure and restores one idempotency request across reopening', async () => {
    mocks.submit.mockRejectedValueOnce(new Error('lost response'));
    owner.bootstrap();
    await settle();
    expect(await owner.submit()).toBe(false);
    const first = mocks.submit.mock.calls[0][0];
    expect(mocks.chat.setComposerDraft).not.toHaveBeenCalled();
    mocks.list.mockResolvedValue(create(ListTurnDirectionsResponseSchema, { boundaryState: 'unavailable' }));
    owner.teardown();
    owner = createChatTurnDirectionsOwner();
    owner.bootstrap();
    await settle();
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    expect(await owner.submit()).toBe(true);
    expect(mocks.submit.mock.calls[1][0].clientIdempotencyKey).toBe(first.clientIdempotencyKey);
  });

  it('blocks attachment submission and a consumed boundary without creating another Turn', async () => {
    owner.bootstrap();
    await settle();
    mocks.chat.composerAttachments.topic = [{}];
    expect(await owner.submit()).toBe(false);
    mocks.chat.composerAttachments.topic = [];
    mocks.list.mockResolvedValue(create(ListTurnDirectionsResponseSchema, { boundaryState: 'unavailable' }));
    owner.reconcile();
    await settle();
    expect(await owner.submit()).toBe(false);
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(mocks.chat.setComposerDraft).not.toHaveBeenCalled();
  });

  it('selects the real active operation behind a terminal primary and excludes FIFO entries', async () => {
    mocks.chat.operations = {
      topic: { sessionKey: 'topic', turnId: 'terminal', runState: 'completed' },
      recovered: { sessionKey: 'topic', turnId: 'live', runState: 'replaying' },
      queue: { sessionKey: 'topic', turnId: 'queued', runState: 'streaming' },
    };
    mocks.chat.turnQueues.topic = { entries: [{ admitted_turn_id: 'queued' }] };
    owner.bootstrap();
    await settle();
    expect(mocks.list).toHaveBeenCalledWith('topic', 'live');
  });

  it('does not select an ambiguous parallel task', async () => {
    mocks.chat.operations = {
      one: { sessionKey: 'topic', turnId: 'one', runState: 'streaming' },
      two: { sessionKey: 'topic', turnId: 'two', runState: 'streaming' },
    };
    owner.bootstrap();
    await settle();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(await owner.submit()).toBe(false);
  });

  it('rejects a late command and read after the Session epoch changes', async () => {
    const pending = deferred<ReturnType<typeof accepted>>();
    mocks.submit.mockReturnValue(pending.promise);
    owner.bootstrap();
    await settle();
    const work = owner.submit();
    await settle();
    const request = mocks.submit.mock.calls[0][0];
    owner.teardown();
    mocks.session.sessionEpoch = 2;
    mocks.session.currentUser.actorPtid = 'other';
    pending.resolve(accepted(request));
    expect(await work).toBe(false);
    expect(useChatTurnDirectionsStore.getState().records).toEqual({});
    expect(mocks.chat.setComposerDraft).not.toHaveBeenCalled();
  });

  it('keeps a withdrawal receipt over a stale list begun before withdrawal', async () => {
    const direction = accepted({
      ...mocks.submit.mock.calls[0]?.[0], conversationId: 'topic', turnId: 'turn',
      attemptId: 'attempt', toolBatchId: 'batch', text: 'retained original text',
    } as SubmitTurnDirectionRequest).direction;
    mocks.list.mockResolvedValue({ ...boundary(), directions: [direction] });
    mocks.cancel.mockResolvedValue({ direction: { ...direction, status: 'cancelled' } });
    owner.bootstrap();
    await settle();
    const stale = deferred<ReturnType<typeof boundary>>();
    mocks.list.mockReturnValueOnce(stale.promise);
    owner.reconcile();
    const work = owner.withdraw('direction');
    await settle();
    const key = useChatTurnDirectionsStore.getState().targetKey!;
    expect(useChatTurnDirectionsStore.getState().records[key].response?.directions[0].status).toBe('cancelled');
    mocks.list.mockResolvedValue({ ...boundary(), directions: [{ ...direction, status: 'cancelled' }] });
    stale.resolve({ ...boundary(), directions: [direction] });
    await work;
    expect(useChatTurnDirectionsStore.getState().records[key].response?.directions[0]).toMatchObject({
      status: 'cancelled', text: 'retained original text',
    });
  });

  it('restores an unconfirmed original request when its Topic is selected after hydration', async () => {
    mocks.submit.mockRejectedValueOnce(new Error('lost response'));
    owner.bootstrap();
    await settle();
    await owner.submit();
    const original = mocks.submit.mock.calls[0][0];
    owner.teardown();
    mocks.chat.currentSessionKey = 'other';
    owner = createChatTurnDirectionsOwner();
    owner.bootstrap();
    await settle();
    mocks.list.mockResolvedValue(create(ListTurnDirectionsResponseSchema, { boundaryState: 'unavailable' }));
    mocks.chat.currentSessionKey = 'topic';
    owner.reconcile();
    await settle();
    const key = turnDirectionKey('topic', 'turn');
    expect(useChatTurnDirectionsStore.getState().records[key].retryText).toBe(original.text);
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    expect(await owner.submit()).toBe(true);
    expect(mocks.submit.mock.calls[1][0]).toEqual(original);
  });

  it('retains and withdraws the original pending direction after a new Turn starts and the process reopens', async () => {
    owner.bootstrap();
    await settle();
    await owner.submit();
    const request = mocks.submit.mock.calls[0][0];
    const direction = accepted(request).direction;
    owner.teardown();
    mocks.chat.operations = { topic: { sessionKey: 'topic', turnId: 'next', runState: 'streaming' } };
    mocks.list.mockImplementation(async (_topic, turnId) => turnId === 'turn'
      ? { ...boundary(), boundaryState: 'unavailable', directions: [direction] } : boundary());
    mocks.cancel.mockResolvedValue({ direction: { ...direction, status: 'cancelled' } });
    owner = createChatTurnDirectionsOwner();
    owner.bootstrap();
    await settle();
    const key = turnDirectionKey('topic', 'turn');
    expect(useChatTurnDirectionsStore.getState().targetKey).toBe(turnDirectionKey('topic', 'next'));
    expect(useChatTurnDirectionsStore.getState().records[key].response?.directions[0]).toEqual(direction);
    const work = owner.withdraw('direction', key);
    await settle();
    expect(mocks.cancel).toHaveBeenCalledWith('topic', 'turn', 'direction');
    mocks.list.mockImplementation(async (_topic, turnId) => turnId === 'turn'
      ? { ...boundary(), boundaryState: 'unavailable', directions: [{ ...direction, status: 'cancelled' }] } : boundary());
    await work;
    expect(mocks.submit).toHaveBeenCalledTimes(1);
  });

  it('checks an older unconfirmed Turn without using the newer composer or another boundary', async () => {
    mocks.submit.mockRejectedValueOnce(new Error('lost response'));
    owner.bootstrap();
    await settle();
    await owner.submit();
    const original = mocks.submit.mock.calls[0][0];
    mocks.chat.composerDrafts.topic = 'new draft for the next Turn';
    mocks.chat.operations = { topic: { sessionKey: 'topic', turnId: 'next', runState: 'streaming' } };
    owner.reconcile();
    await settle();
    expect(await owner.submit(turnDirectionKey('topic', 'turn'))).toBe(true);
    expect(mocks.submit.mock.calls[1][0]).toEqual(original);
    expect(mocks.chat.setComposerDraft).not.toHaveBeenCalled();
  });

  it('reads a trailing original state when a matching event arrives during a stale list', async () => {
    owner.bootstrap();
    await settle();
    const stale = deferred<ReturnType<typeof boundary>>();
    mocks.list.mockReturnValueOnce(stale.promise);
    owner.reconcile();
    owner.consume({
      ptid: 'actor', conversationId: 'topic', event: 'turn_direction_applied',
      streamId: 'stream', streamGeneration: 1, agentId: 'agent', timestampMs: Date.now(),
      data: { turnId: 'turn' }, sourceDelivery: { stationPeerId: 'station', sessionEpoch: 1 },
    } as AgentTurnStreamEventPayload);
    const applied = { ...boundary(), boundaryState: 'unavailable' };
    mocks.list.mockResolvedValue(applied);
    stale.resolve(boundary());
    await settle();
    expect(useChatTurnDirectionsStore.getState().records[turnDirectionKey('topic', 'turn')].response)
      .toEqual(applied);
    expect(mocks.list).toHaveBeenCalledTimes(3);
  });

  it('bounds retained Topic readback and never submits restored tickets automatically', async () => {
    mocks.saved = Array.from({ length: 5 }, (_, index) => ({
      request: toJson(SubmitTurnDirectionRequestSchema, create(SubmitTurnDirectionRequestSchema, {
        conversationId: 'topic', turnId: `old-${index}`, attemptId: 'attempt', toolBatchId: 'batch',
        boundaryIteration: 1, clientIdempotencyKey: `key-${index}`, text: `original ${index}`,
      })), confirmed: true,
    }));
    const pending = Array.from({ length: 6 }, () => deferred<ReturnType<typeof boundary>>());
    mocks.list.mockImplementation(() => pending[mocks.list.mock.calls.length - 1].promise);
    owner.bootstrap();
    await settle();
    expect(mocks.list).toHaveBeenCalledTimes(2);
    pending[0].resolve(boundary());
    await settle();
    expect(mocks.list).toHaveBeenCalledTimes(3);
    owner.teardown();
    for (const read of pending) read.resolve(boundary());
    await settle();
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(useChatTurnDirectionsStore.getState().records).toEqual({});
  });
});
