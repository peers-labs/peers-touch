// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentSidebar } from './AgentSidebar';
import { useAgentStore } from '../store/agent';
import { useAgentTopicStore } from '../store/agentTopics';

vi.mock('../store/agent', async () => {
  const { create } = await import('zustand');
  return {
    useAgentStore: create(() => ({
      selectedAgent: 'original',
      agents: [{ id: 'agent', name: 'original' }],
    })),
  };
});
vi.mock('../store/agentTopics', async () => {
  const { create } = await import('zustand');
  return {
    useAgentTopicStore: create(() => ({
      topicsByAgentId: {}, loadingAgentIds: {}, loadErrorsByAgentId: {},
      createDraftTopic: vi.fn(), deleteTopics: vi.fn(),
      renameTopic: vi.fn(), pinTopic: vi.fn(), loadTopicsForAgent: vi.fn(),
    })),
  };
});
vi.mock('../store/chat', async () => {
  const { create } = await import('zustand');
  return {
    useChatStore: create(() => ({
      currentSessionKey: '', sessions: [], selectSession: vi.fn(),
    })),
  };
});
vi.mock('../store/session', () => ({
  useSessionStore: { getState: () => ({ sessionEpoch: 1 }) },
}));
vi.mock('../services/openAgentChatSession', () => ({
  openAgentChatSession: vi.fn(),
}));
vi.mock('../i18n', () => ({ resolveI18nValue: (text: string) => text }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@peers-touch/ui-composite', () => ({
  AgentTopicRail: (props: {
    topics: readonly { id: string; title: string }[];
    onToggle?: () => void;
    syncingLabel?: string;
  }) => (
    <aside data-testid="rail">
      <button type="button" data-testid="rail-toggle" aria-label="toggle rail" onClick={props.onToggle} />
      {props.syncingLabel
        ? <span data-testid="syncing-label">{props.syncingLabel}</span>
        : null}
      {props.topics.map(topic => (
        <span key={topic.id} data-topic={topic.id}>{topic.title}</span>
      ))}
    </aside>
  ),
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  useAgentStore.setState({ selectedAgent: 'original' });
  useAgentTopicStore.setState({
    topicsByAgentId: {}, loadingAgentIds: {}, loadErrorsByAgentId: {},
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const render = () => act(async () => root.render(<StrictMode><AgentSidebar /></StrictMode>));

it.each(['original', 'absent'])('mounts an empty rail for %s without an update loop', async selectedAgent => {
  useAgentStore.setState({ selectedAgent });
  await render();
  const rail = host.querySelector('[data-testid="rail"]');
  expect(rail).not.toBeNull();
  await act(async () => useAgentTopicStore.setState({ loadingAgentIds: { unrelated: true } }));
  expect(host.querySelector('[data-testid="rail"]')).toBe(rail);
  expect(rail?.textContent).toBe('');
  expect(useAgentTopicStore.getState().loadTopicsForAgent).not.toHaveBeenCalled();
});

it('projects arriving and retired topics through the original active-page subscription', async () => {
  await render();
  const rail = host.querySelector('[data-testid="rail"]');
  await act(async () => useAgentTopicStore.setState({
    topicsByAgentId: {
      agent: [{
        id: 'topic', key: 'topic', title: 'Original topic', agent_name: 'agent',
        message_count: 0,
        created_at: '2026-12-09', updated_at: '2026-12-09',
        titleState: 'manual',
      }],
    },
  }));
  expect(host.querySelector('[data-topic="topic"]')?.textContent).toBe('Original topic');
  expect(host.querySelector('[data-testid="rail"]')).toBe(rail);
  await act(async () => useAgentTopicStore.setState({ topicsByAgentId: {} }));
  expect(host.querySelector('[data-topic]')).toBeNull();
  expect(host.querySelector('[data-testid="rail"]')).toBe(rail);
  expect(useAgentTopicStore.getState().loadTopicsForAgent).not.toHaveBeenCalled();
});

it('forwards the real topic-rail collapse toggle into the composite rail', async () => {
  const onToggleTopicRail = vi.fn();
  await act(async () => root.render(
    <StrictMode><AgentSidebar onToggleTopicRail={onToggleTopicRail} /></StrictMode>,
  ));
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[data-testid="rail-toggle"]')!.click();
  });
  expect(onToggleTopicRail).toHaveBeenCalledOnce();
});

it('never inserts the in-flow sync line while an established topic list exists', async () => {
  await render();
  await act(async () => useAgentTopicStore.setState({
    topicsByAgentId: {
      agent: [{
        id: 'topic', key: 'topic', title: 'Existing topic', agent_name: 'agent',
        message_count: 0, created_at: '2026-12-11', updated_at: '2026-12-11',
        titleState: 'manual',
      }],
    },
    loadingAgentIds: { agent: true },
  }));
  expect(host.querySelector('[data-topic="topic"]')).not.toBeNull();
  expect(host.querySelector('[data-testid="syncing-label"]')).toBeNull();
});

it('shows the sync line only for the empty first projection', async () => {
  await render();
  await act(async () => useAgentTopicStore.setState({ loadingAgentIds: { agent: true } }));
  expect(host.querySelector('[data-testid="syncing-label"]')?.textContent)
    .toBe('agent.sidebar.topicSyncing');
});
