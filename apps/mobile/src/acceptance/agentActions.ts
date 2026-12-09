import { toJson, type JsonObject } from '@bufbuild/protobuf';

import { useAuthStore } from '../features/auth/authStore';
import { mobileAuthScopeKey } from '../features/auth/mobileAuthIdentity';
import { readMobileAgentView } from '../features/agent/agentViewStore';
import {
  AgentDraftPayloadSchema,
} from '../gen/proto/domain/mobile/reliability_pb';
import * as wire from '../gen/proto/domain/agent/agent_pb';
import { AvailableModelInfoSchema } from '../gen/proto/domain/agent/provider_pb';
import { mobileAgentRuntime } from '../runtimes/agentRuntime';
import {
  createAgentGateway,
  AgentGatewayError,
} from '../services/gateways/agentGateway';

export interface MobileAgentAcceptanceContracts {
  'agent.snapshot': { input: undefined; output: JsonObject };
  'agent.station.readback': {
    input: { agentId: string; conversationId?: string; turnId?: string; artifactId?: string };
    output: JsonObject;
  };
}

const MAX_READBACK_BYTES = 8 * 1024 * 1024;

function bounded(value: JsonObject): JsonObject {
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_READBACK_BYTES) {
    throw new Error('acceptance.mobile.agent.readbackTooLarge');
  }
  return value;
}

function active() {
  const snapshot = mobileAgentRuntime.getSnapshot();
  const session = useAuthStore.getState().session;
  if (!session || !snapshot.session
    || mobileAuthScopeKey(session) !== mobileAuthScopeKey(snapshot.session)
    || !['ready', 'stale'].includes(snapshot.phase)) {
    throw new Error('acceptance.mobile.agent.scopeUnavailable');
  }
  return { snapshot, session, scopeKey: mobileAuthScopeKey(session) };
}

function sameScope(previous: ReturnType<typeof active>): boolean {
  const snapshot = mobileAgentRuntime.getSnapshot();
  const session = useAuthStore.getState().session;
  return !!session && !!snapshot.session
    && snapshot.generation === previous.snapshot.generation
    && mobileAuthScopeKey(session) === previous.scopeKey
    && mobileAuthScopeKey(snapshot.session) === previous.scopeKey;
}

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 160) {
    throw new Error('acceptance.mobile.agent.invalidIdentifier');
  }
  return value;
}

// Supporting observations only. Native Journeys click the original UI; neither
// action publishes projections, authorizes a mutation or supplies model output.
export const mobileAgentAcceptanceActions = {
  'agent.snapshot': async (): Promise<JsonObject> => {
    const current = active();
    const { snapshot } = current;
    const conversationId = snapshot.selectedConversationId;
    const messages = snapshot.messages[conversationId] ?? [];
    const turns = [...new Set(messages.flatMap(row => row.turnId ? [row.turnId] : []))];
    const view = readMobileAgentView();
    const catalog = snapshot.artifacts?.catalogs[conversationId];
    const value: JsonObject = {
      scope: {
        stationPeerId: current.session.stationPeerId,
        actorPtid: current.session.actorRef.ptid,
        generation: snapshot.generation,
      },
      phase: snapshot.phase,
      selectedAgentId: snapshot.selectedAgentId,
      selectedConversationId: conversationId,
      agents: snapshot.agents.map(agent => ({
        agentId: agent.agentId, ownerActorPtid: agent.ownerActorPtid,
        name: agent.name, builtinKey: agent.builtinKey, version: agent.version.toString(),
      })),
      conversations: snapshot.conversations.map(row => toJson(wire.ConversationSchema, row)),
      models: snapshot.models.map(row => toJson(AvailableModelInfoSchema, row)),
      messages: messages.filter(row => row.role === 'user' || row.role === 'assistant').map(row => ({
        messageId: row.messageId, conversationId: row.conversationId,
        turnId: row.turnId ?? '', role: row.role, status: row.status ?? '',
        content: row.content, seq: row.seq, modelName: row.modelName ?? '',
      })),
      queue: snapshot.queue[conversationId]
        ? toJson(wire.ListQueuedTurnsResponseSchema, snapshot.queue[conversationId]) : null,
      draft: snapshot.drafts[conversationId]
        ? toJson(AgentDraftPayloadSchema, snapshot.drafts[conversationId]) : null,
      artifacts: catalog ? {
        logical: catalog.logical.map(row => toJson(wire.LogicalArtifactSchema, row)),
        versions: catalog.versions.map(row => toJson(wire.ArtifactVersionSchema, row)),
        files: catalog.files.map(row => toJson(wire.TurnArtifactSchema, row)),
        error: catalog.error,
      } : null,
      readings: turns.map((turnId): JsonObject => {
        const reading = snapshot.readings[turnId];
        if (!reading) return { turnId, phase: 'missing' };
        return {
          turnId, attemptId: reading.attemptId, phase: reading.phase,
          verifiedThrough: reading.verifiedThrough, latestSequence: reading.latestSequence,
          terminal: reading.terminal, rows: reading.rows.map((row): JsonObject => ({
            sequence: row.sequence, lastSequence: row.lastSequence, kind: row.kind,
            ...(row.kind === 'text' ? { text: row.text, messageId: row.messageId ?? '' }
              : row.kind === 'external_activity' ? {
                itemId: row.itemId, attemptId: row.attemptId, activityKind: row.activityKind,
                status: row.status, originalEventSeq: row.originalEventSeq, capturePending: row.capturePending,
              } : { toolName: row.toolName, callId: row.callId }),
          })),
        };
      }),
      view: {
        page: view.page, topicId: view.topicId, agentId: view.agentId,
        homePane: view.homePane, overlayKind: view.overlay.kind,
      },
    };
    if (!sameScope(current)) throw new Error('acceptance.mobile.agent.scopeChanged');
    return bounded(value);
  },
  'agent.station.readback': async (
    input: MobileAgentAcceptanceContracts['agent.station.readback']['input'],
  ): Promise<JsonObject> => {
    const current = active();
    const agentId = identifier(input?.agentId);
    const conversationId = input.conversationId === undefined ? '' : identifier(input.conversationId);
    const turnId = input.turnId === undefined ? '' : identifier(input.turnId);
    const artifactId = input.artifactId === undefined ? '' : identifier(input.artifactId);
    if ((turnId || artifactId) && !conversationId) throw new Error('acceptance.mobile.agent.conversationRequired');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    const unsubscribe = mobileAgentRuntime.subscribe(() => {
      if (!sameScope(current)) controller.abort();
    });
    try {
      const gateway = createAgentGateway(current.session);
      const agent = await gateway.getAgent(agentId, controller.signal);
      if (agent.agent?.agentId !== agentId) throw new Error('acceptance.mobile.agent.originalMismatch');
      const result: JsonObject = { agent: toJson(wire.GetAgentResponseSchema, agent) };
      if (conversationId) {
        const conversation = await gateway.getConversation(conversationId, controller.signal);
        if (conversation.conversation?.conversationId !== conversationId
          || conversation.conversation.agentId !== agentId) {
          throw new Error('acceptance.mobile.agent.originalMismatch');
        }
        const [messages, queue, artifacts] = await Promise.all([
          gateway.listMessages({ conversationId, limit: 100 }, controller.signal),
          gateway.listQueue(conversationId, controller.signal),
          gateway.listArtifacts(conversationId, controller.signal),
        ]);
        if (messages.messages.some(row => row.conversationId !== conversationId)
          || queue.entries.some(row => row.conversationId !== conversationId || row.agentId !== agentId)
          || artifacts.artifacts.some(row => row.conversationId !== conversationId)) {
          throw new Error('acceptance.mobile.agent.originalMismatch');
        }
        result.conversation = toJson(wire.GetConversationResponseSchema, conversation);
        result.messages = toJson(wire.ListMessagesResponseSchema, messages);
        result.queue = toJson(wire.ListQueuedTurnsResponseSchema, queue);
        result.artifacts = toJson(wire.ListTaskArtifactsResponseSchema, artifacts);
        if (artifactId) {
          if (!artifacts.artifacts.some(row => row.artifactId === artifactId)) {
            throw new Error('acceptance.mobile.agent.originalMismatch');
          }
          const versions = await gateway.listArtifactVersions(artifactId, controller.signal);
          if (versions.versions.length > 100
            || versions.versions.some(row => row.artifactId !== artifactId || !row.versionId
              || row.createdBy !== current.session.actorRef.ptid || row.seq < 1)
            || new Set(versions.versions.map(row => row.versionId)).size !== versions.versions.length
            || new Set(versions.versions.map(row => row.seq)).size !== versions.versions.length) {
            throw new Error('acceptance.mobile.agent.originalMismatch');
          }
          result.artifactVersions = toJson(wire.ListArtifactVersionsResponseSchema, versions);
        }
        if (turnId) {
          if (!messages.messages.some(row => row.turnId === turnId)) {
            throw new Error('acceptance.mobile.agent.turnOutsideReadWindow');
          }
          const diagnostics = await gateway.getTurnDiagnostics(turnId, controller.signal);
          if (diagnostics.replay?.turnId !== turnId
            || diagnostics.replay.conversationId !== conversationId
            || diagnostics.replay.agentId !== agentId) {
            throw new Error('acceptance.mobile.agent.originalMismatch');
          }
          result.turn = toJson(wire.ExportTurnDiagnosticsResponseSchema, diagnostics);
          const files = await gateway.listTurnArtifacts(conversationId, [turnId], controller.signal);
          if (files.artifacts.some(row => row.conversationId !== conversationId || row.turnId !== turnId
            || !row.artifactId)
            || new Set(files.artifacts.map(row => row.artifactId)).size !== files.artifacts.length) {
            throw new Error('acceptance.mobile.agent.originalMismatch');
          }
          result.turnArtifacts = toJson(wire.ListTurnArtifactsResponseSchema, files);
        }
      }
      if (!sameScope(current)) throw new Error('acceptance.mobile.agent.scopeChanged');
      return bounded(result);
    } catch (error) {
      if (!sameScope(current)) throw new Error('acceptance.mobile.agent.scopeChanged');
      if (error instanceof AgentGatewayError) {
        throw new Error(`acceptance.mobile.agent.originalReadDenied.${error.response.status}`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      unsubscribe();
    }
  },
} satisfies {
  [Name in keyof MobileAgentAcceptanceContracts]:
    (input: MobileAgentAcceptanceContracts[Name]['input']) => Promise<JsonObject>;
};
