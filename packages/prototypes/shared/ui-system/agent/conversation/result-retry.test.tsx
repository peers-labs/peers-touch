import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { INITIAL_PROVIDERS, modelKey } from '../../ai-catalog';
import { DEFAULT_PREFS, makeTranslate, setPrefs } from '../../prefs';
import { ConversationPane } from './ConversationPane';
import { emptyDraft } from './composer-state';
import { useConversations } from './useConversations';
import { CONVERSATION_STORAGE_KEY, createWorkspace, sessionKey } from './workspace-state';

let root: Root;
let mount: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 0));
  localStorage.clear();
  setPrefs(DEFAULT_PREFS);
  const workspace = createWorkspace();
  workspace.selectedByAgent['agent-dogfood'] = 'topic-dogfood';
  localStorage.setItem(CONVERSATION_STORAGE_KEY, JSON.stringify(workspace));
  mount = document.createElement('div');
  document.body.append(mount);
  root = createRoot(mount);
});
afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('saved result regeneration through the real conversation owner', () => {
  it('places the request index to the left of the message list and opens right', async () => {
    const catalog = { providers: structuredClone(INITIAL_PROVIDERS), defaultModel: modelKey('openai', 'gpt-5.4') };
    function Host() {
      const controller = useConversations('agent-dogfood', [], catalog);
      return <UIProvider><ConversationPane topicId={controller.topicId} topicTitle="Result" agentId="agent-dogfood"
        controller={controller} extensions={[]} catalog={catalog} /></UIProvider>;
    }
    await act(async () => root.render(<Host />));
    const reading = mount.querySelector<HTMLElement>('.pa-conversation-reading')!;
    const index = reading.querySelector<HTMLElement>('[data-pt-conversation-index]')!;
    const messageList = reading.querySelector<HTMLElement>('.pa-message-list')!;
    expect(index).not.toBeNull();
    expect(index.dataset.placement).toBe('right');
    // The dot lane is the in-flow predecessor of the message scroll area.
    expect(index.compareDocumentPosition(messageList) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it.each(['zh-CN', 'en'] as const)('explains the disabled legacy result in %s without queueing a replacement', async locale => {
    setPrefs({ locale });
    const catalog = { providers: structuredClone(INITIAL_PROVIDERS), defaultModel: modelKey('openai', 'gpt-5.4') };
    function Host() {
      const controller = useConversations('agent-dogfood', [], catalog);
      return <UIProvider><ConversationPane topicId={controller.topicId} topicTitle="Result" agentId="agent-dogfood"
        controller={controller} extensions={[]} catalog={catalog} /></UIProvider>;
    }
    await act(async () => root.render(<Host />));
    const retry = mount.querySelector<HTMLButtonElement>('[data-action-id="agent.result.retry.m-assistant-1"]')!;
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.title).toBe(makeTranslate(locale)('agent.result.retryUnavailable.missing-context'));
    await act(async () => retry.click());
    const persisted = JSON.parse(localStorage.getItem(CONVERSATION_STORAGE_KEY)!);
    expect(persisted.sessions[sessionKey('agent-dogfood', 'topic-dogfood')].queue).toEqual([]);
  });
  it('rechecks availability and regenerates only the original snapshot after restoration', async () => {
    const workspace = createWorkspace();
    workspace.selectedByAgent['agent-dogfood'] = 'topic-dogfood';
    const key = sessionKey('agent-dogfood', 'topic-dogfood');
    const original = { ...emptyDraft(['original-extension']), text: 'original prompt',
      workspaceId: 'original-workspace', modelId: modelKey('anthropic', 'claude-sonnet-4') };
    workspace.sessions[key].messages = workspace.sessions[key].messages.map(message =>
      message.id === 'm-user-1' ? { ...message, requestDraft: original } : message);
    workspace.sessions[key].draft.text = 'keep current draft';
    localStorage.setItem(CONVERSATION_STORAGE_KEY, JSON.stringify(workspace));
    const catalog = { providers: structuredClone(INITIAL_PROVIDERS), defaultModel: modelKey('openai', 'gpt-5.4') };
    function Host() {
      const controller = useConversations('agent-dogfood', [], catalog);
      return <UIProvider><ConversationPane topicId={controller.topicId} topicTitle="Result" agentId="agent-dogfood"
        controller={controller} extensions={[]} catalog={catalog} /></UIProvider>;
    }
    await act(async () => root.render(<Host />));
    const retry = () => mount.querySelector<HTMLButtonElement>('[data-action-id="agent.result.retry.m-assistant-1"]')!;
    expect(retry().getAttribute('aria-disabled')).toBe('true');
    expect(retry().title).toBe(makeTranslate('zh-CN')('agent.result.retryUnavailable.disabled'));
    catalog.providers = catalog.providers.map(provider => provider.id === 'anthropic' ? { ...provider, enabled: true } : provider);
    await act(async () => root.render(<Host />));
    expect(retry().getAttribute('aria-disabled')).toBeNull();
    await act(async () => retry().click());
    const persisted = JSON.parse(localStorage.getItem(CONVERSATION_STORAGE_KEY)!);
    const session = persisted.sessions[key];
    expect(session.running.draft).toEqual(original);
    expect(session.draft.text).toBe('keep current draft');
  });
});
