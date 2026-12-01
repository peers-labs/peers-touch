import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentMessage } from '../services/desktop_api';
const state = vi.hoisted(() => ({
  epoch: 1, getChild: vi.fn(), getMessages: vi.fn(), abandon: vi.fn(),
}));
vi.mock('../services/desktop_api', async (original) => ({
  ...await original<typeof import('../services/desktop_api')>(),
  api: { getAgentConversation: state.getChild, listAgentConversationMessages: state.getMessages },
}));
vi.mock('./session', () => ({ useSessionStore: { getState: () => ({ sessionEpoch: state.epoch }) } }));
vi.mock('../runtimes/toolRuntime', () => ({
  toolRuntime: { getProjection: () => undefined, abandonUnknownReceipts: state.abandon },
  resolveToolCallProjection: (tool: unknown) => tool,
}));
import { useChatStore } from './chat';
import { resolveTurnReceiptRecovery, usePortalStore } from './portal';

const childMessage: AgentMessage = {
  message_id: 'child-message', conversation_id: 'child', turn_id: 'child-turn', role: 'user',
  status: 'completed', content: 'actual delegated input', seq: 1, created_at: '', updated_at: '',
};
beforeEach(() => {
  vi.clearAllMocks(); state.epoch = 1;
  usePortalStore.getState().close();
  useChatStore.setState({ currentSessionKey: 'parent', composerDrafts: { parent: 'keep my draft' }, messages: [{
    id: 'parent-message', role: 'assistant', content: '', timestamp: 1, turnId: 'parent-turn',
    toolCalls: [{ id: 'delegate', name: 'delegate_task', result: JSON.stringify([{
      TaskID: 'label', ParentTurnID: 'parent-turn', ChildConversationID: 'child', ChildTurnID: 'child-turn',
      TaskDescription: 'Read the file', Status: 'failed', ResultSummary: 'provider refused',
    }]) }],
  }] });
  state.getChild.mockResolvedValue({ conversation_id: 'child', parent_id: 'parent', status: 'active' });
  state.getMessages.mockResolvedValue({ messages: [childMessage], next_cursor: 0, has_more: false });
});
function open() { usePortalStore.getState().openDelegatedExecution('parent-message', 'delegate', 'label'); }

describe('original parent to child execution projection', () => {
  it('keeps child diagnostics read-only and fences parent receipt actions after navigation or account changes', async () => {
    usePortalStore.getState().openTurnDetails('parent-message', 'child-turn');
    const childView = usePortalStore.getState().activeView;
    if (childView?.type !== 'turnDetails') throw new Error('Missing child diagnostic view');
    expect(resolveTurnReceiptRecovery(childView)).toBeUndefined();
    expect(state.abandon).not.toHaveBeenCalled();
    usePortalStore.getState().openTurnDetails('parent-message', 'parent-turn');
    const parentView = usePortalStore.getState().activeView;
    if (parentView?.type !== 'turnDetails') throw new Error('Missing parent diagnostic view');
    const recover = resolveTurnReceiptRecovery(parentView)!;
    await recover();
    expect(state.abandon).toHaveBeenCalledWith('parent-turn');
    state.epoch++;
    await expect(recover()).rejects.toThrow('turnDiagnosticsIdentityMismatch');
    state.epoch--;
    usePortalStore.getState().close();
    await expect(recover()).rejects.toThrow('turnDiagnosticsIdentityMismatch');
    expect(state.abandon).toHaveBeenCalledTimes(1);
  });
  it('reads the persisted child of a failed task and preserves the parent draft and selection', async () => {
    open();
    await vi.waitFor(() => expect(usePortalStore.getState().delegatedExecution?.messages).toEqual([childMessage]));
    expect(state.getChild).toHaveBeenCalledWith('child');
    expect(state.getMessages).toHaveBeenCalledWith({ conversation_id: 'child', after_seq: undefined, limit: 100 });
    expect(useChatStore.getState().currentSessionKey).toBe('parent');
    expect(useChatStore.getState().composerDrafts.parent).toBe('keep my draft');
    usePortalStore.getState().goBack();
    expect(usePortalStore.getState().activeView).toBeNull();
    expect(usePortalStore.getState().delegatedExecution).toBeNull();
  });
  it('rejects a foreign parent and mismatched message owner', async () => {
    state.getChild.mockResolvedValueOnce({ conversation_id: 'child', parent_id: 'other', status: 'active' });
    open();
    await vi.waitFor(() => expect(usePortalStore.getState().delegatedExecution?.error).toContain('identityMismatch'));
    expect(state.getMessages).not.toHaveBeenCalled();
    state.getMessages.mockResolvedValueOnce({ messages: [{ ...childMessage, conversation_id: 'foreign' }], next_cursor: 0, has_more: false });
    open();
    await vi.waitFor(() => expect(usePortalStore.getState().delegatedExecution?.error).toContain('identityMismatch'));
    expect(usePortalStore.getState().delegatedExecution?.messages).toEqual([]);
  });
  it('fences late reads after close, Topic replacement and account replacement', async () => {
    for (const replace of [
      () => usePortalStore.getState().close(),
      () => useChatStore.setState({ currentSessionKey: 'other' }),
      () => { state.epoch++; },
    ]) {
      useChatStore.setState({ currentSessionKey: 'parent' });
      let release!: (value: unknown) => void;
      state.getChild.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
      open(); replace();
      release({ conversation_id: 'child', parent_id: 'parent', status: 'active' });
      await Promise.resolve(); await Promise.resolve();
      expect(state.getMessages).not.toHaveBeenCalled();
    }
  });
  it('uses the real page cursor and returns from turn details to the child records', async () => {
    state.getMessages.mockResolvedValueOnce({ messages: [childMessage], next_cursor: 1, has_more: true });
    open();
    await vi.waitFor(() => expect(usePortalStore.getState().delegatedExecution?.hasMore).toBe(true));
    const next = { ...childMessage, message_id: 'reply', role: 'assistant', content: 'actual result', seq: 2 };
    state.getMessages.mockResolvedValueOnce({ messages: [next], next_cursor: 0, has_more: false });
    await usePortalStore.getState().loadDelegatedExecution(true);
    expect(state.getMessages).toHaveBeenLastCalledWith({ conversation_id: 'child', after_seq: 1, limit: 100 });
    expect(usePortalStore.getState().delegatedExecution?.messages).toEqual([childMessage, next]);
    usePortalStore.getState().openTurnDetails('parent-message', 'child-turn');
    usePortalStore.getState().goBack();
    expect(usePortalStore.getState().activeView?.type).toBe('delegatedExecution');
  });
  it('rejects a nonadvancing page and keeps the original records bounded', async () => {
    state.getMessages.mockResolvedValueOnce({ messages: [childMessage], next_cursor: 0, has_more: true });
    open();
    await vi.waitFor(() => expect(usePortalStore.getState().delegatedExecution?.error).toContain('identityMismatch'));
    expect(usePortalStore.getState().delegatedExecution?.messages).toEqual([]);
    const page = (start: number) => Array.from({ length: 100 }, (_, index) => ({
      ...childMessage, message_id: `row-${start + index}`, seq: start + index,
    }));
    state.getMessages.mockResolvedValueOnce({ messages: page(1), next_cursor: 100, has_more: true });
    open();
    await vi.waitFor(() => expect(usePortalStore.getState().delegatedExecution?.cursor).toBe(100));
    state.getMessages.mockResolvedValueOnce({ messages: page(101), next_cursor: 200, has_more: true });
    await usePortalStore.getState().loadDelegatedExecution(true);
    state.getMessages.mockResolvedValueOnce({ messages: page(201), next_cursor: 0, has_more: false });
    await usePortalStore.getState().loadDelegatedExecution(true);
    expect(usePortalStore.getState().delegatedExecution?.messages).toHaveLength(200);
    expect(usePortalStore.getState().delegatedExecution?.messages[0].seq).toBe(101);
  });
});
