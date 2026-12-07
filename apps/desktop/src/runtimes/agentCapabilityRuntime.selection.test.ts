import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExecutionSelection } from '../services/desktop_api';

const state = vi.hoisted(() => ({
  agents: [{ id: 'agent-1', name: 'assistant' }],
  selectedAgent: 'assistant',
  availableModels: [{
    id: 'http-model', provider_id: 'http', provider_name: 'HTTP', display_name: 'HTTP',
    enabled: true, type: 'chat', context_window: 8192,
  }],
  defaultProviderId: 'http',
  defaultModel: 'http-model',
  defaultExecutionSelection: undefined as ExecutionSelection | undefined,
}));
const topicState = vi.hoisted(() => ({
  activeAgentId: 'agent-1',
  topicsByAgentId: {} as Record<string, Array<{
    key: string; provider_override?: string; model_override?: string;
    execution_selection?: ExecutionSelection;
  }>>,
}));
const subscribeAgent = vi.hoisted(() => vi.fn());
const subscribeTopics = vi.hoisted(() => vi.fn());
const listSessions = vi.hoisted(() => vi.fn());
const authority = vi.hoisted(() => ({
  loadCatalog: vi.fn(),
  loadKnowledgeDescriptors: vi.fn(),
  loadAgent: vi.fn(),
  invalidateReadiness: vi.fn(),
  setCapabilitySessions: vi.fn(),
  reset: vi.fn(),
}));
vi.mock('../kernel/events/bus', () => ({
  eventBus: { subscribe: () => vi.fn(), publish: vi.fn() },
}));
vi.mock('../services/desktop_api', () => ({
  api: { listAgentCapabilitySessions: listSessions }, streamAgentEvents: vi.fn(),
}));
vi.mock('../store/agent', () => ({
  useAgentStore: { getState: () => state, subscribe: subscribeAgent, setState: vi.fn() },
}));
vi.mock('../store/agentTopics', () => ({
  useAgentTopicStore: {
    subscribe: subscribeTopics,
    getState: () => ({
      ...topicState,
      getTopicsForAgent: (id: string) => topicState.topicsByAgentId[id] ?? [],
    }),
  },
}));
vi.mock('../store/chat', () => ({
  useChatStore: {
    subscribe: () => vi.fn(),
    getState: () => ({ currentSessionKey: 'topic-1', sessions: [] }),
  },
}));
vi.mock('../store/agentCapabilities', () => ({
  useAgentCapabilityStore: { getState: () => authority },
}));
vi.mock('../store/session', () => ({
  useSessionStore: { getState: () => ({ currentUser: undefined }) },
}));
vi.mock('../store/provider', () => ({
  useProviderStore: { getState: () => ({ reset: vi.fn() }) },
}));
vi.mock('../store/agentConnectors', () => ({
  useAgentConnectorStore: { getState: () => ({ reset: vi.fn() }) },
}));
vi.mock('../store/mcp', () => ({
  useMCPStore: { getState: () => ({ reset: vi.fn() }) },
}));
vi.mock('../store/skill', () => ({ useSkillStore: { getState: () => ({}) } }));
vi.mock('../store/tool', () => ({ useToolStore: { getState: () => ({}) } }));

import { agentCapabilityRuntime } from './agentCapabilityRuntime';

describe('capability runtime selection lifecycle', () => {
  const cli: ExecutionSelection = {
    kind: 2, record_id: 'original-cli', model_id: '', target_id: 'default',
  };
  beforeEach(() => {
    vi.clearAllMocks();
    state.defaultExecutionSelection = cli;
    topicState.topicsByAgentId = {};
    listSessions.mockResolvedValue({ sessions: [] });
    subscribeAgent.mockReturnValue(vi.fn());
    subscribeTopics.mockReturnValue(vi.fn());
    authority.loadCatalog.mockResolvedValue([]);
    authority.loadKnowledgeDescriptors.mockResolvedValue(undefined);
    authority.loadAgent.mockResolvedValue(undefined);
    agentCapabilityRuntime.install();
  });
  afterEach(() => {
    agentCapabilityRuntime.teardown();
  });

  it('sends an unavailable native default to authority without replacing it with HTTP', async () => {
    await agentCapabilityRuntime.reconcile?.('topic-model-selection');
    expect(authority.loadAgent).toHaveBeenCalledOnce();
    expect(authority.loadAgent.mock.calls[0]).toEqual(['agent-1', {
      runtimeSnapshotId: undefined, clientCapabilitySessionId: undefined,
      providerId: 'http', modelId: '', executionSelection: cli,
    }]);
  });

  it('retains an unavailable typed Topic override instead of inheriting the default', async () => {
    const override = { ...cli, record_id: 'retired-topic-cli', target_id: 'other' };
    topicState.topicsByAgentId = {
      'agent-1': [{ key: 'topic-1', execution_selection: override }],
    };
    await agentCapabilityRuntime.reconcile?.('topic-model-selection');
    expect(authority.loadAgent.mock.calls[0][1].executionSelection).toEqual(override);
  });

  it('invalidates immediately and performs one trailing read after a selection change', async () => {
    let release = () => {};
    authority.loadAgent.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    const first = agentCapabilityRuntime.reconcile?.('topic-model-selection');
    await vi.waitFor(() => expect(authority.loadAgent).toHaveBeenCalledOnce());
    const previous = { ...state };
    state.defaultExecutionSelection = { ...cli, record_id: 'replacement-cli' };
    subscribeAgent.mock.calls[0][0](state, previous);
    expect(authority.invalidateReadiness).toHaveBeenCalledWith('agent-1');
    expect(authority.loadAgent).toHaveBeenCalledOnce();
    release();
    await first;
    expect(authority.loadAgent).toHaveBeenCalledTimes(2);
    expect(authority.loadAgent.mock.calls[0][1].executionSelection).toEqual(cli);
    expect(authority.loadAgent.mock.calls[1][1].executionSelection).toEqual(state.defaultExecutionSelection);
  });

  it('refreshes for a typed-only Topic change and ignores equal record projections', async () => {
    await agentCapabilityRuntime.reconcile?.('topic-model-selection');
    const previous = { ...topicState };
    topicState.topicsByAgentId = { 'agent-1': [{ key: 'topic-1', execution_selection: cli }] };
    subscribeTopics.mock.calls[0][0](topicState, previous);
    await agentCapabilityRuntime.reconcile?.('topic-model-selection');
    expect(authority.invalidateReadiness).toHaveBeenCalledOnce();
    authority.invalidateReadiness.mockClear();
    const previousAgent = { ...state };
    state.defaultExecutionSelection = { ...cli };
    subscribeAgent.mock.calls[0][0](state, previousAgent);
    expect(authority.invalidateReadiness).not.toHaveBeenCalled();
  });

  it('lets the current trailing read replace a failure from the retired selection', async () => {
    let reject = (_error: Error) => {};
    authority.loadAgent.mockImplementationOnce(() => new Promise<void>((_resolve, failed) => { reject = failed; }));
    const first = agentCapabilityRuntime.reconcile?.('topic-model-selection');
    await vi.waitFor(() => expect(authority.loadAgent).toHaveBeenCalledOnce());
    const previous = { ...state };
    state.defaultExecutionSelection = { ...cli, record_id: 'current-cli' };
    subscribeAgent.mock.calls[0][0](state, previous);
    reject(new Error('retired record unavailable'));
    await expect(first).resolves.toBeUndefined();
    expect(authority.loadAgent).toHaveBeenCalledTimes(2);
  });

  it('retires an awaiting session read at teardown without dispatching another projection', async () => {
    let release: (value: { sessions: never[] }) => void = () => {};
    listSessions.mockImplementationOnce(() => new Promise<{ sessions: never[] }>((resolve) => { release = resolve; }));
    const old = agentCapabilityRuntime.reconcile?.('topic-model-selection');
    agentCapabilityRuntime.teardown();
    release({ sessions: [] });
    await old;
    expect(authority.loadAgent).not.toHaveBeenCalled();
    expect(authority.setCapabilitySessions).not.toHaveBeenCalled();
  });
});
