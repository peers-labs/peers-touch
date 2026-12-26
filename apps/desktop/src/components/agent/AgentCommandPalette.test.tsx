// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from '@bufbuild/protobuf';
import { createInstance } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { UIProvider } from '@peers-touch/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import chatZh from '../../../../../packages/locales/zh-CN/chat.json';
import {
  AgentCommandCapabilityKind,
  AgentCommandCapabilitySnapshotSchema,
  CapabilityReadinessSnapshotSchema,
  CapabilityReadinessState,
} from '../../gen/proto/domain/agent/capability_pb';
import { ChatInput } from '../ChatInput';
import { useChatStore } from '../../store/chat';
import { useAgentCapabilityStore } from '../../store/agentCapabilities';
import { localAgentCommand } from './agentCommandInspection';

const fixture = vi.hoisted(() => ({
  send: vi.fn(), clear: vi.fn(), load: vi.fn(),
  projection: 'ready' as 'ready' | 'stale' | 'empty' | 'unavailable',
  readiness: { canSend: true, state: 'ready' as 'ready' | 'unknown' | 'blocked' | 'unavailable' | 'stale' },
  topicModel: {
    selectedModel: 'model', selectedProviderId: 'provider', inherited: false,
    modelsPending: false, unavailableReason: undefined as string | undefined,
  },
}));
vi.mock('../../store/chat', async () => {
  const { create } = await import('zustand');
  const store = create(() => ({
    currentSessionKey: 'topic', composerDrafts: { topic: '' } as Record<string, string>, composerAttachments: {},
    composerFill: null as { text: string; nonce: number; append?: boolean; sessionKey: string } | null,
    composerFocusNonce: 0, isStreaming: false, sendMessage: fixture.send,
    fillComposer: (text: string) => store.setState({
      composerFill: { text, nonce: Date.now(), sessionKey: store.getState().currentSessionKey },
    }),
    consumeComposerFill: () => store.setState({ composerFill: null }),
    setComposerDraft: (key: string, text: string) => store.setState({
      composerDrafts: { [key]: text },
    }),
  }));
  return { useChatStore: store };
});
vi.mock('../../store/agent', async () => {
  const { create } = await import('zustand');
  return { useAgentStore: create(() => ({
    selectedAgent: 'assistant', agents: [{ id: 'agent', name: 'assistant', version: 7 }],
    availableModels: [], saveStateByAgentId: {},
    modelsLoaded: true, modelsLoading: false,
  })) };
});
vi.mock('../../store/agentCapabilities', async () => {
  const { create } = await import('zustand');
  return {
    useAgentCapabilityStore: create(() => ({
      bindingsByAgentId: {}, readinessByAgentId: {}, loadingAgentIds: {},
      loadedAgentIds: { agent: true },
      commandSnapshotsByAgentId: {}, loadAgent: fixture.load,
    })),
    selectAgentCommandCapabilityProjectionState: () => fixture.projection,
  };
});
vi.mock('../../store/agentCapabilityReadiness', () => ({
  projectAgentComposerReadiness: () => fixture.readiness,
}));
vi.mock('../../store/session', () => ({ useSessionStore: { getState: () => ({ sessionEpoch: 1 }) } }));
vi.mock('../../store/mentions', () => ({
  useMentionStore: (select: (state: object) => unknown) => select({ clearMentions: vi.fn(), showMentionPopup: false }),
}));
vi.mock('../../hooks/useTopicModel', () => ({
  useTopicModel: () => fixture.topicModel,
}));
vi.mock('../chat/composer/useMentionTrigger', () => ({
  useMentionTrigger: () => ({ handleInputChange: vi.fn(), handleKeyDown: () => false }),
}));
vi.mock('../composer/useAgentAttachmentDrafts', () => ({
  AGENT_ATTACHMENT_ACCEPT: '*',
  useAgentAttachmentDrafts: () => ({
    drafts: [], readyAttachments: [], uploading: false, failed: false,
    addFiles: vi.fn(), getInputScope: vi.fn(), handlePaste: vi.fn(), clearDrafts: vi.fn(),
    acceptDrafts: vi.fn(), rejectDraft: vi.fn(), removeDraft: vi.fn(), retryDraft: vi.fn(),
  }),
}));
vi.mock('../composer/useNativeFileDrop', () => ({ useNativeFileDrop: () => false }));
vi.mock('../composer/useAgentRequestHistory', () => ({
  useAgentRequestHistory: () => ({ reset: vi.fn(), handleKeyDown: () => false }),
}));
vi.mock('../composer/ComposerAddMenu', () => ({ ComposerAddMenu: () => null }));
vi.mock('../composer/WorkspaceSelector', () => ({ WorkspaceSelector: () => null }));
vi.mock('../chat/MentionTag', () => ({ MentionTagBar: () => null }));
vi.mock('../chat/TurnDirectionControls', () => ({
  CurrentTurnDirectionControl: () => null, TurnDirectionTray: () => null,
}));
vi.mock('../../services/openAgentChatSession', () => ({ createStationAgentTopic: fixture.clear }));

let host: HTMLDivElement;
let root: Root;
let input: HTMLTextAreaElement;
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  fixture.send.mockReset();
  fixture.projection = 'ready';
  fixture.readiness = { canSend: true, state: 'ready' };
  fixture.topicModel = {
    selectedModel: 'model', selectedProviderId: 'provider', inherited: false,
    modelsPending: false, unavailableReason: undefined,
  };
  useChatStore.setState({ currentSessionKey: 'topic', composerDrafts: { topic: '' }, composerFill: null });
  useAgentCapabilityStore.setState({
    loadedAgentIds: { agent: true },
    commandSnapshotsByAgentId: { agent: create(AgentCommandCapabilitySnapshotSchema, {
      agentId: 'agent', agentVersion: 7n, snapshotId: 'original-snapshot',
      items: [
        { capabilityId: 'tool-one', capabilityVersion: '3', kind: AgentCommandCapabilityKind.TOOL,
          displayMetadata: { name: 'Tool One', description: 'Original tool' }, readiness: CapabilityReadinessState.READY },
        { capabilityId: 'skill-one', capabilityVersion: '2', kind: AgentCommandCapabilityKind.SKILL,
          displayMetadata: { name: 'Skill One' }, readiness: CapabilityReadinessState.UNAVAILABLE, reasonCode: 'original unavailable reason' },
      ],
    }) },
  });
  const translations = createInstance();
  await translations.use(initReactI18next).init({
    resources: { 'zh-CN': { chat: chatZh } }, lng: 'zh-CN',
    keySeparator: false, interpolation: { escapeValue: false },
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<I18nextProvider i18n={translations}><UIProvider><ChatInput /></UIProvider></I18nextProvider>));
  input = host.querySelector('textarea')!;
  input.focus();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function key(key: string) {
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
}
it('selects local help/tools/skills in actual ChatInput without rewriting or sending draft', async () => {
  for (const command of ['help', 'tools', 'skills']) {
    await type(`/${command.slice(0, 2)}`);
    await key('ArrowDown');
    await key('Enter');
    const panel = host.querySelector(`[data-command-palette-view="${command}"]`)!;
    expect(panel).not.toBeNull();
    expect(input.value).toBe(`/${command.slice(0, 2)}`);
    expect(document.activeElement).toBe(input);
    if (command === 'help') expect(panel.textContent).toContain('/clear');
    if (command === 'tools') {
      expect(panel.getAttribute('data-capability-snapshot-id')).toBe('original-snapshot');
      expect(panel.textContent).toContain('v3');
      expect(panel.querySelector('[data-command-capability-id="skill-one"]')).toBeNull();
    }
    if (command === 'skills') {
      expect(panel.textContent).toContain('original unavailable reason');
      expect(panel.querySelector('button')?.disabled).toBe(true);
    }
    await key('Enter');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-pt-agent-composer-send]')!.click());
    expect(fixture.send).not.toHaveBeenCalled();
    await key('Escape');
  }
});
it('exact local command submit stays local but ordinary slash, path and unknown text send normally', async () => {
  for (const text of ['/', '/unknown', '/path/file']) {
    await type(text); await key('Enter');
    expect(fixture.send).toHaveBeenLastCalledWith(text, [], expect.any(Object));
    expect(localAgentCommand(text)).toBeNull();
  }
  fixture.send.mockClear();
  await type('/help ');
  await key('Enter');
  expect(host.querySelector('[data-command-palette-view="help"]')).not.toBeNull();
  expect(fixture.send).not.toHaveBeenCalled();
});
it.each(['button', 'Enter'] as const)('sends an owner-filled ordinary prompt after local help through %s', async action => {
  await type('/help');
  await key('Enter');
  expect(host.querySelector('[data-command-palette-view="help"]')).not.toBeNull();
  expect(fixture.send).not.toHaveBeenCalled();
  await act(async () => useChatStore.getState().fillComposer('Continue the original task'));
  expect(input.value).toBe('Continue the original task');
  expect(host.querySelector('[data-command-palette-view="help"]')).toBeNull();
  expect(document.activeElement).toBe(input);
  expect(fixture.send).not.toHaveBeenCalled();
  if (action === 'button') {
    await act(async () => host.querySelector<HTMLButtonElement>('[data-pt-agent-composer-send]')!.click());
  } else {
    await key('Enter');
  }
  expect(fixture.send).toHaveBeenCalledExactlyOnceWith('Continue the original task', [], expect.any(Object));
});
it('dismisses inspection from a reachable capability row and restores exact draft and input focus', async () => {
  await type('/tools');
  await key('Enter');
  const action = host.querySelector<HTMLButtonElement>('[data-command-capability-id="tool-one"]')!;
  action.focus();
  expect(document.activeElement).toBe(action);
  await act(async () => action.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', bubbles: true, cancelable: true,
  })));
  expect(host.querySelector('[data-command-palette-view="tools"]')).toBeNull();
  expect(input.value).toBe('/tools');
  expect(useChatStore.getState().composerDrafts.topic).toBe('/tools');
  expect(useAgentCapabilityStore.getState().commandSnapshotsByAgentId.agent?.snapshotId).toBe('original-snapshot');
  expect(document.activeElement).toBe(input);
  expect(fixture.send).not.toHaveBeenCalled();
});
it('retains stale snapshot versions and disables insertion, including a projection changing before click', async () => {
  await type('/tools'); await key('Enter');
  const action = host.querySelector<HTMLButtonElement>('[data-command-capability-id="tool-one"]')!;
  fixture.projection = 'stale';
  await act(async () => action.click());
  expect(input.value).toBe('/tools');
  await act(async () => useAgentCapabilityStore.setState({ commandSnapshotsByAgentId: {
    ...useAgentCapabilityStore.getState().commandSnapshotsByAgentId,
  } }));
  expect(host.textContent).toContain('快照已过期');
  expect(host.querySelector<HTMLButtonElement>('[data-command-capability-id="tool-one"]')!.disabled).toBe(true);
  expect(host.textContent).toContain('v3');
  expect(fixture.send).not.toHaveBeenCalled();
});
it('shows empty and unavailable category states without starting a Turn', async () => {
  for (const state of ['empty', 'unavailable'] as const) {
    fixture.projection = state;
    await act(async () => useAgentCapabilityStore.setState({ commandSnapshotsByAgentId: {} }));
    await type('/skills'); await key('Enter');
    const panel = host.querySelector('[data-command-palette-view="skills"]')!;
    expect(panel.getAttribute('data-capability-projection-state')).toBe(state);
    expect(panel.textContent).toContain('当前快照没有技能');
    expect(panel.textContent).toContain('Station 快照不可用');
    expect(fixture.send).not.toHaveBeenCalled();
    await key('Escape');
  }
});

it('stays quiet while model catalog and readiness loads are still pending', async () => {
  fixture.topicModel.modelsPending = true;
  fixture.readiness = { canSend: false, state: 'unknown' };
  await act(async () => useAgentCapabilityStore.setState({ loadedAgentIds: {} }));

  expect(host.querySelector('[data-pt-agent-model-unavailable]')).toBeNull();
  expect(host.querySelector('[data-pt-agent-readiness-blocking]')).toBeNull();
  expect(
    host.querySelector('[data-pt-agent-readiness-state]')?.getAttribute('data-pt-agent-readiness-state'),
  ).toBe('checking');
  expect(host.textContent).toContain('正在加载模型');
});

it('shows only the model error strip when both model and readiness block', async () => {
  fixture.topicModel.unavailableReason = 'unset';
  fixture.readiness = { canSend: false, state: 'unknown' };
  await act(async () => useAgentCapabilityStore.setState({
    loadedAgentIds: { agent: true },
    readinessByAgentId: {
      agent: create(CapabilityReadinessSnapshotSchema, {
        snapshotId: 'snapshot-1', agentId: 'agent',
      }),
    },
  }));

  expect(host.querySelector('[data-pt-agent-model-unavailable]')).not.toBeNull();
  expect(host.querySelector('[data-pt-agent-readiness-blocking]')).toBeNull();
});

it('shows the readiness block on its own when the model selection is healthy', async () => {
  fixture.readiness = { canSend: false, state: 'blocked' };
  await act(async () => useAgentCapabilityStore.setState({
    loadedAgentIds: { agent: true },
    readinessByAgentId: {
      agent: create(CapabilityReadinessSnapshotSchema, {
        snapshotId: 'snapshot-1', agentId: 'agent',
      }),
    },
  }));

  expect(host.querySelector('[data-pt-agent-model-unavailable]')).toBeNull();
  const block = host.querySelector('[data-pt-agent-readiness-blocking]');
  expect(block).not.toBeNull();
  expect(block?.getAttribute('data-pt-agent-readiness-blocking')).toBe('blocked');
});

it.each(['composing', 'legacy-ime', 'ctrl', 'meta'] as const)(
  'preserves original %s Enter handling with local inspection open', async mode => {
    await type('/help');
    await key('Enter');
    expect(host.querySelector('[data-command-palette-view="help"]')).not.toBeNull();
    input.setSelectionRange(input.value.length, input.value.length);
    const event = new KeyboardEvent('keydown', {
      key: 'Enter', bubbles: true, cancelable: true,
      isComposing: mode === 'composing', ctrlKey: mode === 'ctrl', metaKey: mode === 'meta',
    });
    if (mode === 'legacy-ime') Object.defineProperty(event, 'keyCode', { value: 229 });
    await act(async () => input.dispatchEvent(event));
    const newline = mode === 'ctrl' || mode === 'meta';
    expect(event.defaultPrevented).toBe(newline);
    expect(input.value).toBe(newline ? '/help\n' : '/help');
    expect(fixture.send).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
  },
);
