import { create } from '@bufbuild/protobuf';
import { emptyTurnReading } from '@peers-touch/client-chat-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import * as wire from '../gen/proto/domain/agent/agent_pb';
import type { MobileAgentRuntimeSnapshot } from '../runtimes/agentRuntime';
import type { MobileAuthSession } from '../features/auth/authSession';

const state = vi.hoisted(() => ({
  snapshot: undefined as unknown as MobileAgentRuntimeSnapshot,
  session: undefined as unknown as MobileAuthSession | null,
  gateway: {
    getAgent: vi.fn(), getConversation: vi.fn(), listMessages: vi.fn(),
    listQueue: vi.fn(), listArtifacts: vi.fn(), getTurnDiagnostics: vi.fn(),
    listArtifactVersions: vi.fn(), listTurnArtifacts: vi.fn(),
  },
  callbacks: new Set<() => void>(),
}));
vi.mock('../runtimes/agentRuntime', () => ({
  mobileAgentRuntime: {
    getSnapshot: () => state.snapshot,
    subscribe: (callback: () => void) => {
      state.callbacks.add(callback);
      return () => state.callbacks.delete(callback);
    },
  },
}));
vi.mock('../features/auth/authStore', () => ({
  useAuthStore: { getState: () => ({ session: state.session }) },
}));
vi.mock('../features/agent/agentViewStore', () => ({
  readMobileAgentView: () => ({
    page: 'chat', topicId: 'conversation', agentId: 'agent',
    homePane: 'tasks', overlay: { kind: 'none' },
  }),
}));
vi.mock('../services/gateways/agentGateway', async importOriginal => ({
  ...await importOriginal<typeof import('../services/gateways/agentGateway')>(),
  createAgentGateway: () => state.gateway,
}));

import { mobileAgentAcceptanceActions as actions } from './agentActions';
import { AgentGatewayError } from '../services/gateways/agentGateway';

beforeEach(() => {
  vi.clearAllMocks();
  state.callbacks.clear();
  state.session = {
    stationPeerId: 'station', actorRef: { ptid: 'ptid:alice' },
    deviceId: 'device', lifecycleGeneration: 1, stationUrl: 'https://station.example',
    sessionId: 'session', authenticatedAt: 1,
  } as MobileAuthSession;
  state.snapshot = {
    session: state.session, generation: 3, phase: 'ready', agents: [
      create(wire.AgentSchema, { agentId: 'agent', ownerActorPtid: 'ptid:alice', builtinKey: 'peer', version: 4n }),
    ], selectedAgentId: 'agent', selectedConversationId: 'conversation',
    conversations: [], models: [], drafts: {}, queue: {}, readings: {},
    messages: { conversation: [
      { messageId: 'request', conversationId: 'conversation', turnId: 'turn',
        role: 'user', content: '原请求', seq: 1, createdAt: '', updatedAt: '' },
      { messageId: 'system', conversationId: 'conversation', role: 'system',
        content: 'unrendered secret', seq: 0, createdAt: '', updatedAt: '' },
    ] },
  } as unknown as MobileAgentRuntimeSnapshot;
  state.gateway.getAgent.mockResolvedValue(create(wire.GetAgentResponseSchema, {
    agent: state.snapshot.agents[0],
  }));
  state.gateway.getConversation.mockResolvedValue(create(wire.GetConversationResponseSchema, {
    conversation: { conversationId: 'conversation', agentId: 'agent' },
  }));
  state.gateway.listMessages.mockResolvedValue(create(wire.ListMessagesResponseSchema, {
    messages: [{ messageId: 'request', conversationId: 'conversation', turnId: 'turn' }],
  }));
  state.gateway.listQueue.mockResolvedValue(create(wire.ListQueuedTurnsResponseSchema));
  state.gateway.listArtifacts.mockResolvedValue(create(wire.ListTaskArtifactsResponseSchema));
  state.gateway.listArtifactVersions.mockResolvedValue(create(wire.ListArtifactVersionsResponseSchema));
  state.gateway.listTurnArtifacts.mockResolvedValue(create(wire.ListTurnArtifactsResponseSchema));
  state.gateway.getTurnDiagnostics.mockResolvedValue(create(wire.ExportTurnDiagnosticsResponseSchema, {
    replay: { turnId: 'turn', conversationId: 'conversation', agentId: 'agent' },
  }));
});
afterEach(() => {
  expect(state.callbacks.size).toBe(0);
});

it('reads the current native projection without exposing unrendered system messages or losing bigint identity', async () => {
  const value = await actions['agent.snapshot']();
  expect(value.agents).toMatchObject([{ builtinKey: 'peer', version: '4' }]);
  expect(value.messages).toMatchObject([{ messageId: 'request', content: '原请求' }]);
  expect(JSON.stringify(value)).not.toContain('unrendered secret');
  expect(state.gateway.getAgent).not.toHaveBeenCalled();
});

it('observes late native activity by original identity without inventing a tool call', async () => {
  state.snapshot = { ...state.snapshot, readings: { turn: { ...emptyTurnReading('attempt'), rows: [
    { sequence: 2, lastSequence: 4, kind: 'external_activity', itemId: 'original-item',
      attemptId: 'attempt', activityKind: 'file_change', status: 'completed',
      originalEventSeq: 2, capturePending: true, title: 'operation', detail: 'private detail' },
  ] } } };
  const value = await actions['agent.snapshot']();
  expect(value.readings).toMatchObject([{ turnId: 'turn', rows: [{
    sequence: 2, lastSequence: 4, kind: 'external_activity', itemId: 'original-item', attemptId: 'attempt',
    activityKind: 'file_change', status: 'completed', originalEventSeq: 2, capturePending: true,
  }] }]);
  expect(JSON.stringify(value.readings)).not.toMatch(/toolName|callId|private detail/);
});

it('refuses old actor content even before the runtime finishes teardown', async () => {
  state.session = { ...state.session!, actorRef: { ptid: 'ptid:bob' } } as MobileAuthSession;
  await expect(actions['agent.snapshot']()).rejects.toThrow('scopeUnavailable');
  await expect(actions['agent.station.readback']({ agentId: 'agent' })).rejects.toThrow('scopeUnavailable');
  expect(state.gateway.getAgent).not.toHaveBeenCalled();
});

it('uses the original Station read owners and keeps their object and queue revisions', async () => {
  const value = await actions['agent.station.readback']({
    agentId: 'agent', conversationId: 'conversation',
  });
  expect(value.agent).toMatchObject({ agent: { agentId: 'agent', version: '4' } });
  expect(value.conversation).toMatchObject({ conversation: { conversationId: 'conversation' } });
  expect(state.gateway.listQueue).toHaveBeenCalledWith('conversation', expect.any(AbortSignal));
});

it('rejects a conversation from another Agent before reading its messages', async () => {
  state.gateway.getConversation.mockResolvedValue(create(wire.GetConversationResponseSchema, {
    conversation: { conversationId: 'conversation', agentId: 'other-agent' },
  }));
  await expect(actions['agent.station.readback']({
    agentId: 'agent', conversationId: 'conversation',
  })).rejects.toThrow('originalMismatch');
  expect(state.gateway.listMessages).not.toHaveBeenCalled();
});

it('discards late Station reads after an actor generation changes', async () => {
  state.gateway.getAgent.mockImplementation(async () => {
    state.snapshot = { ...state.snapshot, generation: 4 };
    for (const callback of state.callbacks) callback();
    return create(wire.GetAgentResponseSchema, { agent: state.snapshot.agents[0] });
  });
  await expect(actions['agent.station.readback']({ agentId: 'agent' })).rejects.toThrow('scopeChanged');
});

it.each([
  { turnId: 'another-turn', conversationId: 'conversation', agentId: 'agent' },
  { turnId: 'turn', conversationId: 'another-conversation', agentId: 'agent' },
  { turnId: 'turn', conversationId: 'conversation', agentId: 'another-agent' },
])('rejects diagnostics for a different original object: %j', async replay => {
  state.gateway.getTurnDiagnostics.mockResolvedValue(create(wire.ExportTurnDiagnosticsResponseSchema, { replay }));
  await expect(actions['agent.station.readback']({
    agentId: 'agent', conversationId: 'conversation', turnId: 'turn',
  })).rejects.toThrow('originalMismatch');
});

it('rejects a foreign queue entry instead of returning it as current proof', async () => {
  state.gateway.listQueue.mockResolvedValue(create(wire.ListQueuedTurnsResponseSchema, {
    entries: [{ conversationId: 'other-conversation', agentId: 'agent' }],
  }));
  await expect(actions['agent.station.readback']({
    agentId: 'agent', conversationId: 'conversation',
  })).rejects.toThrow('originalMismatch');
});

it('reports original authorization refusal without leaking transport detail', async () => {
  state.gateway.getAgent.mockRejectedValue(new AgentGatewayError(
    { status: 403 } as ConstructorParameters<typeof AgentGatewayError>[0],
    { token: 'do-not-expose' },
  ));
  await expect(actions['agent.station.readback']({ agentId: 'agent' }))
    .rejects.toThrow('originalReadDenied.403');
});

it('observes original cached version identities without reading or producing file bytes', async () => {
  state.snapshot = { ...state.snapshot, artifacts: {
    catalogs: { conversation: { logical: [
      create(wire.LogicalArtifactSchema, { artifactId: 'artifact', conversationId: 'conversation' }),
    ], versions: [
      create(wire.ArtifactVersionSchema, { artifactId: 'artifact', versionId: 'v1', seq: 1, size: 9n }),
    ], files: [], error: '' } }, previews: {}, busy: '',
  } };
  expect((await actions['agent.snapshot']()).artifacts).toMatchObject({
    versions: [{ artifactId: 'artifact', versionId: 'v1', seq: 1, size: '9' }],
  });
  expect(state.gateway.listArtifactVersions).not.toHaveBeenCalled();
});

it('reads exact original version metadata and Turn file provenance through their owners', async () => {
  state.gateway.listArtifacts.mockResolvedValue(create(wire.ListTaskArtifactsResponseSchema, {
    artifacts: [{ artifactId: 'artifact', conversationId: 'conversation' }],
  }));
  state.gateway.listArtifactVersions.mockResolvedValue(create(wire.ListArtifactVersionsResponseSchema, {
    versions: [{ artifactId: 'artifact', versionId: 'v1', seq: 1, createdBy: 'ptid:alice', size: 9n }],
  }));
  state.gateway.listTurnArtifacts.mockResolvedValue(create(wire.ListTurnArtifactsResponseSchema, {
    artifacts: [{ artifactId: 'file', conversationId: 'conversation', turnId: 'turn', size: 9n }],
  }));
  const value = await actions['agent.station.readback']({
    agentId: 'agent', conversationId: 'conversation', turnId: 'turn', artifactId: 'artifact',
  });
  expect(value.artifactVersions).toMatchObject({ versions: [{ versionId: 'v1', size: '9' }] });
  expect(value.turnArtifacts).toMatchObject({ artifacts: [{ artifactId: 'file', turnId: 'turn' }] });
  expect(state.gateway.listTurnArtifacts).toHaveBeenCalledWith('conversation', ['turn'], expect.any(AbortSignal));
});

it('refuses an artifact outside the original Conversation before reading versions', async () => {
  await expect(actions['agent.station.readback']({
    agentId: 'agent', conversationId: 'conversation', artifactId: 'foreign',
  })).rejects.toThrow('originalMismatch');
  expect(state.gateway.listArtifactVersions).not.toHaveBeenCalled();
});

it('requires the original Conversation for a version read', async () => {
  await expect(actions['agent.station.readback']({
    agentId: 'agent', artifactId: 'artifact',
  })).rejects.toThrow('conversationRequired');
  expect(state.gateway.getAgent).not.toHaveBeenCalled();
});

it.each([
  [{ artifactId: 'foreign', versionId: 'v1', seq: 1, createdBy: 'ptid:alice' }],
  [{ artifactId: 'artifact', versionId: 'v1', seq: 1, createdBy: 'ptid:bob' }],
  [{ artifactId: 'artifact', versionId: '', seq: 1, createdBy: 'ptid:alice' }],
  [{ artifactId: 'artifact', versionId: 'v1', seq: 0, createdBy: 'ptid:alice' }],
  [
    { artifactId: 'artifact', versionId: 'v1', seq: 1, createdBy: 'ptid:alice' },
    { artifactId: 'artifact', versionId: 'v1', seq: 2, createdBy: 'ptid:alice' },
  ],
  [
    { artifactId: 'artifact', versionId: 'v1', seq: 1, createdBy: 'ptid:alice' },
    { artifactId: 'artifact', versionId: 'v2', seq: 1, createdBy: 'ptid:alice' },
  ],
])('refuses foreign or ambiguous version provenance: %j', async (...versions) => {
  state.gateway.listArtifacts.mockResolvedValue(create(wire.ListTaskArtifactsResponseSchema, {
    artifacts: [{ artifactId: 'artifact', conversationId: 'conversation' }],
  }));
  state.gateway.listArtifactVersions.mockResolvedValue(create(wire.ListArtifactVersionsResponseSchema, { versions }));
  await expect(actions['agent.station.readback']({
    agentId: 'agent', conversationId: 'conversation', artifactId: 'artifact',
  })).rejects.toThrow('originalMismatch');
});

it('refuses repeated file identities even when the original Turn matches', async () => {
  const file = { artifactId: 'file', conversationId: 'conversation', turnId: 'turn' };
  state.gateway.listTurnArtifacts.mockResolvedValue(create(wire.ListTurnArtifactsResponseSchema, {
    artifacts: [file, file],
  }));
  await expect(actions['agent.station.readback']({
    agentId: 'agent', conversationId: 'conversation', turnId: 'turn',
  })).rejects.toThrow('originalMismatch');
});

it.each([
  { artifactId: 'file', conversationId: 'foreign', turnId: 'turn' },
  { artifactId: 'file', conversationId: 'conversation', turnId: 'foreign' },
])('refuses a file from another original Turn: %j', async file => {
  state.gateway.listTurnArtifacts.mockResolvedValue(create(wire.ListTurnArtifactsResponseSchema, { artifacts: [file] }));
  await expect(actions['agent.station.readback']({
    agentId: 'agent', conversationId: 'conversation', turnId: 'turn',
  })).rejects.toThrow('originalMismatch');
});

it('discards version readback after the authenticated scope changes', async () => {
  state.gateway.listArtifacts.mockResolvedValue(create(wire.ListTaskArtifactsResponseSchema, {
    artifacts: [{ artifactId: 'artifact', conversationId: 'conversation' }],
  }));
  state.gateway.listArtifactVersions.mockImplementation(async () => {
    state.snapshot = { ...state.snapshot, generation: 4 };
    for (const callback of state.callbacks) callback();
    return create(wire.ListArtifactVersionsResponseSchema);
  });
  await expect(actions['agent.station.readback']({
    agentId: 'agent', conversationId: 'conversation', artifactId: 'artifact',
  })).rejects.toThrow('scopeChanged');
});

it('rejects an oversized readback instead of silently truncating proof', async () => {
  state.snapshot = { ...state.snapshot, messages: { conversation: [{
    ...state.snapshot.messages.conversation[0], content: '界'.repeat(3 * 1024 * 1024),
  }] } };
  await expect(actions['agent.snapshot']()).rejects.toThrow('readbackTooLarge');
});
