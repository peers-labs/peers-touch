import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RuntimeCapabilitySnapshotSchema } from '../gen/proto/domain/agent/agent_pb';
import {
  AgentCapabilityBindingSchema,
  AgentCommandCapabilityKind,
  AgentCommandCapabilitySnapshotSchema,
  CapabilityApprovalPolicy,
  CapabilityManifestSchema,
  CapabilityReadinessSnapshotSchema,
  CapabilityReadinessState,
  CapabilitySourceKind,
  CreateKnowledgeResourceDescriptorRequestSchema,
  KnowledgeResourceDescriptorSchema,
  KnowledgeResourceKind,
  TombstoneKnowledgeResourceDescriptorRequestSchema,
  UpdateKnowledgeResourceDescriptorRequestSchema,
} from '../gen/proto/domain/agent/capability_pb';

const capabilityApi = vi.hoisted(() => ({
  listCapabilityManifests: vi.fn(),
  listCapabilityManifestInventory: vi.fn(),
  listAgentCapabilityBindings: vi.fn(),
  readAgentCapabilityReadiness: vi.fn(),
  readAgentCommandCapabilitySnapshot: vi.fn(),
  upsertAgentCapabilityBinding: vi.fn(),
  deleteAgentCapabilityBinding: vi.fn(),
  createKnowledgeResourceDescriptor: vi.fn(),
  updateKnowledgeResourceDescriptor: vi.fn(),
  listKnowledgeResourceDescriptors: vi.fn(),
  tombstoneKnowledgeResourceDescriptor: vi.fn(),
}));

vi.mock('../services/desktop_api', () => ({
  api: capabilityApi,
}));

import {
  selectAgentCapabilityBindingsBySource,
  selectAgentCommandCapabilityProjectionState,
  selectAgentCapabilityReadinessBySource,
  selectCapabilityManifestBySource,
  useAgentCapabilityStore,
} from './agentCapabilities';
import { projectAgentComposerReadiness } from './agentCapabilityReadiness';

const mcpManifest = create(CapabilityManifestSchema, {
  capabilityId: `mcp.tool.${'a'.repeat(64)}`,
  version: '7',
  sourceKind: CapabilitySourceKind.MCP,
  sourceInstanceId: 'mcp_fixture_echo',
});
const connectorManifest = create(CapabilityManifestSchema, {
  capabilityId: 'connector.search',
  version: '2',
  sourceKind: CapabilitySourceKind.CONNECTOR,
  sourceInstanceId: 'search-provider',
});
const mcpBinding = create(AgentCapabilityBindingSchema, {
  bindingId: 'binding-mcp',
  agentId: 'agent-1',
  capabilityId: mcpManifest.capabilityId,
  capabilityVersion: mcpManifest.version,
  enabled: true,
  approvalPolicy: CapabilityApprovalPolicy.MANUAL,
  expectedAgentVersion: 8n,
  revision: 3n,
});
const readiness = create(CapabilityReadinessSnapshotSchema, {
  snapshotId: 'snapshot-1',
  agentId: 'agent-1',
  selectedClientSessionId: 'session-desktop',
  capabilities: [{
    capabilityId: mcpManifest.capabilityId,
    capabilityVersion: mcpManifest.version,
    bindingId: mcpBinding.bindingId,
    bindingRevision: mcpBinding.revision,
    state: CapabilityReadinessState.UNAVAILABLE,
    authority: 'station',
    reasonCode: 'mcp_operation_not_active',
  }],
});
const commandSnapshot = create(AgentCommandCapabilitySnapshotSchema, {
  snapshotId: 'command-snapshot-1',
  agentId: 'agent-1',
  agentVersion: 8n,
  expiresAt: timestampFromDate(new Date('2099-01-01T00:00:00Z')),
  items: [{
    capabilityId: mcpManifest.capabilityId,
    capabilityVersion: mcpManifest.version,
    bindingId: mcpBinding.bindingId,
    bindingRevision: mcpBinding.revision,
    kind: AgentCommandCapabilityKind.TOOL,
    sourceKind: CapabilitySourceKind.MCP,
    sourceInstanceId: 'mcp_fixture_echo',
    readiness: CapabilityReadinessState.READY,
  }],
});
const knowledgeDescriptor = create(KnowledgeResourceDescriptorSchema, {
  resourceId: 'knowledge-1',
  ptid: 'ptid:actor-1',
  revision: 1n,
  resourceKind: KnowledgeResourceKind.DOCUMENT,
  title: 'Architecture notes',
  locator: {
    case: 'stationContentRef',
    value: { contentRef: 'station-content:knowledge-1:1' },
  },
});

describe('agent capability authority store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAgentCapabilityStore.getState().reset();
    capabilityApi.listCapabilityManifests.mockResolvedValue([
      mcpManifest,
      connectorManifest,
    ]);
    capabilityApi.listCapabilityManifestInventory.mockResolvedValue({
      manifests: [mcpManifest, connectorManifest],
      issues: [],
    });
    capabilityApi.listAgentCapabilityBindings.mockResolvedValue([mcpBinding]);
    capabilityApi.readAgentCapabilityReadiness.mockResolvedValue(readiness);
    capabilityApi.readAgentCommandCapabilitySnapshot.mockResolvedValue(
      commandSnapshot,
    );
    capabilityApi.upsertAgentCapabilityBinding.mockResolvedValue(mcpBinding);
    capabilityApi.deleteAgentCapabilityBinding.mockResolvedValue(mcpBinding);
    capabilityApi.listKnowledgeResourceDescriptors.mockResolvedValue({
      descriptors: [knowledgeDescriptor],
      nextCursor: '',
    });
    capabilityApi.createKnowledgeResourceDescriptor.mockResolvedValue({
      descriptor: knowledgeDescriptor,
      manifest: mcpManifest,
    });
    capabilityApi.updateKnowledgeResourceDescriptor.mockResolvedValue({
      descriptor: knowledgeDescriptor,
      manifest: mcpManifest,
    });
    capabilityApi.tombstoneKnowledgeResourceDescriptor.mockResolvedValue({
      descriptor: knowledgeDescriptor,
      manifest: mcpManifest,
    });
  });

  it('loads catalog, bindings, and readiness as the canonical projection', async () => {
    const store = useAgentCapabilityStore.getState();
    await store.loadCatalog();
    await store.loadAgent('agent-1', {
      clientCapabilitySessionId: 'session-desktop',
      providerId: 'provider-topic',
      modelId: 'model-topic',
    });

    const state = useAgentCapabilityStore.getState();
    expect(state.manifests).toEqual([mcpManifest, connectorManifest]);
    expect(state.bindingsByAgentId['agent-1']).toEqual([mcpBinding]);
    expect(state.readinessByAgentId['agent-1']).toBe(readiness);
    expect(state.commandSnapshotsByAgentId['agent-1']).toBe(commandSnapshot);
    expect(state.loadedAgentIds['agent-1']).toBe(true);
    expect(
      selectAgentCommandCapabilityProjectionState(state, 'agent-1'),
    ).toBe('ready');
    expect(capabilityApi.readAgentCapabilityReadiness).toHaveBeenCalledWith({
      agent_id: 'agent-1',
      runtime_snapshot_id: undefined,
      client_capability_session_id: 'session-desktop',
      provider_id: 'provider-topic',
      model_id: 'model-topic',
      execution_selection: undefined,
    });
  });

  it('keeps the last accepted command snapshot stale without blocking other projections', async () => {
    await useAgentCapabilityStore.getState().loadAgent('agent-1');
    capabilityApi.readAgentCommandCapabilitySnapshot.mockRejectedValueOnce(
      new Error('station unavailable'),
    );

    await expect(
      useAgentCapabilityStore.getState().loadAgent('agent-1'),
    ).rejects.toThrow('station unavailable');

    const state = useAgentCapabilityStore.getState();
    expect(state.commandSnapshotsByAgentId['agent-1']).toBe(commandSnapshot);
    expect(state.loadedAgentIds['agent-1']).toBe(true);
    expect(
      selectAgentCommandCapabilityProjectionState(state, 'agent-1'),
    ).toBe('stale');
    expect(state.bindingsByAgentId['agent-1']).toEqual([mcpBinding]);
  });

  it('retains typed identity on binding refresh and clears it on an explicit legacy selection', async () => {
    const executionSelection = { kind: 2, record_id: 'original-cli', model_id: '', target_id: 'default' };
    const store = useAgentCapabilityStore.getState();
    await store.loadAgent('agent-1', {
      executionSelection, clientCapabilitySessionId: 'session-desktop',
    });
    capabilityApi.readAgentCapabilityReadiness.mockClear();
    await store.loadAgent('agent-1');
    expect(capabilityApi.readAgentCapabilityReadiness).toHaveBeenLastCalledWith({
      agent_id: 'agent-1', runtime_snapshot_id: undefined,
      client_capability_session_id: 'session-desktop',
      provider_id: undefined, model_id: undefined, execution_selection: executionSelection,
    });
    await store.loadAgent('agent-1', { providerId: 'provider-topic', modelId: 'model-topic' });
    expect(capabilityApi.readAgentCommandCapabilitySnapshot).toHaveBeenLastCalledWith({
      agent_id: 'agent-1', runtime_snapshot_id: undefined,
      client_capability_session_id: 'session-desktop',
      provider_id: 'provider-topic', model_id: 'model-topic', execution_selection: undefined,
    });
    expect(useAgentCapabilityStore.getState().readinessInputByAgentId['agent-1'].executionSelection)
      .toBeUndefined();
    await store.loadAgent('agent-1', {
      providerId: undefined, modelId: undefined, executionSelection: undefined,
      clientCapabilitySessionId: undefined, runtimeSnapshotId: undefined,
    });
    expect(useAgentCapabilityStore.getState().readinessInputByAgentId['agent-1'])
      .toEqual({
        providerId: undefined, modelId: undefined, executionSelection: undefined,
        clientCapabilitySessionId: undefined, runtimeSnapshotId: undefined,
      });
  });

  it('discards accepted readiness from another selection when the replacement read fails', async () => {
    const store = useAgentCapabilityStore.getState();
    await store.loadAgent('agent-1', { providerId: 'old', modelId: 'model' });
    capabilityApi.readAgentCapabilityReadiness.mockRejectedValueOnce(new Error('record unavailable'));
    capabilityApi.readAgentCommandCapabilitySnapshot.mockRejectedValueOnce(new Error('record unavailable'));
    await expect(store.loadAgent('agent-1', {
      executionSelection: { kind: 1, record_id: 'unavailable', model_id: 'model', target_id: '' },
    })).rejects.toThrow('record unavailable');
    const state = useAgentCapabilityStore.getState();
    expect(state.readinessByAgentId['agent-1']).toBeUndefined();
    expect(state.commandSnapshotsByAgentId['agent-1']).toBeUndefined();
    expect(state.commandSnapshotStateByAgentId['agent-1']).toBe('unavailable');
    expect(state.bindingsByAgentId['agent-1']).toEqual([mcpBinding]);
  });

  it('retires a pending readiness response immediately on selection invalidation and reset', async () => {
    const store = useAgentCapabilityStore.getState();
    let release: (value: typeof readiness) => void = () => {};
    capabilityApi.readAgentCapabilityReadiness.mockImplementationOnce(() =>
      new Promise<typeof readiness>((resolve) => { release = resolve; }));
    const oldRead = store.loadAgent('agent-1', { providerId: 'old', modelId: 'model' });
    store.invalidateReadiness('agent-1');
    release(readiness);
    await oldRead;
    expect(useAgentCapabilityStore.getState().readinessByAgentId['agent-1']).toBeUndefined();
    expect(useAgentCapabilityStore.getState().commandSnapshotsByAgentId['agent-1']).toBeUndefined();

    capabilityApi.readAgentCapabilityReadiness.mockImplementationOnce(() =>
      new Promise<typeof readiness>((resolve) => { release = resolve; }));
    const retiredRead = store.loadAgent('agent-1', { providerId: 'new', modelId: 'model' });
    store.reset();
    release(readiness);
    await retiredRead;
    expect(useAgentCapabilityStore.getState().readinessInputByAgentId).toEqual({});
    expect(useAgentCapabilityStore.getState().readinessByAgentId).toEqual({});
  });

  it('submits plain CAS fields and refreshes bindings plus readiness', async () => {
    await useAgentCapabilityStore.getState().loadAgent('agent-1', {
      clientCapabilitySessionId: 'session-desktop',
      providerId: 'provider-topic',
      modelId: 'model-topic',
    });
    capabilityApi.readAgentCapabilityReadiness.mockClear();

    await useAgentCapabilityStore.getState().upsertBinding({
      bindingId: mcpBinding.bindingId,
      agentId: mcpBinding.agentId,
      capabilityId: mcpBinding.capabilityId,
      capabilityVersion: mcpBinding.capabilityVersion,
      enabled: true,
      approvalPolicy: CapabilityApprovalPolicy.MANUAL,
      expectedAgentVersion: 8n,
      expectedBindingRevision: 3n,
      idempotencyKey: 'upsert-command-1',
    });

    expect(capabilityApi.upsertAgentCapabilityBinding).toHaveBeenCalledWith({
      bindingId: 'binding-mcp',
      agentId: 'agent-1',
      capabilityId: `mcp.tool.${'a'.repeat(64)}`,
      capabilityVersion: '7',
      enabled: true,
      approvalPolicy: CapabilityApprovalPolicy.MANUAL,
      expectedAgentVersion: 8n,
    }, 3n, 'upsert-command-1');
    expect(capabilityApi.listAgentCapabilityBindings).toHaveBeenCalledWith('agent-1');
    expect(capabilityApi.readAgentCapabilityReadiness).toHaveBeenCalledWith({
      agent_id: 'agent-1',
      runtime_snapshot_id: undefined,
      client_capability_session_id: 'session-desktop',
      provider_id: 'provider-topic',
      model_id: 'model-topic',
      execution_selection: undefined,
    });
  });

  it('projects a persisted binding when readiness reconciliation is degraded', async () => {
    capabilityApi.readAgentCapabilityReadiness.mockRejectedValueOnce(
      new Error('agent.capabilityReadinessFailed'),
    );

    await expect(useAgentCapabilityStore.getState().upsertBinding({
      agentId: mcpBinding.agentId,
      capabilityId: mcpBinding.capabilityId,
      capabilityVersion: mcpBinding.capabilityVersion,
      enabled: true,
      approvalPolicy: CapabilityApprovalPolicy.MANUAL,
      expectedAgentVersion: 8n,
      expectedBindingRevision: 0n,
      idempotencyKey: 'upsert-while-readiness-degraded',
    })).resolves.toBe(mcpBinding);

    expect(
      useAgentCapabilityStore.getState().bindingsByAgentId['agent-1'],
    ).toEqual([mcpBinding]);
  });

  it('joins source selectors through canonical manifest identity', async () => {
    await useAgentCapabilityStore.getState().loadCatalog();
    await useAgentCapabilityStore.getState().loadAgent('agent-1');
    const state = useAgentCapabilityStore.getState();

    expect(selectCapabilityManifestBySource(
      state,
      CapabilitySourceKind.MCP,
      'mcp_fixture_echo',
    )).toBe(mcpManifest);
    expect(selectAgentCapabilityBindingsBySource(
      state,
      'agent-1',
      CapabilitySourceKind.MCP,
    )).toEqual([mcpBinding]);
    expect(selectAgentCapabilityReadinessBySource(
      state,
      'agent-1',
      CapabilitySourceKind.MCP,
    )).toEqual(readiness.capabilities);
    expect(selectAgentCapabilityReadinessBySource(
      state,
      'agent-1',
      CapabilitySourceKind.CONNECTOR,
    )).toEqual([]);
  });

  it('loads every Knowledge descriptor page into the runtime-owned projection', async () => {
    const secondDescriptor = create(KnowledgeResourceDescriptorSchema, {
      ...knowledgeDescriptor,
      resourceId: 'knowledge-2',
      revision: 2n,
    });
    capabilityApi.listKnowledgeResourceDescriptors
      .mockResolvedValueOnce({
        descriptors: [knowledgeDescriptor],
        nextCursor: 'cursor-2',
      })
      .mockResolvedValueOnce({
        descriptors: [secondDescriptor],
        nextCursor: '',
      });

    await useAgentCapabilityStore.getState().loadKnowledgeDescriptors();

    expect(useAgentCapabilityStore.getState().knowledgeDescriptors).toEqual([
      knowledgeDescriptor,
      secondDescriptor,
    ]);
    expect(
      capabilityApi.listKnowledgeResourceDescriptors.mock.calls[1]?.[0].cursor,
    ).toBe('cursor-2');
  });

  it('mutates descriptors through generated requests and reconciles authority', async () => {
    const createRequest = create(CreateKnowledgeResourceDescriptorRequestSchema, {
      resourceKind: KnowledgeResourceKind.DOCUMENT,
      source: { case: 'stationContent', value: new Uint8Array([1, 2, 3]) },
      idempotencyKey: 'knowledge-create-1',
      title: 'Architecture notes',
    });
    const updateRequest = create(UpdateKnowledgeResourceDescriptorRequestSchema, {
      resourceId: knowledgeDescriptor.resourceId,
      expectedRevision: knowledgeDescriptor.revision,
      resourceKind: KnowledgeResourceKind.DOCUMENT,
      source: { case: 'stationContent', value: new Uint8Array([4, 5, 6]) },
      idempotencyKey: 'knowledge-update-1',
      title: 'Updated architecture notes',
    });
    const tombstoneRequest = create(
      TombstoneKnowledgeResourceDescriptorRequestSchema,
      {
        resourceId: knowledgeDescriptor.resourceId,
        expectedRevision: knowledgeDescriptor.revision,
        idempotencyKey: 'knowledge-delete-1',
        reason: 'retired',
      },
    );

    await useAgentCapabilityStore.getState().createKnowledgeDescriptor(createRequest);
    await useAgentCapabilityStore.getState().updateKnowledgeDescriptor(updateRequest);
    await useAgentCapabilityStore.getState().tombstoneKnowledgeDescriptor(
      tombstoneRequest,
    );

    expect(capabilityApi.createKnowledgeResourceDescriptor)
      .toHaveBeenCalledWith(createRequest);
    expect(capabilityApi.updateKnowledgeResourceDescriptor)
      .toHaveBeenCalledWith(updateRequest);
    expect(capabilityApi.tombstoneKnowledgeResourceDescriptor)
      .toHaveBeenCalledWith(tombstoneRequest);
    expect(capabilityApi.listKnowledgeResourceDescriptors).toHaveBeenCalledTimes(3);
    expect(capabilityApi.listCapabilityManifestInventory).toHaveBeenCalledTimes(3);
  });

  it('clears every actor-scoped projection on reset', async () => {
    await useAgentCapabilityStore.getState().loadCatalog();
    await useAgentCapabilityStore.getState().loadKnowledgeDescriptors();
    await useAgentCapabilityStore.getState().loadAgent('agent-1');

    useAgentCapabilityStore.getState().reset();

    expect(useAgentCapabilityStore.getState()).toMatchObject({
      manifests: [],
      knowledgeDescriptors: [],
      bindingsByAgentId: {},
      readinessByAgentId: {},
      readinessInputByAgentId: {},
      pendingMutations: {},
    });
  });
});

describe('Agent composer readiness projection', () => {
  function stationSnapshot(
    state: CapabilityReadinessState,
    expiresAtMs = 10_000,
    agentRevision = 8,
  ) {
    return create(CapabilityReadinessSnapshotSchema, {
      snapshotId: 'readiness-1',
      agentId: 'agent-1',
      runtimeSnapshotId: 'runtime-1',
      modelCapabilities: create(RuntimeCapabilitySnapshotSchema, {
        snapshotId: 'runtime-1',
      }),
      bindingRevisions: [
        `agent:agent-1:${agentRevision}`,
        'binding:binding-mcp:3',
      ],
      capabilities: [{
        capabilityId: mcpBinding.capabilityId,
        capabilityVersion: mcpBinding.capabilityVersion,
        bindingId: mcpBinding.bindingId,
        bindingRevision: mcpBinding.revision,
        state,
        authority: 'station-capability-authority',
        reasonCode: state === CapabilityReadinessState.READY
          ? 'capability_ready'
          : 'runtime_capability_unavailable',
      }],
      createdAt: timestampFromDate(new Date(1_000)),
      expiresAt: timestampFromDate(new Date(expiresAtMs)),
    });
  }

  it('allows only fresh Station snapshots in an accepted ready or degraded state', () => {
    expect(projectAgentComposerReadiness(
      'agent-1',
      8,
      [mcpBinding],
      stationSnapshot(CapabilityReadinessState.READY),
      5_000,
    )).toMatchObject({
      state: 'ready',
      compatibility: 'compatible',
      canSend: true,
      snapshotId: 'readiness-1',
      runtimeSnapshotId: 'runtime-1',
      authority: 'station-capability-authority',
    });
    expect(projectAgentComposerReadiness(
      'agent-1',
      8,
      [mcpBinding],
      stationSnapshot(CapabilityReadinessState.DEGRADED),
      5_000,
    )).toMatchObject({
      state: 'degraded',
      compatibility: 'degraded',
      canSend: true,
    });
  });

  it('blocks unknown, stale, and authoritative non-ready snapshots', () => {
    expect(projectAgentComposerReadiness(
      'agent-1',
      8,
      [mcpBinding],
      undefined,
      5_000,
    )).toMatchObject({
      state: 'unknown',
      canSend: false,
      reasonCode: 'readiness_snapshot_missing',
    });
    expect(projectAgentComposerReadiness(
      'agent-1',
      8,
      [mcpBinding],
      stationSnapshot(CapabilityReadinessState.READY, 4_999),
      5_000,
    )).toMatchObject({
      state: 'stale',
      canSend: false,
      reasonCode: 'readiness_snapshot_expired',
    });
    expect(projectAgentComposerReadiness(
      'agent-1',
      8,
      [mcpBinding],
      stationSnapshot(CapabilityReadinessState.UNAVAILABLE),
      5_000,
    )).toMatchObject({
      state: 'unavailable',
      compatibility: 'incompatible',
      canSend: false,
      reasonCode: 'runtime_capability_unavailable',
    });
  });

  it('does not block send when the only unavailable capabilities are platform-inapplicable', () => {
    const messageBinding = create(AgentCapabilityBindingSchema, {
      bindingId: 'binding-message',
      agentId: 'agent-1',
      capabilityId: 'message.send',
      capabilityVersion: '1',
      enabled: true,
      expectedAgentVersion: 8n,
      revision: 1n,
    });
    const snapshot = create(CapabilityReadinessSnapshotSchema, {
      snapshotId: 'readiness-platform',
      agentId: 'agent-1',
      runtimeSnapshotId: 'runtime-1',
      modelCapabilities: create(RuntimeCapabilitySnapshotSchema, { snapshotId: 'runtime-1' }),
      bindingRevisions: ['agent:agent-1:8', 'binding:binding-message:1', 'binding:binding-mcp:3'],
      capabilities: [
        {
          capabilityId: 'message.send',
          capabilityVersion: '1',
          bindingId: 'binding-message',
          bindingRevision: 1n,
          state: CapabilityReadinessState.UNAVAILABLE,
          authority: 'station-capability-authority',
          reasonCode: 'capability_unavailable_on_platform',
        },
        {
          capabilityId: mcpBinding.capabilityId,
          capabilityVersion: mcpBinding.capabilityVersion,
          bindingId: mcpBinding.bindingId,
          bindingRevision: mcpBinding.revision,
          state: CapabilityReadinessState.READY,
          authority: 'station-capability-authority',
          reasonCode: 'capability_ready',
        },
      ],
      createdAt: timestampFromDate(new Date(1_000)),
      expiresAt: timestampFromDate(new Date(10_000)),
    });

    expect(projectAgentComposerReadiness(
      'agent-1',
      8,
      [messageBinding, mcpBinding],
      snapshot,
      5_000,
    )).toMatchObject({ state: 'ready', canSend: true });
  });

  it('still blocks send when a platform-supported capability is unavailable', () => {
    const messageBinding = create(AgentCapabilityBindingSchema, {
      bindingId: 'binding-message',
      agentId: 'agent-1',
      capabilityId: 'message.send',
      capabilityVersion: '1',
      enabled: true,
      expectedAgentVersion: 8n,
      revision: 1n,
    });
    const snapshot = create(CapabilityReadinessSnapshotSchema, {
      snapshotId: 'readiness-mixed',
      agentId: 'agent-1',
      runtimeSnapshotId: 'runtime-1',
      modelCapabilities: create(RuntimeCapabilitySnapshotSchema, { snapshotId: 'runtime-1' }),
      bindingRevisions: ['agent:agent-1:8', 'binding:binding-message:1', 'binding:binding-mcp:3'],
      capabilities: [
        {
          capabilityId: 'message.send',
          capabilityVersion: '1',
          bindingId: 'binding-message',
          bindingRevision: 1n,
          state: CapabilityReadinessState.UNAVAILABLE,
          authority: 'station-capability-authority',
          reasonCode: 'capability_unavailable_on_platform',
        },
        {
          capabilityId: mcpBinding.capabilityId,
          capabilityVersion: mcpBinding.capabilityVersion,
          bindingId: mcpBinding.bindingId,
          bindingRevision: mcpBinding.revision,
          state: CapabilityReadinessState.UNAVAILABLE,
          authority: 'station-capability-authority',
          reasonCode: 'client_capability_unavailable',
        },
      ],
      createdAt: timestampFromDate(new Date(1_000)),
      expiresAt: timestampFromDate(new Date(10_000)),
    });

    expect(projectAgentComposerReadiness(
      'agent-1',
      8,
      [messageBinding, mcpBinding],
      snapshot,
      5_000,
    )).toMatchObject({ state: 'unavailable', canSend: false, reasonCode: 'client_capability_unavailable' });
  });

  it('allows a model turn when the Agent has no enabled capability bindings', () => {
    expect(projectAgentComposerReadiness(
      'agent-1',
      8,
      [],
      undefined,
      5_000,
    )).toMatchObject({
      state: 'ready',
      compatibility: 'compatible',
      canSend: true,
      reasonCode: 'no_enabled_capability_bindings',
      authority: 'station-capability-authority',
    });
  });

  it('rejects a snapshot that does not cover the selected Agent revision', () => {
    expect(projectAgentComposerReadiness(
      'agent-1',
      8,
      [mcpBinding],
      stationSnapshot(CapabilityReadinessState.READY, 10_000, 7),
      5_000,
    )).toMatchObject({
      state: 'stale',
      canSend: false,
      reasonCode: 'agent_revision_stale',
    });
  });
});
