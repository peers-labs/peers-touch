import { create } from '@bufbuild/protobuf';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentSchema, ConversationSchema } from '../../gen/proto/domain/agent/agent_pb';
import { AgentDraftPayloadSchema, AgentViewCheckpointSchema } from '../../gen/proto/domain/mobile/reliability_pb';
import type { MobileAgentRuntimeSnapshot } from '../../runtimes/agentRuntime';

const fixture = vi.hoisted(() => ({
  snapshot: null as MobileAgentRuntimeSnapshot | null,
  listeners: new Set<() => void>(),
  prepare: vi.fn(), selectConversation: vi.fn(), selectAgent: vi.fn(), saveView: vi.fn(async () => {}),
  rename: vi.fn(), archive: vi.fn(), deleteConversations: vi.fn(),
  pin: vi.fn(async () => {}), reorder: vi.fn(async () => {}),
  reminders: vi.fn(async () => {}), reminder: vi.fn(async () => {}), refreshReminders: vi.fn(async () => {}),
  recover: vi.fn(async () => {}),
}));
vi.mock('../../runtimes/agentRuntime', () => ({
  mobileAgentRuntime: {
    getSnapshot: () => fixture.snapshot!,
    subscribe: (listener: () => void) => { fixture.listeners.add(listener); return () => fixture.listeners.delete(listener); },
    prepareManagement: fixture.prepare, selectConversation: fixture.selectConversation, selectAgent: fixture.selectAgent,
    saveView: fixture.saveView, closeArtifact: vi.fn(), closeToolView: vi.fn(),
    closeReminder: vi.fn(), readReminders: fixture.reminders, readReminder: fixture.reminder,
    refreshReminders: fixture.refreshReminders,
    updateConversation: fixture.rename, archiveConversation: fixture.archive, deleteConversations: fixture.deleteConversations,
    pinConversation: fixture.pin, reorderConversations: fixture.reorder,
    search: vi.fn(), nextSearchPage: vi.fn(), retrySearch: vi.fn(),
    recover: fixture.recover,
  },
}));
const emit = (changes: Partial<MobileAgentRuntimeSnapshot> = {}) => {
  fixture.snapshot = { ...fixture.snapshot!, ...changes };
  fixture.listeners.forEach(listener => listener());
};
beforeEach(async () => {
  vi.resetModules(); vi.clearAllMocks(); fixture.listeners.clear();
  fixture.snapshot = {
    session: { actorRef: { ptid: 'alice' }, stationPeerId: 's1', stationUrl: 'https://station.example',
      deviceId: 'd1', sessionId: 'session', lifecycleGeneration: 1, authenticatedAt: 1 },
    generation: 1, phase: 'ready', error: '',
    agents: [create(AgentSchema, { agentId: 'peer', name: '小派', builtinKey: 'peer', ownerActorPtid: 'alice', version: 1n }),
      create(AgentSchema, { agentId: 'ordinary', name: '译者', ownerActorPtid: 'alice', version: 1n })],
    conversations: [create(ConversationSchema, { agentId: 'ordinary', conversationId: 'c1', actorPtid: 'alice', status: 'active' })],
    selectedAgentId: 'ordinary', selectedConversationId: 'c1', submitting: false,
    messages: {}, queue: {}, events: {}, readings: {}, models: [], runtimeDefault: undefined,
    drafts: { c1: create(AgentDraftPayloadSchema, { requestSnapshot: { userInput: '原工作草稿' } }) },
  };
  fixture.selectConversation.mockImplementation(async (id: string) => {
    const conversation = fixture.snapshot!.conversations.find(item => item.conversationId === id)!;
    emit({ selectedAgentId: conversation.agentId, selectedConversationId: id });
  });
  fixture.selectAgent.mockImplementation(async (id: string) => emit({ selectedAgentId: id, selectedConversationId: '' }));
  fixture.prepare.mockImplementation(async () => {
    emit({ conversations: [...fixture.snapshot!.conversations,
      create(ConversationSchema, { agentId: 'peer', conversationId: 'peer-work', actorPtid: 'alice', status: 'active' })],
      drafts: { ...fixture.snapshot!.drafts, 'peer-work': create(AgentDraftPayloadSchema, { requestSnapshot: { userInput: '新的要求' } }) } });
    return 'peer-work';
  });
});

/**
 * A fresh dynamic import is a process cold start: the first ready pass consumes
 * the cold-boot token and skips deep restore. To exercise the warm-restore
 * contract (runtime graph restart inside the same process), consume that first
 * pass, deactivate the identity, then re-activate with the checkpoint present.
 */
const warmRestoreEmit = (changes: Partial<MobileAgentRuntimeSnapshot> = {}) => {
  const session = fixture.snapshot!.session!;
  emit();
  emit({ session: null });
  emit({ session, ...changes });
};
describe('Mobile management presentation intent', () => {
  it('syncs original models and closes only the current AI layer while keeping the unsent draft', async () => {
    const { AvailableModelInfoSchema } = await import('../../gen/proto/domain/agent/provider_pb');
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit();
    fixture.recover.mockImplementationOnce(async () => {
      emit({ models: [create(AvailableModelInfoSchema, { providerId: 'ark', id: 'model', enabled: true })] });
    });
    dispatch({ type: 'overlay', value: { kind: 'ai' } });
    dispatch({ type: 'restore-models' });
    await vi.waitFor(() => expect(read().overlay.kind).toBe('none'));
    expect(fixture.recover).toHaveBeenCalledOnce();
    expect(read().topics.find(topic => topic.id === 'c1')?.draft).toBe('原工作草稿');
  });
  it('keeps failed sync in the same layer and never fabricates a model or loses input', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit();
    fixture.recover.mockRejectedValueOnce(new Error('original sync failed'));
    dispatch({ type: 'overlay', value: { kind: 'ai' } });
    dispatch({ type: 'restore-models' });
    await vi.waitFor(() => expect(read().error).toBe('original sync failed'));
    expect(read().overlay.kind).toBe('ai');
    expect(read().modelsAvailable).toBe(false);
    expect(read().topics.find(topic => topic.id === 'c1')?.draft).toBe('原工作草稿');
  });
  it('does not close a later layer when an old model synchronization finishes', async () => {
    const { AvailableModelInfoSchema } = await import('../../gen/proto/domain/agent/provider_pb');
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit();
    let finish!: () => void;
    fixture.recover.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    dispatch({ type: 'overlay', value: { kind: 'ai' } });
    dispatch({ type: 'restore-models' });
    dispatch({ type: 'overlay', value: { kind: 'rename' } });
    emit({ models: [create(AvailableModelInfoSchema, { providerId: 'ark', id: 'model', enabled: true })] });
    finish();
    await Promise.resolve();
    expect(read().overlay.kind).toBe('rename');
  });
  it('keeps an empty original model directory unavailable after sync', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit();
    dispatch({ type: 'overlay', value: { kind: 'ai' } });
    dispatch({ type: 'restore-models' });
    await vi.waitFor(() => expect(read().error).toBe('mobile.agent.modelUnavailable'));
    expect(read().overlay.kind).toBe('ai');
    expect(read().modelsAvailable).toBe(false);
  });
  it('reads reminders on entry and reopen and preserves original identity when preparing management', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit({ reminders: {
      phase: 'ready', error: '', page: 1, nextPage: 0,
      jobs: [create((await import('../../gen/proto/domain/agent/agent_pb')).ScheduledJobSchema, {
        jobId: 'job-1', agentId: 'ordinary', conversationId: 'c1', name: '摘要', revision: 4n,
        scheduleKind: 2, intervalSec: 60n,
      })],
    } });
    dispatch({ type: 'open-page', page: 'reminders' });
    expect(fixture.reminders).toHaveBeenCalledOnce();
    dispatch({ type: 'overlay', value: { kind: 'task', taskId: 'job-1' } });
    expect(fixture.reminder).toHaveBeenCalledWith('job-1');
    dispatch({ type: 'back' });
    dispatch({ type: 'overlay', value: { kind: 'task', taskId: 'job-1' } });
    expect(fixture.reminder).toHaveBeenCalledTimes(2);
    dispatch({ type: 'prepare-management', purpose: 'task', target: 'job-1' });
    dispatch({ type: 'field', field: 'managementDraft', value: '把提醒改到三点' });
    dispatch({ type: 'submit-management' });
    await vi.waitFor(() => expect(read().page).toBe('conversation'));
    expect(fixture.prepare).toHaveBeenCalledWith('把提醒改到三点', { kind: 'reminder', id: 'job-1' }, undefined);
    dispatch({ type: 'return-to-origin' });
    await vi.waitFor(() => expect(read().page).toBe('reminders'));
    expect(fixture.refreshReminders).toHaveBeenCalledOnce();
    expect(read().topics.find(topic => topic.id === 'c1')?.draft).toBe('原工作草稿');
  });
  it('pins the original topic and never submits a filtered Tasks order', async () => {
    const { dispatchMobileAgent: dispatch } = await import('./agentViewStore');
    emit();
    dispatch({ type: 'pin-task', id: 'c1', pinned: true });
    expect(fixture.pin).toHaveBeenCalledWith('c1', true);
    dispatch({ type: 'toggle-attention' });
    dispatch({ type: 'reorder-tasks', region: 'unpinned', ids: ['c1'] });
    expect(fixture.reorder).not.toHaveBeenCalled();
    dispatch({ type: 'toggle-attention' });
    dispatch({ type: 'toggle-search' });
    dispatch({ type: 'reorder-tasks', region: 'unpinned', ids: ['c1'] });
    expect(fixture.reorder).not.toHaveBeenCalled();
    dispatch({ type: 'toggle-search' });
    dispatch({ type: 'reorder-tasks', region: 'unpinned', ids: ['c1'] });
    expect(fixture.reorder).toHaveBeenCalledWith('unpinned', ['c1']);
  });
  it('does not close a later rename form when the previous name command completes', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit();
    let finish!: () => void;
    fixture.rename.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    dispatch({ type: 'overlay', value: { kind: 'rename' } });
    dispatch({ type: 'field', field: 'formName', value: '提交的名字' });
    dispatch({ type: 'rename-topic' });
    dispatch({ type: 'field', field: 'formName', value: '后续修改' });
    finish();
    await Promise.resolve();
    expect(fixture.rename).toHaveBeenCalledWith('c1', '提交的名字');
    expect(read()).toMatchObject({ overlay: { kind: 'rename' }, formName: '后续修改' });
  });
  it('keeps a new page when an archive command completes later', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit();
    let finish!: () => void;
    fixture.archive.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    dispatch({ type: 'archive-topic' });
    dispatch({ type: 'open-profile', id: 'ordinary' });
    finish();
    await Promise.resolve();
    expect(fixture.archive).toHaveBeenCalledWith('c1');
    expect(read()).toMatchObject({ page: 'profile', profileAgentId: 'ordinary' });
  });
  it('returns to Tasks after confirmed deletion and removes invalid Back entries', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit({ viewCheckpoint: create(AgentViewCheckpointSchema, {
      current: { page: 'conversation', agentId: 'ordinary', conversationId: 'c1' },
      backStack: [{ page: 'files', agentId: 'ordinary', conversationId: 'c1' }],
    }) });
    fixture.deleteConversations.mockImplementationOnce(async () => {
      emit({ conversations: [], selectedConversationId: '', messages: {}, drafts: {} });
    });
    dispatch({ type: 'overlay', value: { kind: 'delete-topic' } });
    dispatch({ type: 'delete-topic' });
    await vi.waitFor(() => expect(read()).toMatchObject({
      page: 'home', homePane: 'tasks', topicId: '', overlay: { kind: 'none' }, navigation: [],
    }));
    expect(fixture.deleteConversations).toHaveBeenCalledWith(['c1']);
  });
  it('does not deep-restore the Agent checkpoint on a process cold start', async () => {
    const { readMobileAgentView: read } = await import('./agentViewStore');
    emit({ viewCheckpoint: create(AgentViewCheckpointSchema, {
      current: { page: 'conversation', agentId: 'ordinary', conversationId: 'c1' }, homePane: 'tasks',
      backStack: [{ page: 'home', agentId: 'ordinary' }], activePrimary: true,
    }) });
    expect(read()).toMatchObject({ page: 'home', navigation: [] });
    expect(read().page).not.toBe('conversation');
  });
  it('dismisses a projected error and keeps it hidden until a different error arrives', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit({ error: 'mobile.agent.directoryStreamFailed' });
    expect(read().error).toBe('mobile.agent.directoryStreamFailed');
    dispatch({ type: 'notice', value: '' });
    expect(read().error).toBe('');
    // The runtime re-emits the same underlying error on a later snapshot.
    emit({ error: 'mobile.agent.directoryStreamFailed' });
    expect(read().error).toBe('');
    // A new, different failure must surface again.
    emit({ error: 'mobile.agent.streamUnavailable' });
    expect(read().error).toBe('mobile.agent.streamUnavailable');
    // After recovery clears the error, the same code is armed to show again.
    dispatch({ type: 'notice', value: '' });
    emit({ error: '' });
    expect(read().error).toBe('');
    emit({ error: 'mobile.agent.directoryStreamFailed' });
    expect(read().error).toBe('mobile.agent.directoryStreamFailed');
  });
  it('still opens the topic page when selection rejects and surfaces the error', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    fixture.selectConversation.mockRejectedValueOnce(new Error('mobile.agent.reconcileRequired'));
    dispatch({ type: 'open-topic', id: 'c1' });
    await vi.waitFor(() => expect(read().page).toBe('conversation'));
    expect(read().error).toBe('mobile.agent.reconcileRequired');
  });
  it('restores the warm page and bounded Back stack without opening an approval or resubmitting', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    warmRestoreEmit({ viewCheckpoint: create(AgentViewCheckpointSchema, {
      current: { page: 'conversation', agentId: 'ordinary', conversationId: 'c1' }, homePane: 'tasks',
      backStack: [{ page: 'home', agentId: 'ordinary' }], activePrimary: true,
    }) });
    expect(read()).toMatchObject({ page: 'conversation', agentId: 'ordinary', topicId: 'c1',
      homePane: 'tasks', overlay: { kind: 'none' }, navigation: [{ page: 'home', agentId: 'ordinary' }] });
    expect(fixture.prepare).not.toHaveBeenCalled();
    dispatch({ type: 'back' });
    await vi.waitFor(() => expect(read()).toMatchObject({ page: 'home', topicId: '', navigation: [] }));
  });
  it('captures the prior topic before a runtime update and restores it on Back', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    warmRestoreEmit({ viewCheckpoint: create(AgentViewCheckpointSchema, {
      current: { page: 'conversation', agentId: 'ordinary', conversationId: 'c1' }, homePane: 'tasks',
    }), conversations: [...fixture.snapshot!.conversations, create(ConversationSchema, {
      agentId: 'ordinary', conversationId: 'c2', actorPtid: 'alice', status: 'active',
    })] });
    dispatch({ type: 'open-topic', id: 'c2' });
    await vi.waitFor(() => expect(read().topicId).toBe('c2'));
    expect(read().navigation.at(-1)).toMatchObject({ page: 'conversation', topicId: 'c1' });
    dispatch({ type: 'back' });
    await vi.waitFor(() => expect(read().topicId).toBe('c1'));
  });
  it('keeps the newer open-topic intent when an older read completes later', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit({ conversations: [...fixture.snapshot!.conversations, ...['c2', 'c3'].map(conversationId =>
      create(ConversationSchema, { agentId: 'ordinary', conversationId, actorPtid: 'alice', status: 'active' }))] });
    let finish!: () => void;
    fixture.selectConversation.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    dispatch({ type: 'open-topic', id: 'c2' });
    dispatch({ type: 'open-topic', id: 'c3' });
    await vi.waitFor(() => expect(read().topicId).toBe('c3'));
    finish();
    await Promise.resolve();
    expect(read().topicId).toBe('c3');
  });
  it('clears the old navigation and ignores an old read on actor replacement', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit();
    let finish!: () => void;
    fixture.selectConversation.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    dispatch({ type: 'open-topic', id: 'c1' });
    emit({ session: { ...fixture.snapshot!.session!, actorRef: { ptid: 'bob' } }, generation: 2,
      selectedAgentId: '', selectedConversationId: '', agents: [], conversations: [], drafts: {} });
    finish();
    await Promise.resolve();
    expect(read()).toMatchObject({ page: 'home', topicId: '', navigation: [], actor: { id: 'bob' } });
  });
  it('keeps Continue as draft preparation and returns to the exact source without losing its draft', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit();
    dispatch({ type: 'open-profile', id: 'ordinary' });
    dispatch({ type: 'prepare-management', purpose: 'adjust', target: 'ordinary' });
    dispatch({ type: 'field', field: 'managementDraft', value: '新的要求' });
    dispatch({ type: 'submit-management' });
    await vi.waitFor(() => expect(read()).toMatchObject({ page: 'conversation', topicId: 'peer-work',
      managementOrigin: { location: { page: 'profile', profileAgentId: 'ordinary', topicId: 'c1' } } }));
    expect(fixture.prepare).toHaveBeenCalledWith('新的要求', { kind: 'agent', id: 'ordinary' }, undefined);
    expect(fixture.snapshot!.drafts.c1.requestSnapshot?.userInput).toBe('原工作草稿');
    expect(fixture.saveView).toHaveBeenLastCalledWith(expect.objectContaining({
      managementOrigin: expect.objectContaining({ page: 'profile', profileAgentId: 'ordinary', conversationId: 'c1' }),
    }));
    dispatch({ type: 'return-to-origin' });
    await vi.waitFor(() => expect(read()).toMatchObject({ page: 'profile', profileAgentId: 'ordinary',
      topicId: 'c1', managementOrigin: undefined }));
  });
  it('returns to the directory when the original Agent was deleted without reading that object', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit(); dispatch({ type: 'open-profile', id: 'ordinary' });
    dispatch({ type: 'ask-management', request: '调整原助手', target: 'ordinary', isolated: true });
    await vi.waitFor(() => expect(read().topicId).toBe('peer-work'));
    emit({ agents: fixture.snapshot!.agents.filter(item => item.agentId !== 'ordinary'),
      conversations: fixture.snapshot!.conversations.filter(item => item.agentId !== 'ordinary') });
    fixture.selectConversation.mockClear();
    dispatch({ type: 'return-to-origin' });
    await vi.waitFor(() => expect(read()).toMatchObject({ page: 'home', managementOrigin: undefined, navigation: [] }));
    expect(fixture.selectConversation).not.toHaveBeenCalled();
  });
  it('does not replace another navigation with a late prepared management draft', async () => {
    const { dispatchMobileAgent: dispatch, readMobileAgentView: read } = await import('./agentViewStore');
    emit();
    let finish!: (id: string) => void;
    fixture.prepare.mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve; }));
    dispatch({ type: 'ask-management', request: '调整原助手', isolated: true });
    dispatch({ type: 'open-profile', id: 'ordinary' });
    finish('late-work');
    await vi.waitFor(() => expect(read().page).toBe('profile'));
    await Promise.resolve();
    expect(fixture.selectConversation).not.toHaveBeenCalled();
    expect(read().managementOrigin).toBeUndefined();
  });
  it('restores only the validated typed management source and bounded navigation on warm reactivation', async () => {
    const { readMobileAgentView: read } = await import('./agentViewStore');
    warmRestoreEmit({ viewCheckpoint: create(AgentViewCheckpointSchema, {
      current: { page: 'profile', agentId: 'ordinary', conversationId: 'c1', profileAgentId: 'ordinary' },
      homePane: 'agents', managementOrigin: { page: 'home', agentId: 'ordinary' },
      managementBackStack: [{ page: 'home', agentId: 'ordinary' }],
    }) });
    expect(read().managementOrigin).toMatchObject({ location: { page: 'home', agentId: 'ordinary' },
      navigation: [{ page: 'home', agentId: 'ordinary' }] });
    emit({ session: { ...fixture.snapshot!.session!, actorRef: { ptid: 'bob' } }, generation: 2,
      selectedAgentId: '', selectedConversationId: '', agents: [], conversations: [], drafts: {}, viewCheckpoint: undefined });
    expect(read().managementOrigin).toBeUndefined();
  });
});
