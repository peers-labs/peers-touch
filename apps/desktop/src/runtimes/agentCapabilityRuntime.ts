import type { RuntimeDescriptor } from '../kernel/runtime';
import { eventBus } from '../kernel/events/bus';
import { EVENT } from '../kernel/events/catalog';
import type { AgentHookRunInvalidatedPayload, AgentTopicProjectionInvalidatedPayload } from '../kernel/events/types';
import {
  api,
  streamAgentEvents,
  type AgentCapabilitySessionList,
  type AgentEventStreamPayload,
  type ExecutionSelection,
} from '../services/desktop_api';
import { useAgentStore } from '../store/agent';
import { useAgentTopicStore } from '../store/agentTopics';
import { useChatStore } from '../store/chat';
import { createAgentDraftKey } from '../store/agentDraft';
import {
  useAgentCapabilityStore,
  type AgentCapabilityState,
} from '../store/agentCapabilities';
import { useAgentConnectorStore } from '../store/agentConnectors';
import { useMCPStore } from '../store/mcp';
import { useProviderStore } from '../store/provider';
import { useSkillStore } from '../store/skill';
import { useToolStore } from '../store/tool';
import { useSessionStore } from '../store/session';
import { log } from '../utils/logger';
import { resolveTopicModelSelection, sameExecutionSelection } from '../utils/topicModelSelection';

const CAPABILITY_RECONCILE_INTERVAL_MS = 60_000;
const SESSION_WARMUP_INTERVAL_MS = 1_000;
const SESSION_WARMUP_MAX_INTERVAL_MS = 10_000;
// After a renderer reload the identity session is restored in tens of
// milliseconds, but the capability worker re-registers its lease a few
// seconds later. Warmup polls only the session roster through that gap so
// composer readiness converges without waiting for the periodic
// reconciliation. In environments where the executor never registers
// (identity activation unavailable) the poll backs off and MUST NOT reload
// the full provider/agent/catalog projection.
const SESSION_WARMUP_ATTEMPTS = 20;
const AGENT_PROJECTION_CONCURRENCY = 2;
// Bounded roster policy retained for the pure authority-stream selector; the
// transport itself is the single Actor-scoped directory subscription below.
const MAX_AUTHORITY_STREAMS = 4;
const AUTHORITY_ONLY_REASONS = new Set([
  'capability-session-warmup',
  'agent-or-default-model-selection',
  'topic-model-selection',
  'topic-selection',
]);

let installed = false;
let runtimeGeneration = 0;
let reconcileTimer: ReturnType<typeof setInterval> | null = null;
let warmupTimer: ReturnType<typeof setTimeout> | null = null;
let warmupAttempts = 0;
let warmupIntervalMs = SESSION_WARMUP_INTERVAL_MS;
let fullLoadInFlight: Promise<void> | null = null;
let pendingFullLoadReason: string | null = null;
let runtimeUnsubscribers: Array<() => void> = [];
let authorityStream: AbortController | null = null;

export type CapabilitySession = AgentCapabilitySessionList['sessions'][number];
type AgentCapabilityProjectionStore = Pick<
  AgentCapabilityState,
  'loadCatalog' | 'loadKnowledgeDescriptors' | 'loadAgent'
>;
export interface AgentCapabilityRuntimeSelection {
  agentId: string;
  providerId: string;
  modelId: string;
  executionSelection?: ExecutionSelection;
}

function capabilitySessionExpiresAtMs(session: CapabilitySession): number {
  if (!session.expires_at) return 0;
  return (
    session.expires_at.seconds * 1_000
    + Math.floor(session.expires_at.nanos / 1_000_000)
  );
}

export function isLiveDesktopCapabilitySession(
  session: CapabilitySession,
  nowMs = Date.now(),
): boolean {
  return Boolean(session.session_id)
    && session.platform === 'CLIENT_PLATFORM_DESKTOP'
    && capabilitySessionExpiresAtMs(session) > nowMs;
}

export function selectActiveCapabilitySession(
  sessions: readonly CapabilitySession[],
  nowMs = Date.now(),
): CapabilitySession | undefined {
  return sessions
    .filter((session) => isLiveDesktopCapabilitySession(session, nowMs))
    .sort((left, right) => {
      const expiryDelta =
        capabilitySessionExpiresAtMs(right) - capabilitySessionExpiresAtMs(left);
      if (expiryDelta !== 0) return expiryDelta;
      return right.lease_revision - left.lease_revision;
    })[0];
}

// Resolves the session a turn must pin: the readiness-selected session when
// it is still live in Station's session list, otherwise the current live
// selection. Returns undefined when no desktop executor is registered, in
// which case client-owned capabilities are unavailable and the composer gate
// blocks dispatch rather than pinning an orphaned session.
export function resolvePinnedClientCapabilitySessionId(
  readinessSelectedSessionId: string | undefined,
  sessions: readonly CapabilitySession[] = useAgentCapabilityStore.getState().capabilitySessions,
  nowMs = Date.now(),
): string | undefined {
  if (
    readinessSelectedSessionId
    && sessions.some(
      (session) =>
        session.session_id === readinessSelectedSessionId
        && isLiveDesktopCapabilitySession(session, nowMs),
    )
  ) {
    return readinessSelectedSessionId;
  }
  return selectActiveCapabilitySession(sessions, nowMs)?.session_id;
}

function clearCapabilitySessionWarmup(): void {
  if (warmupTimer !== null) {
    clearTimeout(warmupTimer);
    warmupTimer = null;
  }
  warmupAttempts = 0;
  warmupIntervalMs = SESSION_WARMUP_INTERVAL_MS;
}

// Polls only the capability session roster (one IPC). Warmup must never run
// the full projection load: when identity activation stays unavailable the
// old behaviour re-issued providers/models/agents/applets/connectors/MCP/
// skills/tools every second for the whole session, flooding IPC and the
// renderer event loop.
async function pollCapabilitySessions(
  generation: number,
): Promise<CapabilitySession | undefined> {
  const listed = await api.listAgentCapabilitySessions();
  if (!installed || generation !== runtimeGeneration) return undefined;
  useAgentCapabilityStore.getState().setCapabilitySessions(listed.sessions);
  return selectActiveCapabilitySession(listed.sessions);
}

function armCapabilitySessionWarmup(generation: number): void {
  if (!installed || warmupTimer !== null) return;
  if (warmupAttempts >= SESSION_WARMUP_ATTEMPTS) {
    // This arming window is exhausted. The periodic full load re-arms.
    warmupAttempts = 0;
    warmupIntervalMs = SESSION_WARMUP_INTERVAL_MS;
    return;
  }
  warmupTimer = setTimeout(() => {
    warmupTimer = null;
    if (!installed || generation !== runtimeGeneration) return;
    warmupAttempts += 1;
    void (async () => {
      try {
        const activeSession = await pollCapabilitySessions(generation);
        if (!installed || generation !== runtimeGeneration) return;
        if (activeSession) {
          // The executor just registered: one full projection load binds
          // catalog/authority state to the live session.
          clearCapabilitySessionWarmup();
          await requestFullCapabilityLoad('capability-session-live');
          return;
        }
      } catch (error) {
        log.warn('agentCapabilityRuntime', 'capability session warmup poll failed', {
          attempt: warmupAttempts,
          error: String(error),
        });
      }
      warmupIntervalMs = Math.min(
        Math.round(warmupIntervalMs * 1.5),
        SESSION_WARMUP_MAX_INTERVAL_MS,
      );
      armCapabilitySessionWarmup(generation);
    })();
  }, warmupIntervalMs);
}

export async function reconcileAgentCapabilityProjection(
  authorityStore: AgentCapabilityProjectionStore,
  agentIds: readonly string[],
  clientCapabilitySessionId?: string,
  runtimeSelection?: AgentCapabilityRuntimeSelection,
): Promise<void> {
  const failures: unknown[] = new Array(agentIds.length);
  let nextAgentIndex = 0;
  const reconcileAgents = Array.from(
    {
      length: Math.min(AGENT_PROJECTION_CONCURRENCY, agentIds.length),
    },
    async () => {
      while (nextAgentIndex < agentIds.length) {
        const index = nextAgentIndex;
        nextAgentIndex += 1;
        try {
          await authorityStore.loadAgent(agentIds[index], {
            runtimeSnapshotId: undefined,
            clientCapabilitySessionId,
            providerId: runtimeSelection?.agentId === agentIds[index]
              ? runtimeSelection.providerId
              : undefined,
            modelId: runtimeSelection?.agentId === agentIds[index]
              ? runtimeSelection.modelId
              : undefined,
            executionSelection: runtimeSelection?.agentId === agentIds[index]
              ? runtimeSelection.executionSelection
              : undefined,
          });
        } catch (error) {
          failures[index] = error;
        }
      }
    },
  );
  const [globalProjection, agentProjection] = await Promise.allSettled([
    Promise.all([
      authorityStore.loadCatalog(),
      authorityStore.loadKnowledgeDescriptors(),
    ]),
    Promise.all(reconcileAgents),
  ]);
  if (globalProjection.status === 'rejected') {
    throw globalProjection.reason;
  }
  if (agentProjection.status === 'rejected') {
    throw agentProjection.reason;
  }
  const firstFailure = failures.find((failure) => failure !== undefined);
  if (firstFailure !== undefined) {
    throw firstFailure;
  }
}

// Pure roster policy from the bounded per-Agent stream design. The merged
// transport owns one Actor-scoped directory subscription (see
// docs/client/desktop/runtime-projections.md), so this selector no longer
// allocates streams; it remains the tested ordering contract for authority
// roster selection.
export function selectAuthorityStreamAgentIds(
  agents: ReadonlyArray<{ id: string; name: string }>,
  selectedAgentName: string,
): string[] {
  const selectedAgentId = agents
    .find((agent) => agent.name === selectedAgentName)
    ?.id.trim();
  return Array.from(new Set([
    selectedAgentId,
    ...agents.map((agent) => agent.id.trim()),
  ].filter((agentId): agentId is string => Boolean(agentId))))
    .slice(0, MAX_AUTHORITY_STREAMS);
}

async function runFullCapabilityLoad(
  reason: string,
  generation: number,
): Promise<void> {
  if (!installed) return;
  log.info('agentCapabilityRuntime', 'loading agent capability projections', { reason });
  const [listedCapabilitySessions] = await Promise.all([
    api.listAgentCapabilitySessions(),
    AUTHORITY_ONLY_REASONS.has(reason) ? Promise.resolve() : Promise.all([
      useProviderStore.getState().loadProviders(),
      useAgentStore.getState().loadModels(),
      useAgentStore.getState().loadAgents(),
      useAgentStore.getState().loadApplets(),
      // OAuth connector manifest sync can reject on a stale Station revision
      // (409 connector_projection_superseded). Connectors are independent of
      // built-in device capabilities (browser/terminal/computer-use); a
      // connector failure must not abort the whole projection and skip the
      // readiness/command-snapshot reconciliation that advertises device tools.
      useAgentConnectorStore.getState().loadConnectors().catch((error: unknown) => {
        log.warn('agentCapabilityRuntime', 'connector load failed; continuing device capability projection', {
          error: String(error),
        });
      }),
      useMCPStore.getState().loadServers(),
      useSkillStore.getState().loadSkills(),
      useToolStore.getState().loadTools(),
    ]),
  ]);
  if (!installed || generation !== runtimeGeneration) return;
  const capabilityStore = useAgentCapabilityStore.getState();
  capabilityStore.setCapabilitySessions(listedCapabilitySessions.sessions);
  const activeSession = selectActiveCapabilitySession(
    listedCapabilitySessions.sessions,
  );
  if (activeSession) {
    clearCapabilitySessionWarmup();
  } else {
    armCapabilitySessionWarmup(generation);
  }

  const authorityStore = capabilityStore;
  const agentState = useAgentStore.getState();
  const selectedAgent = agentState.agents.find(
    (agent) => agent.name === agentState.selectedAgent,
  );
  const selectedTopic = selectedAgent
    ? useAgentTopicStore.getState()
      .getTopicsForAgent(selectedAgent.id)
      .find((topic) => topic.key === useChatStore.getState().currentSessionKey)
    : undefined;
  const modelSelection = resolveTopicModelSelection(
    agentState.availableModels,
    selectedTopic?.model_override ?? '',
    selectedTopic?.provider_override ?? '',
    agentState.defaultModel,
    agentState.defaultProviderId,
    selectedTopic?.execution_selection,
    agentState.defaultExecutionSelection,
    true,
  );
  const runtimeSelection = selectedAgent
    ? {
        agentId: selectedAgent.id,
        providerId: modelSelection.providerId,
        modelId: modelSelection.modelId,
        executionSelection: modelSelection.executionSelection,
      }
    : undefined;
  const agentIds = selectedAgent?.id.trim() ? [selectedAgent.id.trim()] : [];
  syncAuthorityStream();
  await reconcileAgentCapabilityProjection(
    authorityStore,
    agentIds,
    activeSession?.session_id,
    runtimeSelection,
  );
}

// Overlapping triggers share one flight. An invalidation received during that
// read requires one trailing read of the latest selection.
function requestFullCapabilityLoad(reason: string): Promise<void> {
  if (fullLoadInFlight) {
    pendingFullLoadReason = reason;
    return fullLoadInFlight;
  }
  const generation = runtimeGeneration;
  const inFlight = (async () => {
    let nextReason: string | null = reason;
    let failure: unknown;
    do {
      pendingFullLoadReason = null;
      try {
        await runFullCapabilityLoad(nextReason, generation);
        failure = undefined;
      } catch (error) {
        failure = error;
      }
      nextReason = pendingFullLoadReason;
    } while (installed && generation === runtimeGeneration && nextReason);
    if (failure !== undefined) throw failure;
  })();
  const guard: Promise<void> = inFlight
    .catch((error) => {
      log.warn('agentCapabilityRuntime', 'capability projection load failed', {
        reason,
        error: String(error),
      });
    })
    .then(() => undefined)
    .finally(() => {
      // A generation that reinstalled the runtime may own a newer load.
      if (fullLoadInFlight === guard) fullLoadInFlight = null;
    });
  fullLoadInFlight = guard;
  // The originating caller observes rejection; concurrent joiners share the
  // guarded settlement.
  return inFlight;
}

export function authorityEventAgentId(
  payload: AgentEventStreamPayload,
): string {
  if (!['agent.authority.invalidated', 'agent.created', 'agent.deleted'].includes(payload.event)) return '';
  const envelope = payload.data.payload;
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return '';
  }
  const agentId = (envelope as Record<string, unknown>).agent_id;
  return typeof agentId === 'string' ? agentId.trim() : '';
}

export function topicInvalidationFromAgentEvent(
  payload: AgentEventStreamPayload,
  scope: Pick<AgentTopicProjectionInvalidatedPayload,
    'actorPtid' | 'stationPeerId' | 'sessionEpoch' | 'agentId'>,
): AgentTopicProjectionInvalidatedPayload | null {
  if (payload.agentId !== scope.agentId) return null;
  if (payload.event === 'connected') return { ...scope, event: payload.event };
  const agentId = scope.agentId || (typeof payload.data.agent_id === 'string' ? payload.data.agent_id.trim() : '');
  if (!agentId) return null;
  if (!['agent.turn.started', 'agent.turn.completed', 'agent.turn.failed', 'agent.turn.cancelled',
    'agent.conversation.invalidated']
    .includes(payload.event)) return null;
  const body = payload.data.payload;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const event = body as Record<string, unknown>;
  if (payload.event !== 'agent.conversation.invalidated'
    && (typeof event.turn_id !== 'string' || !event.turn_id.trim())) return null;
  if (payload.data.event_type && payload.data.event_type !== payload.event) return null;
  if ((!scope.agentId || payload.data.actor_ptid) && payload.data.actor_ptid !== scope.actorPtid) return null;
  if (payload.data.agent_id && payload.data.agent_id !== agentId) return null;
  const metadata = payload.data.metadata;
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const agentId = (metadata as Record<string, unknown>).agent_id;
    if (agentId && agentId !== (scope.agentId || payload.data.agent_id)) return null;
  }
  const conversationId = typeof event.conversation_id === 'string'
    ? event.conversation_id.trim() : '';
  if (!conversationId && (payload.event === 'agent.conversation.invalidated' || payload.event === 'agent.turn.started'
    || payload.event === 'agent.turn.completed')) return null;
  // These events only wake an authorized history read. No message, operation,
  // execution status or admission is synthesized from a domain notification.
  return { ...scope, agentId, event: payload.event, conversationId: conversationId || undefined };
}

function syncAuthorityStream(): void {
  if (authorityStream && !authorityStream.signal.aborted) return;
  const session = useSessionStore.getState();
  const actorPtid = session.currentUser?.actorPtid;
  const stationPeerId = session.stationPeerId;
  const sessionEpoch = session.sessionEpoch;
  if (!actorPtid || !stationPeerId) return;
  const generation = runtimeGeneration;
  const sourceIsCurrent = () => {
    const current = useSessionStore.getState();
    return installed && generation === runtimeGeneration
      && current.sessionEpoch === sessionEpoch
      && current.currentUser?.actorPtid === actorPtid
      && current.stationPeerId === stationPeerId;
  };
  const controller = streamAgentEvents(
    '',
    (payload) => {
      if (!sourceIsCurrent()) return;
      // The directory subscription envelopes every owned Agent with the empty
      // selector id; the Topic projection derives the owning Agent from the
      // original event identity.
      const invalidation = topicInvalidationFromAgentEvent(payload, {
        actorPtid, stationPeerId, sessionEpoch, agentId: '',
      });
      if (invalidation) eventBus.publish(EVENT.AGENT_TOPIC_PROJECTION_INVALIDATED, invalidation);
      // Hook invalidation keeps its strict original-identity projection. The
      // directory frame's envelope agentId is the transport selector ('');
      // adapt only that envelope field to the event's own Agent so the
      // projector still validates the original event_type/actor/agent/metadata.
      const hookAgentId = typeof payload.data.agent_id === 'string'
        ? payload.data.agent_id.trim()
        : '';
      const hookPayload = hookAgentId && payload.agentId === ''
        ? { ...payload, agentId: hookAgentId }
        : payload;
      const hookInvalidation = hookInvalidationFromAgentEvent(hookPayload, {
        actorPtid, stationPeerId, sessionEpoch, agentId: hookAgentId,
      });
      if (hookInvalidation) eventBus.publish(EVENT.AGENT_HOOK_RUN_INVALIDATED, hookInvalidation);
      const changedAgentId = authorityEventAgentId(payload);
      if (!changedAgentId || payload.data.actor_ptid !== actorPtid || !installed) return;
      void requestFullCapabilityLoad('authority-invalidated').catch((error) => {
        log.warn('agentCapabilityRuntime', 'authority event refresh failed', {
          agentId: changedAgentId,
          error: String(error),
        });
      });
    },
    (error) => {
      if (!sourceIsCurrent()) return;
      if (authorityStream === controller) {
        controller.abort();
        authorityStream = null;
      }
      log.warn('agentCapabilityRuntime', 'authority event stream failed', {
        error: String(error),
      });
    },
    true,
  );
  authorityStream = controller;
}

export function hookInvalidationFromAgentEvent(
  payload: AgentEventStreamPayload,
  scope: Pick<AgentHookRunInvalidatedPayload, 'actorPtid' | 'stationPeerId' | 'sessionEpoch' | 'agentId'>,
): AgentHookRunInvalidatedPayload | null {
  if (payload.event !== 'agent.hook.run.invalidated' || payload.agentId !== scope.agentId ||
    payload.data.event_type !== payload.event || payload.data.actor_ptid !== scope.actorPtid ||
    payload.data.agent_id !== scope.agentId) return null;
  const body = payload.data.payload;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const event = body as Record<string, unknown>;
  const runId = typeof event.run_id === 'string' ? event.run_id.trim() : '';
  const conversationId = typeof event.conversation_id === 'string' ? event.conversation_id.trim() : '';
  const sessionId = typeof event.session_id === 'string' ? event.session_id.trim() : '';
  if (!runId || !conversationId || sessionId !== conversationId) return null;
  const metadata = payload.data.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) ||
    (metadata as Record<string, unknown>).agent_id !== scope.agentId) return null;
  return { ...scope, runId, conversationId, sessionId };
}

function clearAuthorityStream(): void {
  authorityStream?.abort();
  authorityStream = null;
}

function installReconcileTimer(): void {
  if (reconcileTimer !== null) return;
  reconcileTimer = setInterval(() => {
    void requestFullCapabilityLoad('periodic').catch((error) => {
      log.warn('agentCapabilityRuntime', 'periodic reconciliation failed', {
        error: String(error),
      });
    });
  }, CAPABILITY_RECONCILE_INTERVAL_MS);
}

function clearReconcileTimer(): void {
  if (reconcileTimer === null) return;
  clearInterval(reconcileTimer);
  reconcileTimer = null;
}

function installProjectionInvalidation(): void {
  if (runtimeUnsubscribers.length > 0) return;
  const reconcile = (reason: string) => {
    if (!installed) return;
    if (['agent-or-default-model-selection', 'topic-model-selection', 'topic-selection'].includes(reason)) {
      const agent = useAgentStore.getState().agents
        .find((entry) => entry.name === useAgentStore.getState().selectedAgent);
      if (agent) useAgentCapabilityStore.getState().invalidateReadiness(agent.id);
    }
    void requestFullCapabilityLoad(reason).catch((error) => {
      log.warn('agentCapabilityRuntime', 'event reconciliation failed', {
        reason,
        error: String(error),
      });
    });
  };
  runtimeUnsubscribers = [
    useAgentStore.subscribe((state, previous) => {
      const remaining = new Set(state.agents.map((agent) => agent.id));
      const removed = previous.agents.filter((agent) => !remaining.has(agent.id));
      for (const agent of removed) {
        const topicState = useAgentTopicStore.getState();
        const keys = [
          ...(topicState.topicsByAgentId[agent.id] ?? []).map((topic) => topic.key),
          ...useChatStore.getState().sessions
            .filter((session) => session.agent_name === agent.name || session.agent_name === agent.id)
            .map((session) => session.key),
          createAgentDraftKey(agent.id),
        ];
        topicState.discardAgentProjection(agent.id);
        void useChatStore.getState().purgeSessions([...new Set(keys)]);
      }
      if (
        state.selectedAgent !== previous.selectedAgent
        || state.defaultModel !== previous.defaultModel
        || state.defaultProviderId !== previous.defaultProviderId
        || !sameExecutionSelection(state.defaultExecutionSelection, previous.defaultExecutionSelection)
      ) {
        reconcile('agent-or-default-model-selection');
      }
    }),
    useAgentTopicStore.subscribe((state, previous) => {
      const sessionKey = useChatStore.getState().currentSessionKey;
      const activeAgentId = state.activeAgentId;
      const current = (state.topicsByAgentId[activeAgentId] ?? [])
        .find((topic) => topic.key === sessionKey);
      const prior = (previous.topicsByAgentId[previous.activeAgentId] ?? [])
        .find((topic) => topic.key === sessionKey);
      if (
        state.activeAgentId !== previous.activeAgentId
        || current?.provider_override !== prior?.provider_override
        || current?.model_override !== prior?.model_override
        || !sameExecutionSelection(current?.execution_selection, prior?.execution_selection)
      ) {
        reconcile('topic-model-selection');
      }
    }),
    useChatStore.subscribe((state, previous) => {
      if (state.currentSessionKey !== previous.currentSessionKey) {
        reconcile('topic-selection');
      }
    }),
    eventBus.subscribe(EVENT.OAUTH_CONNECTIONS_CHANGED, () => {
      reconcile('oauth-connections-changed');
    }),
    eventBus.subscribe(EVENT.REALTIME_RESYNC, () => {
      reconcile('realtime-resync');
    }),
  ];
}

function clearProjectionInvalidation(): void {
  runtimeUnsubscribers.forEach((unsubscribe) => unsubscribe());
  runtimeUnsubscribers = [];
}

export const agentCapabilityRuntime: RuntimeDescriptor = {
  id: 'agent-capability',
  scope: 'session',
  install() {
    if (installed) return;
    installed = true;
    runtimeGeneration += 1;
    installReconcileTimer();
    installProjectionInvalidation();
  },
  teardown() {
    installed = false;
    runtimeGeneration += 1;
    clearReconcileTimer();
    clearCapabilitySessionWarmup();
    clearProjectionInvalidation();
    clearAuthorityStream();
    fullLoadInFlight = null;
    pendingFullLoadReason = null;
    useProviderStore.getState().reset();
    useAgentStore.setState({
      availableModels: [], defaultModel: '', defaultProviderId: '', defaultExecutionSelection: undefined,
    });
    useAgentStore.setState({ profileDraftsByAgentId: {}, saveStateByAgentId: {} });
    useAgentCapabilityStore.getState().reset();
    useAgentConnectorStore.getState().reset();
    useMCPStore.getState().reset();
  },
  async bootstrap(actorId) {
    if (!actorId) return;
    await requestFullCapabilityLoad('bootstrap');
  },
  async reconcile(reason: string) {
    await requestFullCapabilityLoad(reason);
  },
};
