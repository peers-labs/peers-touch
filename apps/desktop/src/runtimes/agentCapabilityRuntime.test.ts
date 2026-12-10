import { describe, expect, it, vi } from 'vitest';

import type { AgentCapabilitySessionList } from '../services/desktop_api';
import {
  authorityEventAgentId,
  hookInvalidationFromAgentEvent,
  reconcileAgentCapabilityProjection,
  resolvePinnedClientCapabilitySessionId,
  selectActiveCapabilitySession,
  selectAuthorityStreamAgentIds,
  topicInvalidationFromAgentEvent,
} from './agentCapabilityRuntime';

type CapabilitySession = AgentCapabilitySessionList['sessions'][number];

function session(
  sessionId: string,
  platform: string,
  expiresAtSeconds: number,
  leaseRevision = 1,
): CapabilitySession {
  return {
    session_id: sessionId,
    ptid: 'ptid:actor-1',
    device_id: `device-${sessionId}`,
    platform,
    typed_capabilities: [],
    expires_at: { seconds: expiresAtSeconds, nanos: 0 },
    connection_id: `connection-${sessionId}`,
    lease_id: `lease-${sessionId}`,
    lease_revision: leaseRevision,
  };
}

describe('selectActiveCapabilitySession', () => {
  const nowMs = 1_000_000;

  it('selects the active Desktop session', () => {
    const sessions = [
      session('desktop-session', 'CLIENT_PLATFORM_DESKTOP', 2_000),
      session('mobile-session', 'CLIENT_PLATFORM_MOBILE', 2_000),
    ];

    expect(selectActiveCapabilitySession(sessions, nowMs)?.session_id)
      .toBe('desktop-session');
  });

  it('does not fall back to the only active session from another platform', () => {
    const sessions = [
      session('expired-desktop', 'CLIENT_PLATFORM_DESKTOP', 900),
      session('mobile-session', 'CLIENT_PLATFORM_MOBILE', 2_000),
    ];

    expect(selectActiveCapabilitySession(sessions, nowMs)).toBeUndefined();
  });

  it('rejects expired sessions and does not guess across multiple platforms', () => {
    const sessions = [
      session('expired-desktop', 'CLIENT_PLATFORM_DESKTOP', 900),
      session('mobile-a', 'CLIENT_PLATFORM_MOBILE', 2_000),
      session('mobile-b', 'CLIENT_PLATFORM_MOBILE', 3_000),
    ];

    expect(selectActiveCapabilitySession(sessions, nowMs)).toBeUndefined();
  });

  it('chooses the freshest preferred session deterministically', () => {
    const sessions = [
      session('desktop-old', 'CLIENT_PLATFORM_DESKTOP', 2_000, 5),
      session('desktop-new', 'CLIENT_PLATFORM_DESKTOP', 3_000, 1),
    ];

    expect(selectActiveCapabilitySession(sessions, nowMs)?.session_id)
      .toBe('desktop-new');
  });
});

describe('resolvePinnedClientCapabilitySessionId', () => {
  const nowMs = 1_000_000;

  it('keeps the readiness-selected session while it remains live', () => {
    const sessions = [
      session('desktop-new', 'CLIENT_PLATFORM_DESKTOP', 3_000, 1),
      session('desktop-old', 'CLIENT_PLATFORM_DESKTOP', 2_000, 5),
    ];

    expect(resolvePinnedClientCapabilitySessionId(
      'desktop-old',
      sessions,
      nowMs,
    )).toBe('desktop-old');
  });

  it('falls back to the live selection when the readiness pin is orphaned', () => {
    const sessions = [
      session('desktop-orphan', 'CLIENT_PLATFORM_DESKTOP', 900, 5),
      session('desktop-new', 'CLIENT_PLATFORM_DESKTOP', 3_000, 1),
    ];

    expect(resolvePinnedClientCapabilitySessionId(
      'desktop-orphan',
      sessions,
      nowMs,
    )).toBe('desktop-new');
  });

  it('returns undefined when no desktop executor is registered', () => {
    const sessions = [
      session('mobile-only', 'CLIENT_PLATFORM_MOBILE', 3_000, 1),
    ];

    expect(resolvePinnedClientCapabilitySessionId(
      'desktop-orphan',
      sessions,
      nowMs,
    )).toBeUndefined();
  });

  it('selects the live session when readiness carried no pin', () => {
    const sessions = [
      session('desktop-new', 'CLIENT_PLATFORM_DESKTOP', 3_000, 1),
    ];

    expect(resolvePinnedClientCapabilitySessionId(
      undefined,
      sessions,
      nowMs,
    )).toBe('desktop-new');
  });
});

describe('authorityEventAgentId', () => {
  it('accepts only the canonical authority invalidation envelope', () => {
    expect(authorityEventAgentId({
      streamId: 'stream-1',
      agentId: 'agent-1',
      event: 'agent.authority.invalidated',
      data: { payload: { agent_id: 'agent-1' } },
    })).toBe('agent-1');
    expect(authorityEventAgentId({
      streamId: 'stream-1',
      agentId: 'agent-1',
      event: 'agent.updated',
      data: { payload: { agent_id: 'agent-1' } },
    })).toBe('');
  });
});

describe('topicInvalidationFromAgentEvent', () => {
  const scope = { actorPtid: 'ptid:actor', stationPeerId: 'station-1', sessionEpoch: 1, agentId: 'agent-1' };
  const original = {
    streamId: 'stream-1', agentId: scope.agentId, event: 'agent.turn.completed',
    data: { payload: { turn_id: 'turn-1', conversation_id: 'topic-1' } },
  };

  it('projects lifecycle and reconnect hints without fabricating an execution or message', () => {
    expect(topicInvalidationFromAgentEvent(original, scope)).toEqual({
      ...scope, event: original.event, conversationId: 'topic-1',
    });
    expect(topicInvalidationFromAgentEvent({ ...original, event: 'connected', data: {} }, scope))
      .toEqual({ ...scope, event: 'connected' });
    for (const event of ['agent.turn.failed', 'agent.turn.cancelled']) {
      expect(topicInvalidationFromAgentEvent({
        ...original, event, data: { payload: { turn_id: 'turn-1' } },
      }, scope)).toEqual({ ...scope, event, conversationId: undefined });
    }
  });

  it.each([
    { agentId: 'other-agent' },
    { event: 'agent.authority.invalidated' },
    { data: { payload: [] } },
    { data: { payload: { conversation_id: 'topic-1' } } },
    { data: { payload: { turn_id: 'turn-1' } } },
    { data: { ...original.data, actor_ptid: 'ptid:other' } },
    { data: { ...original.data, agent_id: 'other-agent' } },
    { data: { ...original.data, metadata: { agent_id: 'other-agent' } } },
    { data: { ...original.data, event_type: 'agent.turn.started' } },
  ])('rejects malformed or foreign notification identity: %j', (override) => {
    expect(topicInvalidationFromAgentEvent({ ...original, ...override }, scope)).toBeNull();
  });
});

describe('actor directory notifications', () => {
  const scope = { actorPtid: 'actor', stationPeerId: 'station', sessionEpoch: 1, agentId: '' };
  const payload = {
    streamId: 'directory', agentId: '', event: 'agent.conversation.invalidated',
    data: { actor_ptid: 'actor', agent_id: 'agent-7', event_type: 'agent.conversation.invalidated',
      payload: { conversation_id: 'conversation-7', version: 8 } },
  };
  it('invalidates another Agent without a Turn identity or a per-Agent stream', () => {
    expect(topicInvalidationFromAgentEvent(payload, scope)).toMatchObject({
      agentId: 'agent-7', conversationId: 'conversation-7', actorPtid: 'actor',
    });
  });
  it('refuses foreign or missing directory ownership', () => {
    expect(topicInvalidationFromAgentEvent({ ...payload, data: { ...payload.data, actor_ptid: 'foreign' } }, scope)).toBeNull();
    expect(topicInvalidationFromAgentEvent({ ...payload, data: { ...payload.data, actor_ptid: '' } }, scope)).toBeNull();
  });
});

describe('hookInvalidationFromAgentEvent', () => {
  const scope = { actorPtid: 'ptid:actor', stationPeerId: 'station-1', sessionEpoch: 1, agentId: 'agent-1' };
  const original = {
    streamId: 'stream-1', agentId: scope.agentId, event: 'agent.hook.run.invalidated',
    data: { event_type: 'agent.hook.run.invalidated', actor_ptid: scope.actorPtid,
      agent_id: scope.agentId, metadata: { agent_id: scope.agentId },
      payload: { run_id: 'run-1', conversation_id: 'conversation-1', session_id: 'conversation-1' } },
  };
  it('projects only original Hook identity without creating a Turn or carrying private input', () => {
    expect(hookInvalidationFromAgentEvent({
      ...original, data: { ...original.data, payload: { ...original.data.payload, input: 'private' } },
    }, scope)).toEqual({ ...scope, runId: 'run-1', conversationId: 'conversation-1', sessionId: 'conversation-1' });
    expect(topicInvalidationFromAgentEvent(original, scope)).toBeNull();
  });
  it.each([
    { agentId: 'other-agent' },
    { event: 'agent.turn.started' },
    { data: { ...original.data, actor_ptid: 'other-actor' } },
    { data: { ...original.data, actor_ptid: undefined } },
    { data: { ...original.data, agent_id: 'other-agent' } },
    { data: { ...original.data, event_type: 'agent.turn.started' } },
    { data: { ...original.data, metadata: { agent_id: 'other-agent' } } },
    { data: { ...original.data, payload: null } },
    { data: { ...original.data, payload: [] } },
    { data: { ...original.data, payload: { ...original.data.payload, run_id: '' } } },
    { data: { ...original.data, payload: { ...original.data.payload, session_id: 'other-session' } } },
    { data: { ...original.data, payload: { ...original.data.payload, conversation_id: '' } } },
  ])('rejects incomplete or foreign original Hook identity: %j', override => {
    expect(hookInvalidationFromAgentEvent({ ...original, ...override }, scope)).toBeNull();
  });
});

describe('selectAuthorityStreamAgentIds', () => {
  const agents = Array.from({ length: 7 }, (_, index) => ({
    id: `agent-${index + 1}`,
    name: `Agent ${index + 1}`,
  }));

  it('prioritizes the selected Agent within a bounded stream set', () => {
    expect(selectAuthorityStreamAgentIds(agents, 'Agent 7')).toEqual([
      'agent-7',
      'agent-1',
      'agent-2',
      'agent-3',
    ]);
  });

  it('uses stable roster order when the selected Agent is unavailable', () => {
    expect(selectAuthorityStreamAgentIds(agents, 'Missing')).toEqual([
      'agent-1',
      'agent-2',
      'agent-3',
      'agent-4',
    ]);
  });
});

describe('reconcileAgentCapabilityProjection', () => {
  it('reconciles descriptors with catalog and per-Agent authority state', async () => {
    const authorityStore = {
      loadCatalog: vi.fn().mockResolvedValue(undefined),
      loadKnowledgeDescriptors: vi.fn().mockResolvedValue(undefined),
      loadAgent: vi.fn().mockResolvedValue(undefined),
    };

    await reconcileAgentCapabilityProjection(
      authorityStore,
      ['agent-1', 'agent-2'],
      'session-desktop',
    );

    expect(authorityStore.loadCatalog).toHaveBeenCalledOnce();
    expect(authorityStore.loadKnowledgeDescriptors).toHaveBeenCalledOnce();
    expect(authorityStore.loadAgent).toHaveBeenNthCalledWith(1, 'agent-1', {
      runtimeSnapshotId: undefined,
      clientCapabilitySessionId: 'session-desktop',
      providerId: undefined,
      modelId: undefined,
      executionSelection: undefined,
    });
    expect(authorityStore.loadAgent).toHaveBeenNthCalledWith(2, 'agent-2', {
      runtimeSnapshotId: undefined,
      clientCapabilitySessionId: 'session-desktop',
      providerId: undefined,
      modelId: undefined,
      executionSelection: undefined,
    });
  });

  it('binds the selected Topic model only to its Agent projection', async () => {
    const authorityStore = {
      loadCatalog: vi.fn().mockResolvedValue(undefined),
      loadKnowledgeDescriptors: vi.fn().mockResolvedValue(undefined),
      loadAgent: vi.fn().mockResolvedValue(undefined),
    };

    await reconcileAgentCapabilityProjection(
      authorityStore,
      ['agent-1', 'agent-2'],
      'session-desktop',
      {
        agentId: 'agent-2',
        providerId: 'provider-topic',
        modelId: 'model-topic',
      },
    );

    expect(authorityStore.loadAgent).toHaveBeenNthCalledWith(1, 'agent-1', {
      runtimeSnapshotId: undefined,
      clientCapabilitySessionId: 'session-desktop',
      providerId: undefined,
      modelId: undefined,
      executionSelection: undefined,
    });
    expect(authorityStore.loadAgent).toHaveBeenNthCalledWith(2, 'agent-2', {
      runtimeSnapshotId: undefined,
      clientCapabilitySessionId: 'session-desktop',
      providerId: 'provider-topic',
      modelId: 'model-topic',
      executionSelection: undefined,
    });
  });

  it('bounds per-Agent authority projection concurrency', async () => {
    let activeLoads = 0;
    let maximumActiveLoads = 0;
    const releases: Array<() => void> = [];
    const authorityStore = {
      loadCatalog: vi.fn().mockResolvedValue(undefined),
      loadKnowledgeDescriptors: vi.fn().mockResolvedValue(undefined),
      loadAgent: vi.fn(async () => {
        activeLoads += 1;
        maximumActiveLoads = Math.max(maximumActiveLoads, activeLoads);
        await new Promise<void>((resolve) => {
          releases.push(resolve);
        });
        activeLoads -= 1;
      }),
    };

    const reconciliation = reconcileAgentCapabilityProjection(
      authorityStore,
      ['agent-1', 'agent-2', 'agent-3', 'agent-4', 'agent-5'],
    );
    await vi.waitFor(() => {
      expect(authorityStore.loadAgent).toHaveBeenCalledTimes(2);
    });
    releases.splice(0).forEach((release) => release());
    await vi.waitFor(() => {
      expect(authorityStore.loadAgent).toHaveBeenCalledTimes(4);
    });
    releases.splice(0).forEach((release) => release());
    await vi.waitFor(() => {
      expect(authorityStore.loadAgent).toHaveBeenCalledTimes(5);
    });
    releases.splice(0).forEach((release) => release());
    await reconciliation;

    expect(maximumActiveLoads).toBe(2);
    expect(authorityStore.loadAgent).toHaveBeenCalledTimes(5);
  });

  it('settles all Agent projections before propagating a failure', async () => {
    const failure = new Error('agent-2 failed');
    const authorityStore = {
      loadCatalog: vi.fn().mockResolvedValue(undefined),
      loadKnowledgeDescriptors: vi.fn().mockResolvedValue(undefined),
      loadAgent: vi.fn(async (agentId: string) => {
        if (agentId === 'agent-2') throw failure;
      }),
    };

    await expect(reconcileAgentCapabilityProjection(
      authorityStore,
      ['agent-1', 'agent-2', 'agent-3'],
    )).rejects.toBe(failure);

    expect(authorityStore.loadAgent).toHaveBeenCalledTimes(3);
  });
});
