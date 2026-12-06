import { clone, create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentHookRuleSchema, AgentHookRunSchema } from '../gen/proto/domain/agent/hook_pb';
import { AgentCommandCapabilitySnapshotSchema, CapabilityReadinessState } from '../gen/proto/domain/agent/capability_pb';
import { createSettingsHooks, type SettingsHooksState } from './settingsHooks';
import type { AgentCatalogLoadResult } from './settings';
import { hookAgents, hookCapabilities, hookRules, hookRuns } from '../services/agentHooksProjection';
import type { Agent } from '../services/desktop_api';

const transport = vi.hoisted(() => ({
  list: vi.fn(), runs: vi.fn(), put: vi.fn(), remove: vi.fn(), select: vi.fn(),
  listAvailableModels: vi.fn(), listMCPServers: vi.fn(), getMCPServer: vi.fn(),
  submitAgentToolDecision: vi.fn(),
}));
vi.mock('../services/desktop_api', () => ({
  agentHooksApi: transport, api: transport,
}));

type State = SettingsHooksState & { agents: Agent[]; loadAgents(): Promise<AgentCatalogLoadResult> };
let state: State;
let epoch: number;

function fixture() {
  epoch = 1;
  state = {
    agents: [], loadAgents: vi.fn().mockResolvedValue({ status: 'loaded' }),
    ...createSettingsHooks(patch => { state = { ...state, ...patch }; }, () => state, () => {
      const observed = epoch;
      return {
        scope: { actorPtid: 'actor-a', stationPeerId: 'station-a', sessionEpoch: observed },
        current: () => epoch === observed,
      };
    }),
  };
}

const rule = () => create(AgentHookRuleSchema, {
  hookId: 'hook-original', ownerKind: 'actor', ownerPtid: 'actor-a', version: 9007199254740993n,
  definition: {
    name: 'Original hook', enabled: true, event: 'SessionStart', failurePolicy: 'continue',
    actions: [{ kind: 'command', capabilityId: 'shell', toolName: 'local_shell_exec',
      argumentsJson: new TextEncoder().encode('{"command":"cat"}'), timeoutMs: 10000 }],
  },
});

describe('original Settings Hook projection', () => {
  beforeEach(() => {
    vi.clearAllMocks(); fixture();
    transport.list.mockResolvedValue({ rules: [rule()] });
    transport.runs.mockResolvedValue({ runs: [] });
    transport.listAvailableModels.mockResolvedValue({ models: [] });
    transport.listMCPServers.mockResolvedValue([]);
  });

  it('joins the original HTTP MCP descriptor to READY commands without the local tool registry', async () => {
    state.agents = [{ id: 'agent-original', name: 'Agent', version: 1 } as Agent];
    transport.listMCPServers.mockResolvedValue([
      { serverId: 'server-original', name: 'http-original', type: 'http', enabled: true },
      { serverId: 'stdio-original', name: 'stdio-original', type: 'stdio', enabled: true },
    ]);
    const record = {
      serverId: 'server-original', name: 'http-original', type: 'http', enabled: true,
      env: { SECRET: 'not-a-hook-projection' },
      tools: [{ name: 'echo', providerToolName: 'mcp_original_echo',
        capabilityId: 'mcp.tool.original', capabilityVersion: '1' }],
    };
    transport.getMCPServer.mockResolvedValue(record);
    await state.loadHooks();
    expect(transport.getMCPServer).toHaveBeenCalledTimes(1);
    expect(transport.getMCPServer).toHaveBeenCalledWith('http-original');
    expect(state.hookMCPServers[0]).not.toHaveProperty('env');
    const snapshot = create(AgentCommandCapabilitySnapshotSchema, {
      ptid: 'actor-a', agentVersion: 1n,
      expiresAt: timestampFromDate(new Date(Date.now() + 60000)),
      items: [{ capabilityId: 'mcp.tool.original', capabilityVersion: '1',
        toolNames: ['mcp_original_echo'], readiness: CapabilityReadinessState.READY }],
    });
    const project = () => hookCapabilities(
      { 'agent-original': snapshot }, hookAgents(state.agents), state.hookMCPServers, 'actor-a',
    );
    expect(project()).toMatchObject([{ toolName: 'mcp_original_echo', kinds: ['http'] }]);
    record.tools[0].capabilityVersion = '2';
    expect(project()).toEqual([]);
    record.tools[0].capabilityVersion = '1';
    record.tools[0].capabilityId = 'mcp.tool.other';
    expect(project()).toEqual([]);
    record.tools[0].capabilityId = 'mcp.tool.original';
    record.tools[0].providerToolName = 'other_echo';
    expect(project()).toEqual([]);
    record.tools[0].providerToolName = 'mcp_original_echo';
    state.hookMCPServers[0].enabled = false;
    expect(project()).toEqual([]);
  });

  it('retains rows and controls during refresh and reuses identical original rows', async () => {
    await state.loadHooks();
    const original = state.hookRules;
    let release!: (value: unknown) => void;
    transport.list.mockImplementationOnce(() => new Promise(done => { release = done; }));
    const refresh = state.loadHooks();
    await Promise.resolve();
    expect(state.hookLoading).toBe(false);
    expect(state.hookRules).toBe(original);
    release({ rules: [rule()] });
    await refresh;
    expect(state.hookRules).toBe(original);
  });

  it('retains the current snapshot on read failure and clears the error after recovery', async () => {
    await state.loadHooks();
    const original = state.hookRules;
    transport.list.mockRejectedValueOnce(new Error('read failed'));
    await state.loadHooks();
    expect(state.hookRules).toBe(original);
    expect(state.hookError).toBe('read failed');
    await state.loadHooks();
    expect(state.hookError).toBeNull();
  });

  it('discards late read results and errors after Session retirement', async () => {
    let release!: (value: unknown) => void;
    transport.list.mockImplementationOnce(() => new Promise(done => { release = done; }));
    const read = state.loadHooks();
    await Promise.resolve();
    epoch += 1; state.resetHooks();
    release({ rules: [rule()] });
    await read;
    expect(state).toMatchObject({ hookRules: [], hookLoaded: false, hookLoading: false, hookError: null });
  });

  it('coalesces a concurrent invalidation into exactly one trailing authoritative read', async () => {
    let release!: (value: unknown) => void;
    transport.list.mockImplementationOnce(() => new Promise(done => { release = done; }));
    const read = state.loadHooks();
    await Promise.resolve();
    const invalidation = state.loadHooks();
    expect(invalidation).toBe(read);
    release({ rules: [rule()] });
    await read;
    expect(transport.list).toHaveBeenCalledTimes(2);
  });

  it('preserves full uint64 Hook CAS and confirms the original rule through readback', async () => {
    await state.loadHooks();
    const definition = hookRules(state.hookRules, 'actor-a')[0].definition;
    transport.put.mockResolvedValue({ rule: create(AgentHookRuleSchema, { hookId: 'hook-original', version: 9007199254740994n }) });
    const updated = rule();
    updated.version = 9007199254740994n;
    transport.list.mockResolvedValue({ rules: [updated] });
    await state.saveHook('hook-original', '9007199254740993', definition);
    expect(transport.put.mock.calls[0][0].expectedVersion).toBe(9007199254740993n);
    expect(state.loadAgents).toHaveBeenCalledTimes(1);
    expect(transport.list).toHaveBeenCalledTimes(2);
  });

  it('refuses a mutation queued under the retired account before native submission', async () => {
    await state.loadHooks();
    const mutation = state.removeHook('hook-original', '9007199254740993');
    epoch += 1; state.resetHooks();
    await expect(mutation).rejects.toThrow('account changed');
    expect(transport.remove).not.toHaveBeenCalled();
  });

  it('uses the same original approval command and exact decimal acknowledgement without a Turn', async () => {
    const original = create(AgentHookRunSchema, {
      runId: 'run-original', hookId: 'hook-original', event: 'SessionStart', status: 'started',
      sessionId: 'conversation-original', conversationId: 'conversation-original',
      toolCall: { toolCallId: 'call-original', toolName: 'local_shell_exec', status: 'waiting_approval',
        approvalId: 'approval-original', decisionRevision: 9007199254740993n },
    });
    transport.runs.mockResolvedValue({ runs: [original] });
    await state.loadHooks();
    transport.submitAgentToolDecision.mockImplementation(async input => {
      const settled = clone(AgentHookRunSchema, original);
      settled.toolCall!.decisionId = input.decision_id;
      settled.toolCall!.decisionRevision = 9007199254740994n;
      settled.toolCall!.status = 'approved';
      transport.runs.mockResolvedValue({ runs: [settled] });
      return { ...input, accepted: true, decision_revision_decimal: '9007199254740994' };
    });
    await state.decideHook(hookRuns([original])[0].toolCall!, true);
    expect(transport.submitAgentToolDecision.mock.calls[0][0]).toMatchObject({
      tool_call_id: 'call-original', approval_id: 'approval-original',
      expected_revision: '9007199254740993', approved: true,
    });
    expect(transport.submitAgentToolDecision.mock.calls[0][0]).not.toHaveProperty('turn_id');
  });

  it('keeps an acknowledged update unconfirmed when the authoritative readback is stale', async () => {
    await state.loadHooks();
    transport.put.mockResolvedValue({ rule: create(AgentHookRuleSchema, { hookId: 'hook-original', version: 9007199254740994n }) });
    await expect(state.saveHook('hook-original', '9007199254740993', hookRules(state.hookRules, 'actor-a')[0].definition))
      .rejects.toThrow('not been read back');
    expect(state.hookRules[0].version).toBe(9007199254740993n);
  });

  it('confirms Agent selection only from its original configuration and full revision readback', async () => {
    await state.loadHooks();
    state.loadAgents = vi.fn().mockImplementation(async () => {
      state.agents = [{
        id: 'agent-original', name: 'Original agent', version: 2,
        hookAgentVersion: '9007199254740994',
        hook_selection: { inheritGlobal: false, hookIds: ['hook-original'] },
      } as Agent];
      return { status: 'loaded' };
    });
    transport.select.mockResolvedValue({
      agentVersion: 9007199254740994n, selection: { inheritGlobal: false, hookIds: ['hook-original'] },
    });
    await state.selectHooks('agent-original', '9007199254740993', false, ['hook-original']);
    expect(transport.select.mock.calls[0][0].expectedAgentVersion).toBe(9007199254740993n);
    expect(state.agents[0].hook_selection).toEqual({ inheritGlobal: false, hookIds: ['hook-original'] });
  });

  it('keeps a Hook selection unconfirmed when the authoritative Agent catalog read fails', async () => {
    await state.loadHooks();
    state.loadAgents = vi.fn().mockResolvedValue({ status: 'failed', error: 'original catalog unavailable' });
    transport.select.mockResolvedValue({
      agentVersion: 9007199254740994n, selection: { inheritGlobal: false, hookIds: ['hook-original'] },
    });
    await expect(state.selectHooks('agent-original', '9007199254740993', false, ['hook-original']))
      .rejects.toThrow('original catalog unavailable');
    expect(state.agents).toEqual([]);
  });
});
