import {
  create, fromBinary, fromJson, toBinary, toJson,
  type DescMessage, type JsonValue, type MessageInitShape, type MessageShape,
} from '@bufbuild/protobuf';
import { TimestampSchema } from '@bufbuild/protobuf/wkt';

import type { MobileAuthSession } from '../../features/auth/authSession';
import * as wire from '../../gen/proto/domain/agent/agent_pb';
import * as provider from '../../gen/proto/domain/agent/provider_pb';
import * as search from '../../gen/proto/domain/agent/agent_search_pb';
import * as browser from '../../gen/proto/domain/agent/browser_session_pb';
import * as terminal from '../../gen/proto/domain/agent/terminal_session_pb';
import {
  executeStationOperation, responseBytes, responseJson,
  type AgentTransportOperation, type StationTransportResponse,
} from '../stationTransport';

export class AgentGatewayError extends Error {
  constructor(readonly response: StationTransportResponse, readonly detail: unknown) {
    super(`mobile.agent.http.${response.status}`);
    this.name = 'AgentGatewayError';
  }
}

/**
 * Native owns credentials, origin and the operation allowlist. Only generated
 * Agent contracts cross this gateway; raw Station JSON is quarantined here.
 */
export function createAgentGateway(
  session: MobileAuthSession,
  execute = executeStationOperation,
) {
  async function response<Request extends DescMessage>(
    operation: AgentTransportOperation,
    schema: Request,
    input: MessageInitShape<Request>,
    signal?: AbortSignal,
  ) {
    const result = await execute(session, {
      operationId: 'agent', operation,
      body_bytes: Array.from(toBinary(schema, create(schema, input))),
    }, signal);
    if (result.status < 200 || result.status >= 300) {
      throw new AgentGatewayError(result, responseJson(result));
    }
    return result;
  }

  async function request<Request extends DescMessage, Response extends DescMessage>(
    operation: AgentTransportOperation,
    requestSchema: Request,
    responseSchema: Response,
    input: MessageInitShape<Request>,
    signal?: AbortSignal,
  ): Promise<MessageShape<Response>> {
    const result = await response(operation, requestSchema, input, signal);
    if (result.contentType.includes('application/protobuf')) {
      return fromBinary(responseSchema, responseBytes(result));
    }
    const payload = rawAgentResponse(responseJson(result), operation);
    return fromJson(responseSchema, payload, { ignoreUnknownFields: true });
  }

  return {
    readBrowserSession: (conversationId: string, sessionId: string, signal?: AbortSignal) =>
      request('browser_session', browser.ListBrowserSessionsRequestSchema, browser.ListBrowserSessionsResponseSchema,
        { conversationId, sessionId }, signal),
    readTerminalSession: (conversationId: string, sessionId: string, signal?: AbortSignal) =>
      request('terminal_session', terminal.ListTerminalSessionsRequestSchema, terminal.ListTerminalSessionsResponseSchema,
        { conversationId, sessionId }, signal),
    readSandboxTerminal: (input: MessageInitShape<typeof terminal.SandboxPtyReadRequestSchema>, signal?: AbortSignal) =>
      request('sandbox_terminal_read', terminal.SandboxPtyReadRequestSchema, terminal.SandboxPtyReadResponseSchema, input, signal),
    listReminders: (input: MessageInitShape<typeof wire.ListScheduledJobsRequestSchema>, signal?: AbortSignal) =>
      request('scheduled_jobs', wire.ListScheduledJobsRequestSchema, wire.ListScheduledJobsResponseSchema, input, signal),
    getReminder: (jobId: string, signal?: AbortSignal) =>
      request('scheduled_job', wire.GetScheduledJobRequestSchema, wire.GetScheduledJobResponseSchema, { jobId }, signal),
    listReminderRuns: (input: MessageInitShape<typeof wire.ListScheduledJobRunsRequestSchema>, signal?: AbortSignal) =>
      request('scheduled_job_runs', wire.ListScheduledJobRunsRequestSchema, wire.ListScheduledJobRunsResponseSchema, input, signal),
    searchHistory: (input: MessageInitShape<typeof search.SearchAgentHistoryRequestSchema>, signal?: AbortSignal) =>
      request('search_history', search.SearchAgentHistoryRequestSchema, search.SearchAgentHistoryResponseSchema, input, signal),
    resolveSearchHit: (hit: search.AgentSearchHit, signal?: AbortSignal) =>
      request('resolve_search_hit', search.ResolveAgentSearchHitRequestSchema, search.ResolveAgentSearchHitResponseSchema, { hit }, signal),
    listArtifacts: (conversationId: string, signal?: AbortSignal) =>
      request('task_artifacts', wire.ListTaskArtifactsRequestSchema, wire.ListTaskArtifactsResponseSchema, { conversationId }, signal),
    listArtifactVersions: (artifactId: string, signal?: AbortSignal) =>
      request('artifact_versions', wire.ListArtifactVersionsRequestSchema, wire.ListArtifactVersionsResponseSchema, { artifactId }, signal),
    listTurnArtifacts: (conversationId: string, turnIds: string[], signal?: AbortSignal) =>
      request('turn_artifacts', wire.ListTurnArtifactsRequestSchema, wire.ListTurnArtifactsResponseSchema, { conversationId, turnIds }, signal),
    listModels: (signal?: AbortSignal) => request(
      'models', provider.ListAvailableModelsRequestSchema, provider.ListAvailableModelsResponseSchema, {}, signal,
    ),
    getRuntimeDefault: (signal?: AbortSignal) => request(
      'runtime_default', provider.GetRuntimeDefaultRequestSchema, provider.GetRuntimeDefaultResponseSchema, {}, signal,
    ),
    ensurePersonalAssistant: (signal?: AbortSignal) => request(
      'ensure_personal_assistant', wire.EnsurePersonalAssistantRequestSchema,
      wire.EnsurePersonalAssistantResponseSchema, {}, signal,
    ),
    listAgents: (input: MessageInitShape<typeof wire.ListAgentsRequestSchema>, signal?: AbortSignal) =>
      request('list', wire.ListAgentsRequestSchema, wire.ListAgentsResponseSchema, input, signal),
    getAgent: (agentId: string, signal?: AbortSignal) =>
      request('get', wire.GetAgentRequestSchema, wire.GetAgentResponseSchema, { agentId }, signal),
    previewAgentDeletion: (agentId: string, signal?: AbortSignal) =>
      request('delete_preview', wire.PreviewAgentDeletionRequestSchema, wire.PreviewAgentDeletionResponseSchema, { agentId }, signal),
    updateAgent: (input: MessageInitShape<typeof wire.UpdateAgentRequestSchema>, signal?: AbortSignal) =>
      request('update', wire.UpdateAgentRequestSchema, wire.UpdateAgentResponseSchema, input, signal),
    listConversations: (input: MessageInitShape<typeof wire.ListConversationsRequestSchema>, signal?: AbortSignal) =>
      request('conversation_list', wire.ListConversationsRequestSchema, wire.ListConversationsResponseSchema, input, signal),
    getConversation: (conversationId: string, signal?: AbortSignal) =>
      request('conversation_get', wire.GetConversationRequestSchema, wire.GetConversationResponseSchema, { conversationId }, signal),
    listMessages: (input: MessageInitShape<typeof wire.ListMessagesRequestSchema>, signal?: AbortSignal) =>
      request('messages', wire.ListMessagesRequestSchema, wire.ListMessagesResponseSchema, input, signal),
    getTurnDiagnostics: (turnId: string, signal?: AbortSignal) =>
      request('turn_diagnostics', wire.ExportTurnDiagnosticsRequestSchema, wire.ExportTurnDiagnosticsResponseSchema, { turnId }, signal),
    executeTurn: (input: MessageInitShape<typeof wire.ExecuteTurnRequestSchema>, signal?: AbortSignal) =>
      request('execute_turn', wire.ExecuteTurnRequestSchema, wire.ExecuteTurnResponseSchema, input, signal),
    submitTurn: (input: MessageInitShape<typeof wire.ExecuteTurnRequestSchema>, signal?: AbortSignal) =>
      request('submit_turn', wire.ExecuteTurnRequestSchema, wire.ExecuteTurnResponseSchema, input, signal),
    listQueue: (conversationId: string, signal?: AbortSignal) =>
      request('queue_list', wire.ListQueuedTurnsRequestSchema, wire.ListQueuedTurnsResponseSchema, { conversationId }, signal),
    editQueue: (input: MessageInitShape<typeof wire.EditQueuedTurnRequestSchema>, signal?: AbortSignal) =>
      request('queue_edit', wire.EditQueuedTurnRequestSchema, wire.EditQueuedTurnResponseSchema, input, signal),
    cancelQueue: (input: MessageInitShape<typeof wire.CancelQueuedTurnRequestSchema>, signal?: AbortSignal) =>
      request('queue_cancel', wire.CancelQueuedTurnRequestSchema, wire.CancelQueuedTurnResponseSchema, input, signal),
    controlQueue: (input: MessageInitShape<typeof wire.ControlTurnQueueRequestSchema>, signal?: AbortSignal) =>
      request('queue_control', wire.ControlTurnQueueRequestSchema, wire.ControlTurnQueueResponseSchema, input, signal),
    resolveAdmission: (conversationId: string, clientIdempotencyKey: string, signal?: AbortSignal) =>
      request('resolve_admission', wire.ResolveTurnAdmissionRequestSchema, wire.ResolveTurnAdmissionResponseSchema,
        { conversationId, clientIdempotencyKey }, signal),
    cancelTurn: async (turnId: string, idempotencyKey: string, signal?: AbortSignal) => {
      const result = await response('cancel_turn', wire.CancelTurnRequestSchema, { turnId, idempotencyKey }, signal);
      const receipt = rawAgentResponse(responseJson(result), 'cancel_turn');
      if (typeof receipt !== 'object' || !receipt || Array.isArray(receipt)
        || receipt.turn_id !== turnId || typeof receipt.status !== 'string') {
        throw new Error('mobile.agent.invalidCancelReceipt');
      }
      return { turnId, status: receipt.status };
    },
  };
}

export type AgentGateway = ReturnType<typeof createAgentGateway>;

function rawAgentResponse(value: unknown, operation: AgentTransportOperation): JsonValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('mobile.agent.invalidResponse');
  }
  const raw = value as Record<string, unknown>;
  const payload = raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)
    ? raw.data as Record<string, unknown> : raw;
  if (payload.ok === false) throw new Error('mobile.agent.rejectedResponse');
  const normalized: Record<string, unknown> = { ...payload };
  if (operation === 'messages' && Array.isArray(payload.messages)) {
    normalized.messages = payload.messages.map((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('mobile.agent.invalidMessage');
      const message = item as Record<string, unknown>;
      const role = typeof message.role === 'string'
        ? ({ system: 1, user: 2, assistant: 3, tool: 4 } as Record<string, number>)[message.role]
        : message.role;
      if (role === undefined) throw new Error('mobile.agent.invalidMessageRole');
      const status = typeof message.status === 'string'
        ? ({ pending: 1, streaming: 2, completed: 3, partial: 4, failed: 5, cancelled: 6 } as Record<string, number>)[message.status]
        : message.status;
      const attachments = Array.isArray(message.attachments)
        ? message.attachments.map((item: unknown) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('mobile.agent.invalidAttachment');
          const attachment = { ...item } as Record<string, unknown>;
          if (attachment.expires_at === '') delete attachment.expires_at;
          return attachment;
        }) : message.attachments;
      return { ...message, role, message_status: status ?? 0, ...(attachments ? { attachments } : {}) };
    });
  }
  return normalizeRawTimestamps(normalized);
}

function normalizeRawTimestamps(value: unknown, key = ''): JsonValue {
  if (Array.isArray(value)) return value.map((item) => normalizeRawTimestamps(item));
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    // Existing raw runtime-binding JSON uses generated Timestamp objects.
    if (['bound_at', 'updated_at', 'created_at', 'expires_at'].includes(key)
      && ('seconds' in record || 'nanos' in record)) {
      return toJson(TimestampSchema, create(TimestampSchema, {
        seconds: BigInt(String(record.seconds ?? 0)),
        nanos: Number(record.nanos ?? 0),
      }));
    }
    return Object.fromEntries(Object.entries(record).map(([key, item]) => [
      key, normalizeRawTimestamps(item, key),
    ]));
  }
  if (typeof value === 'number' && [
    'version', 'seq', 'next_cursor', 'core_revision', 'fencing_token',
    'generation', 'external_session_epoch', 'size_bytes', 'seconds',
    'decision_revision', 'dispatch_sequence', 'last_sequence', 'first_sequence', 'event_count',
    'output_bytes', 'lease_version',
  ].includes(key) && !Number.isSafeInteger(value)) {
    throw new Error('mobile.agent.lossyIntegerResponse');
  }
  return value as JsonValue;
}
