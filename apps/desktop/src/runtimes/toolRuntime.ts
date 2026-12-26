import type { RuntimeDescriptor } from '../kernel/runtime';
import {
  ToolCallStatus as AgentToolCallStatus,
  ToolExecutionOwner,
  type TurnDiagnosticToolFact,
} from '../gen/proto/domain/agent/agent_pb';
import {
  api,
  type AgentCapabilitySessionList,
  type AgentTypedErrorPayload,
  type AgentToolDecisionIntentInput,
  type AgentToolDecisionIntentResponse,
  type StreamEvent,
} from '../services/desktop_api';
import type { DelegationTaskInfo, ToolCallInfo, ToolCallStatus } from '../store/chat';
import { log } from '../utils/logger';
import { agentQuestionDraftOwner } from '../storage/desktopAgentQuestionDrafts';
import { readToolExecutionFailure } from '../services/toolExecutionFailure';
import { readToolExecutionProgress } from '../services/toolExecutionProgress';
import { eventBus } from '../kernel/events/bus';
import { EVENT } from '../kernel/events/catalog';
import { readToolDecisionRevision, type ToolDecisionRevision } from '../services/toolDecisionRevision';

export interface ToolProjection {
  toolCallId: string;
  turnId: string;
  toolName: string;
  arguments: string;
  serverName?: string;
  source?: string;
  status: ToolCallStatus;
  pending: boolean;
  result?: string;
  error?: string;
  progress?: string;
  progressPct?: number;
  executionProgress?: string;
  approvalId?: string;
  decisionId?: string;
  decisionRevision: ToolDecisionRevision;
  payloadHash?: string;
  expiresAt?: string;
  approvalActor?: string;
  decidedAt?: string;
  executionOwner?: ToolExecutionOwner;
  approvalPolicy?: string;
  approvalContext?: string;
  manifestId?: string;
  manifestVersion?: string;
  bindingId?: string;
  bindingRevision?: number;
  readinessSnapshotId?: string;
  targetDeviceId?: string;
  decisionErrorCode?: string;
  decisionOutcome?: AgentTypedErrorPayload;
  delegationResults?: DelegationTaskInfo[];
  unknownReceiptAbandoned?: boolean;
}

export type ToolProjectionState = Readonly<Record<string, ToolProjection>>;

export interface ToolDecisionAttempt {
  readonly input: AgentToolDecisionIntentInput;
  readonly response: AgentToolDecisionIntentResponse;
}

type Listener = () => void;

const CLIENT_EXECUTOR_UNAVAILABLE = 'CLIENT_EXECUTOR_UNAVAILABLE';
const EXECUTOR_UNAVAILABLE_DECISION_ERROR_CODE =
  'TOOL_APPROVAL_DECISION_ERROR_CODE_EXECUTOR_UNAVAILABLE';
const EXECUTOR_UNAVAILABLE_LOCALE_KEY = 'agent.errors.executorUnavailable';
const TOOL_RECONCILE_INTERVAL_MS = 60_000;

function stringValue(data: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

function numberValue(data: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
    if (typeof value === 'string' && /^\d+$/.test(value)) {
      const parsed = Number(value);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
  }
  return 0;
}

function decisionRevisionValue(data: Record<string, unknown>): ToolDecisionRevision | undefined {
  for (const key of ['decisionRevisionDecimal', 'decision_revision_decimal', 'decisionRevision', 'decision_revision']) {
    if (data[key] !== undefined) return readToolDecisionRevision(data[key]);
  }
  return 0;
}

function booleanValue(data: Record<string, unknown>, ...keys: string[]): boolean {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1' || value === 1) return true;
    if (value === 'false' || value === '0' || value === 0) return false;
  }
  return false;
}

function decisionOutcomeError(
  outcome: AgentTypedErrorPayload | null | undefined,
): string | undefined {
  return (
    outcome?.error_type === CLIENT_EXECUTOR_UNAVAILABLE
      ? EXECUTOR_UNAVAILABLE_LOCALE_KEY
      : outcome?.locale_key?.trim()
  )
    || (
      outcome?.error_type === 'TOOL_APPROVAL_DENIED'
        ? 'agent.errors.toolApprovalDenied'
        : undefined
    )
    || (
      outcome?.error_type === 'TOOL_APPROVAL_EXPIRED'
        ? 'agent.errors.toolApprovalExpired'
        : undefined
    )
    || outcome?.error?.trim()
    || undefined;
}

function isExecutorUnavailableProjection(
  projection: ToolProjection,
): boolean {
  return projection.decisionOutcome?.error_type === CLIENT_EXECUTOR_UNAVAILABLE
    || projection.decisionErrorCode === EXECUTOR_UNAVAILABLE_DECISION_ERROR_CODE;
}

interface ExecutorRecoveryTarget {
  targetDeviceId: string;
  capabilityId: string;
}

function executorRecoveryTarget(
  projection: ToolProjection,
): ExecutorRecoveryTarget | null {
  const details = projection.decisionOutcome?.details;
  const targetDeviceId = details?.target_device_id?.trim();
  const capabilityId = details?.capability_id?.trim();
  if (!targetDeviceId || !capabilityId) return null;
  return { targetDeviceId, capabilityId };
}

function hasExecutorRecoveryTarget(
  capabilitySessions: AgentCapabilitySessionList,
  target: ExecutorRecoveryTarget,
): boolean {
  return capabilitySessions.sessions.some(
    (session) =>
      session.device_id === target.targetDeviceId
      && session.typed_capabilities.some(
        (capability) => capability.capability_id === target.capabilityId,
      ),
  );
}

function projectionIdentity(data: Record<string, unknown>) {
  return {
    toolCallId: stringValue(data, 'toolCallId', 'tool_call_id', 'id'),
    turnId: stringValue(data, 'turnId', 'turn_id'),
  };
}

function sameDecisionIdentity(
  current: ToolProjection,
  decisionId: string,
  revision: ToolDecisionRevision,
  payloadHash: string,
): boolean {
  if (revision !== current.decisionRevision) return false;
  if (current.decisionId && current.decisionId !== decisionId) return false;
  if (current.payloadHash && payloadHash && current.payloadHash !== payloadHash) return false;
  return true;
}

function arrayValue(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : [];
}

function delegationStatus(value: unknown): DelegationTaskInfo['status'] {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'completed' || normalized === 'delegation_status_completed') return 'completed';
  if (normalized === 'failed' || normalized === 'delegation_status_failed') return 'failed';
  if (normalized === 'timeout' || normalized === 'delegation_status_timeout') return 'timeout';
  return 'unknown';
}

function parseDelegationResults(value: string): DelegationTaskInfo[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object') return [];
    const record = parsed as Record<string, unknown>;
    const items = Array.isArray(parsed) ? parsed : record.subtask_results || record.results || [];
    if (!Array.isArray(items)) return [];
    return items
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        taskId: String(item.TaskID || item.task_id || item.taskId || ''),
        parentTurnId: item.ParentTurnID || item.parent_turn_id || item.parentTurnId
          ? String(item.ParentTurnID || item.parent_turn_id || item.parentTurnId)
          : undefined,
        taskDescription: String(
          item.TaskDescription ||
          item.task_description ||
          item.taskDescription ||
          item.Description ||
          item.description ||
          '',
        ),
        childToolset: arrayValue(item.ChildToolset || item.child_toolset || item.childToolset),
        status: delegationStatus(item.Status || item.status),
        resultSummary: String(
          item.ResultSummary || item.result_summary || item.resultSummary || item.result || '',
        ),
        toolIterations: Number(
          item.ToolIterations ?? item.tool_iterations ?? item.toolIterations ?? 0,
        ),
        startedAt: item.StartedAt || item.started_at || item.startedAt
          ? String(item.StartedAt || item.started_at || item.startedAt)
          : undefined,
        endedAt: item.EndedAt || item.ended_at || item.endedAt
          ? String(item.EndedAt || item.ended_at || item.endedAt)
          : undefined,
      }))
      .filter((item) => item.taskId && item.taskDescription);
  } catch {
    return [];
  }
}

function updateTurnProjections(
  state: ToolProjectionState,
  turnId: string,
  update: (projection: ToolProjection) => ToolProjection,
): ToolProjectionState {
  if (!turnId) return state;
  let changed = false;
  const next = { ...state };
  for (const [toolCallId, projection] of Object.entries(state)) {
    if (projection.turnId !== turnId) continue;
    next[toolCallId] = update(projection);
    changed = true;
  }
  return changed ? next : state;
}

export function reduceToolProjection(
  state: ToolProjectionState,
  event: StreamEvent,
): ToolProjectionState {
  const data = event.data;
  const { toolCallId, turnId } = projectionIdentity(data);
  if (event.event === 'progress') {
    if (toolCallId) {
      const current = state[toolCallId];
      if (!current?.pending || current.turnId !== turnId) return state;
      const executionProgress = JSON.stringify(data.execution_progress ?? data.executionProgress);
      const next = readToolExecutionProgress(executionProgress, toolCallId);
      if (!next) return state;
      const previous = readToolExecutionProgress(current.executionProgress, toolCallId);
      if (previous && (
        next.requestId !== previous.requestId
        || next.fencingToken !== previous.fencingToken
        || next.dispatchSequence !== previous.dispatchSequence
        || next.payloadHash !== previous.payloadHash
        || next.stdoutTotalBytes < previous.stdoutTotalBytes
        || next.stderrTotalBytes < previous.stderrTotalBytes
      )) return state;
      return { ...state, [toolCallId]: { ...current, executionProgress } };
    }
    const progress = stringValue(data, 'message', 'stage');
    const progressPct = numberValue(data, 'pct');
    return updateTurnProjections(state, turnId, (projection) => (
      projection.pending ? { ...projection, progress, progressPct } : projection
    ));
  }
  if (event.event === 'error') {
    const error = stringValue(data, 'error', 'localeKey', 'locale_key');
    return updateTurnProjections(state, turnId, (projection) => (
      projection.pending
        ? { ...projection, status: 'error', pending: false, error }
        : projection
    ));
  }
  if (event.event === 'done') {
    return state;
  }
  if (event.event === 'cancelled') {
    return updateTurnProjections(state, turnId, (projection) => (
      projection.pending ? { ...projection, status: 'cancelled', pending: false } : projection
    ));
  }
  if (!toolCallId) return state;

  const current = state[toolCallId];
  if (current && isTerminalToolStatus(current.status)) return state;
  if (event.event === 'tool_call') {
    const next: ToolProjection = {
      ...current,
      toolCallId,
      turnId: turnId || current?.turnId || '',
      toolName: stringValue(data, 'toolName', 'tool_name', 'name') || current?.toolName || '',
      arguments: stringValue(data, 'arguments', 'args') || current?.arguments || '',
      serverName: stringValue(data, 'serverName', 'server_name') || current?.serverName,
      source: stringValue(data, 'source') || current?.source,
      status: 'pending',
      pending: true,
      decisionRevision: current?.decisionRevision ?? 0,
    };
    return { ...state, [toolCallId]: next };
  }

  if (event.event === 'tool_approval_required') {
    const approvalId = stringValue(data, 'approvalId', 'approval_id');
    const decisionId = stringValue(data, 'decisionId', 'decision_id');
    const decisionRevision = decisionRevisionValue(data);
    const payloadHash = stringValue(data, 'payloadHash', 'payload_hash');
    if (!approvalId || decisionRevision === undefined) return state;
    if (current && BigInt(decisionRevision) < BigInt(current.decisionRevision)) return state;
    if (current &&
      decisionRevision === current.decisionRevision &&
      current.approvalId &&
      current.approvalId !== approvalId) {
      return state;
    }
    const next: ToolProjection = {
      toolCallId,
      turnId: turnId || current?.turnId || '',
      toolName: stringValue(data, 'toolName', 'tool_name', 'name') || current?.toolName || '',
      arguments: stringValue(data, 'arguments', 'args') || current?.arguments || '',
      serverName: stringValue(data, 'serverName', 'server_name') || current?.serverName,
      source: stringValue(data, 'source') || current?.source,
      status: 'approval_required',
      pending: true,
      approvalId,
      decisionId: decisionId || current?.decisionId,
      decisionRevision,
      payloadHash: payloadHash || current?.payloadHash,
      expiresAt:
        stringValue(data, 'expiresAt', 'expires_at')
        || current?.expiresAt,
      approvalContext: stringValue(data, 'approvalContext', 'approval_context')
        || (current?.approvalId === approvalId ? current.approvalContext : undefined),
    };
    return { ...state, [toolCallId]: next };
  }

  if (event.event === 'tool_approval_decision') {
    if (!current) return state;
    const decisionId = stringValue(data, 'decisionId', 'decision_id');
    const decisionRevision = decisionRevisionValue(data);
    const payloadHash = stringValue(data, 'payloadHash', 'payload_hash');
    if (!decisionId || decisionRevision === undefined ||
      BigInt(decisionRevision) < BigInt(current.decisionRevision)) return state;
    if (decisionRevision === current.decisionRevision &&
      !sameDecisionIdentity(current, decisionId, decisionRevision, payloadHash)) {
      return state;
    }
    const approved = booleanValue(data, 'approved');
    return {
      ...state,
      [toolCallId]: {
        ...current,
        status: approved ? 'approved' : 'denied',
        pending: approved,
        decisionId,
        decisionRevision,
        payloadHash: payloadHash || current.payloadHash,
        approvalActor: stringValue(data, 'actor', 'actorPtid', 'actor_ptid') || undefined,
        decidedAt: stringValue(data, 'decidedAt', 'decided_at') || undefined,
        decisionErrorCode: approved ? undefined : current.decisionErrorCode,
        decisionOutcome: approved ? undefined : current.decisionOutcome,
      },
    };
  }

  if (event.event === 'tool_result') {
    if (!current) return state;
    const error = stringValue(data, 'error', 'errorCode', 'error_code');
    const result = stringValue(data, 'content', 'result');
    const failure = readToolExecutionFailure(result, current.toolName, toolCallId);
    const localizedError = connectorErrorLocaleKey(error) || error || failure?.code;
    const delegationResults = current.toolName === 'delegate_task'
      ? parseDelegationResults(result)
      : [];
    return {
      ...state,
      [toolCallId]: {
        ...current,
        status: localizedError ? 'error' : 'success',
        pending: false,
        result,
        error: localizedError || undefined,
        delegationResults: delegationResults.length > 0
          ? delegationResults
          : current.delegationResults,
      },
    };
  }

  return state;
}

function toToolCallInfo(projection: ToolProjection): ToolCallInfo {
  return {
    id: projection.toolCallId,
    name: projection.toolName,
    args: projection.arguments,
    result: projection.result,
    pending: projection.pending,
    status: projection.status,
    progress: projection.progress,
    progressPct: projection.progressPct,
    executionProgress: projection.executionProgress,
    approvalId: projection.approvalId,
    serverName: projection.serverName,
    source: projection.source,
    approvalActor: projection.approvalActor,
    approvedAt: projection.decidedAt,
    decisionId: projection.decisionId,
    decisionRevision: projection.decisionRevision,
    payloadHash: projection.payloadHash,
    expiresAt: projection.expiresAt,
    executionOwner: projection.executionOwner,
    approvalPolicy: projection.approvalPolicy,
    approvalContext: projection.approvalContext,
    manifestId: projection.manifestId,
    manifestVersion: projection.manifestVersion,
    bindingId: projection.bindingId,
    bindingRevision: projection.bindingRevision,
    readinessSnapshotId: projection.readinessSnapshotId,
    targetDeviceId: projection.targetDeviceId,
    error:
      projection.error
      || decisionOutcomeError(projection.decisionOutcome)
      || projection.decisionErrorCode,
    delegationResults: projection.delegationResults,
  };
}

export function resolveToolCallProjection(
  source: ToolCallInfo,
  projection: ToolProjection | undefined,
): ToolCallInfo {
  if (!projection || projection.toolCallId !== source.id || projection.toolName !== source.name
    || BigInt(projection.decisionRevision) < BigInt(source.decisionRevision ?? 0)) return source;

  const sourceIsTerminal = isTerminalToolStatus(source.status);
  const projectionAddsTypedTerminalOutcome = (
    (
      projection.status === 'denied'
      || projection.status === 'expired'
      || projection.status === 'unknown_side_effect'
    )
    && Boolean(
      projection.error
      || decisionOutcomeError(projection.decisionOutcome)
      || projection.decisionErrorCode,
    )
    && (
      (source.status === projection.status || source.status === 'error')
      || projection.decisionOutcome?.terminal === true
    )
  );
  const projectionRetainsWaitingApproval =
    projection.status === 'approval_required'
    && isExecutorUnavailableProjection(projection);
  if (
    sourceIsTerminal
    && !projectionAddsTypedTerminalOutcome
    && !projectionRetainsWaitingApproval
  ) {
    // A terminal live receipt owns its result, while original diagnostics may
    // arrive later with the execution device needed to reopen its location.
    if (projection.status !== source.status) return source;
    const executionOwner = source.executionOwner ?? projection.executionOwner;
    const targetDeviceId = source.targetDeviceId ?? projection.targetDeviceId;
    return executionOwner === source.executionOwner && targetDeviceId === source.targetDeviceId
      ? source : { ...source, executionOwner, targetDeviceId };
  }
  return { ...source, ...toToolCallInfo(projection) };
}

export interface ToolProjectionMessage {
  readonly turnId?: string;
  readonly toolCalls?: readonly ToolCallInfo[];
}

function toolStatusFromDiagnostic(
  status: AgentToolCallStatus,
): ToolCallStatus | undefined {
  if (status === AgentToolCallStatus.PROPOSED) return 'queued';
  if (status === AgentToolCallStatus.WAITING_APPROVAL) {
    return 'approval_required';
  }
  if (status === AgentToolCallStatus.APPROVED) return 'approved';
  if (
    status === AgentToolCallStatus.CLAIMED
    || status === AgentToolCallStatus.RUNNING
  ) {
    return 'pending';
  }
  if (status === AgentToolCallStatus.SUCCEEDED) return 'success';
  if (status === AgentToolCallStatus.DENIED) return 'denied';
  if (status === AgentToolCallStatus.CANCELLED) return 'cancelled';
  if (status === AgentToolCallStatus.EXPIRED) return 'expired';
  if (status === AgentToolCallStatus.UNKNOWN_SIDE_EFFECT) {
    return 'unknown_side_effect';
  }
  if (status === AgentToolCallStatus.FAILED) return 'error';
  return undefined;
}

function toolStatusRank(status: ToolCallStatus): number {
  if (status === 'queued') return 0;
  if (status === 'pending') return 1;
  if (status === 'approval_required') return 2;
  if (status === 'approved') return 3;
  return 4;
}

export function isTerminalToolStatus(
  status: ToolCallStatus | undefined,
): boolean {
  return status === 'success'
    || status === 'error'
    || status === 'denied'
    || status === 'cancelled'
    || status === 'expired'
    || status === 'unknown_side_effect';
}

function diagnosticToolError(
  fact: TurnDiagnosticToolFact,
  source: ToolCallInfo,
): string | undefined {
  if (
    fact.status === AgentToolCallStatus.EXPIRED
    && fact.errorCode === 'TOOL_APPROVAL_EXPIRED'
  ) {
    return 'agent.errors.toolApprovalExpired';
  }
  if (
    fact.status === AgentToolCallStatus.DENIED
    && fact.errorCode === 'TOOL_APPROVAL_DENIED'
  ) {
    return 'agent.errors.toolApprovalDenied';
  }
  if (fact.status === AgentToolCallStatus.UNKNOWN_SIDE_EFFECT) {
    return 'agent.errors.toolUnknownSideEffect';
  }
  return connectorErrorLocaleKey(fact.errorCode) || fact.errorCode || source.error;
}

function connectorErrorLocaleKey(errorCode: string): string | undefined {
  const localeKeys: Record<string, string> = {
    CONNECTOR_OAUTH_EXPIRED: 'agent.errors.connectorOAuthExpired',
    CONNECTOR_SCOPE_DENIED: 'agent.errors.connectorScopeDenied',
    CONNECTOR_RESOURCE_REMOVED: 'agent.errors.connectorResourceRemoved',
    CONNECTOR_MANIFEST_STALE: 'agent.errors.connectorManifestStale',
    CONNECTOR_DISCONNECTED: 'agent.errors.connectorDisconnected',
    CONNECTOR_PROVIDER_REVOKED: 'agent.errors.connectorProviderRevoked',
    CONNECTOR_REVOCATION_UNCONFIRMED: 'agent.errors.connectorRevocationUnconfirmed',
  };
  return localeKeys[errorCode];
}

function sameToolProjection(
  left: ToolProjection,
  right: ToolProjection,
): boolean {
  return left.toolCallId === right.toolCallId
    && left.turnId === right.turnId
    && left.toolName === right.toolName
    && left.arguments === right.arguments
    && left.serverName === right.serverName
    && left.source === right.source
    && left.status === right.status
    && left.pending === right.pending
    && left.result === right.result
    && left.error === right.error
    && left.progress === right.progress
    && left.progressPct === right.progressPct
    && left.executionProgress === right.executionProgress
    && left.approvalId === right.approvalId
    && left.decisionId === right.decisionId
    && left.decisionRevision === right.decisionRevision
    && left.payloadHash === right.payloadHash
    && left.expiresAt === right.expiresAt
    && left.approvalActor === right.approvalActor
    && left.decidedAt === right.decidedAt
    && left.executionOwner === right.executionOwner
    && left.approvalPolicy === right.approvalPolicy
    && left.approvalContext === right.approvalContext
    && left.manifestId === right.manifestId
    && left.manifestVersion === right.manifestVersion
    && left.bindingId === right.bindingId
    && left.bindingRevision === right.bindingRevision
    && left.readinessSnapshotId === right.readinessSnapshotId
    && left.targetDeviceId === right.targetDeviceId
    && left.decisionErrorCode === right.decisionErrorCode
    && left.decisionOutcome === right.decisionOutcome
    && left.unknownReceiptAbandoned === right.unknownReceiptAbandoned
    && left.delegationResults === right.delegationResults;
}

export function reconcileToolProjectionState(
  state: ToolProjectionState,
  projections: readonly ToolProjection[],
): ToolProjectionState {
  let next = state;

  for (const projection of projections) {
    const current = next[projection.toolCallId];
    const refinesUnclassifiedError = (
      current?.status === 'error'
      && !current.decisionErrorCode
      && isTerminalToolStatus(projection.status)
    );
    if (
      current
      && (
        BigInt(projection.decisionRevision) < BigInt(current.decisionRevision)
        || (
          projection.decisionRevision === current.decisionRevision
          && !refinesUnclassifiedError
          && (
            toolStatusRank(projection.status) < toolStatusRank(current.status)
            || (
              isTerminalToolStatus(current.status)
              && projection.status !== current.status
            )
          )
        )
      )
    ) {
      continue;
    }

    const reconciled = current
      ? {
          ...current,
          ...projection,
          result: projection.result ?? current.result,
          error: projection.error ?? current.error,
          progress: projection.progress ?? current.progress,
          progressPct: projection.progressPct ?? current.progressPct,
          executionProgress: projection.executionProgress ?? current.executionProgress,
          payloadHash: projection.payloadHash ?? current.payloadHash,
          expiresAt: projection.expiresAt ?? current.expiresAt,
          approvalActor: projection.approvalActor ?? current.approvalActor,
          decidedAt: projection.decidedAt ?? current.decidedAt,
          executionOwner:
            projection.executionOwner ?? current.executionOwner,
          approvalPolicy:
            projection.approvalPolicy ?? current.approvalPolicy,
          approvalContext: projection.approvalContext
            ?? (projection.approvalId === current.approvalId ? current.approvalContext : undefined),
          manifestId: projection.manifestId ?? current.manifestId,
          manifestVersion:
            projection.manifestVersion ?? current.manifestVersion,
          bindingId: projection.bindingId ?? current.bindingId,
          bindingRevision:
            projection.bindingRevision ?? current.bindingRevision,
          readinessSnapshotId:
            projection.readinessSnapshotId ?? current.readinessSnapshotId,
          targetDeviceId:
            projection.targetDeviceId ?? current.targetDeviceId,
          decisionErrorCode:
            projection.decisionErrorCode ?? current.decisionErrorCode,
          decisionOutcome:
            projection.decisionOutcome ?? current.decisionOutcome,
          delegationResults:
            projection.delegationResults ?? current.delegationResults,
          unknownReceiptAbandoned:
            current.unknownReceiptAbandoned || projection.unknownReceiptAbandoned,
        }
      : projection;
    if (current && sameToolProjection(current, reconciled)) continue;
    next = {
      ...next,
      [projection.toolCallId]: reconciled,
    };
  }

  return next;
}

function projectionFromDiagnostic(
  fact: TurnDiagnosticToolFact,
  source: ToolCallInfo,
  turnId: string,
): ToolProjection | undefined {
  const status = toolStatusFromDiagnostic(fact.status);
  if (!fact.toolCallId || !status) return undefined;

  const decisionRevision = readToolDecisionRevision(fact.decisionRevision);
  if (decisionRevision === undefined) return undefined;
  return {
    toolCallId: fact.toolCallId,
    turnId,
    toolName: fact.toolName || source.name,
    arguments: fact.redactedArguments || source.args || '',
    status,
    pending:
      status === 'queued'
      || status === 'pending'
      || status === 'approval_required'
      || status === 'approved',
    // Prefer the live result, but hydrate from the Station diagnostics
    // envelope when a live/replayed tool_result event was missed.
    result: source.result || fact.result,
    error: diagnosticToolError(fact, source),
    decisionErrorCode: fact.errorCode || undefined,
    approvalId: fact.approvalId || source.approvalId,
    decisionId: fact.decisionId || source.decisionId,
    decisionRevision,
    payloadHash: source.payloadHash,
    expiresAt: source.expiresAt,
    executionOwner: fact.executionOwner,
    approvalPolicy: fact.approvalPolicy || source.approvalPolicy,
    approvalContext: fact.approvalContext
      || (fact.approvalId === source.approvalId ? source.approvalContext : undefined),
    manifestId: fact.manifestId || source.manifestId,
    manifestVersion: fact.manifestVersion || source.manifestVersion,
    bindingId: fact.bindingId || source.bindingId,
    bindingRevision: Number(fact.bindingRevision) || source.bindingRevision,
    readinessSnapshotId:
      fact.readinessSnapshotId || source.readinessSnapshotId,
    targetDeviceId: fact.targetDeviceId || source.targetDeviceId,
    unknownReceiptAbandoned: Boolean(fact.unknownReceiptAbandonedAt),
  };
}

class ToolRuntime implements RuntimeDescriptor {
  readonly id = 'agent-tool';
  readonly scope = 'session' as const;
  // Single production draft/control-intent owner and write queue shared with the
  // browser control store.
  readonly questionDrafts = agentQuestionDraftOwner;

  private state: ToolProjectionState = {};
  private listeners = new Set<Listener>();
  private actorId: string | null = null;
  private generation = 0;
  private installed = false;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private pendingDecisions = new Map<string, Promise<AgentToolDecisionIntentResponse>>();
  private pendingExecutorReconnects = new Map<string, Promise<void>>();
  private decisionIntentIds = new Map<string, string>();
  private decisionIntentInputs = new Map<string, AgentToolDecisionIntentInput>();
  private decisionAttempts = new Map<string, ToolDecisionAttempt>();

  install(): void {
    if (this.installed) return;
    this.installed = true;
    this.reconcileTimer = setInterval(() => {
      void this.reconcile('periodic').catch((error) => {
        log.warn('toolRuntime', 'Periodic ToolCall reconciliation failed', {
          error: String(error),
        });
      });
    }, TOOL_RECONCILE_INTERVAL_MS);
  }

  teardown(): void {
    if (!this.installed) return;
    this.installed = false;
    if (this.reconcileTimer !== null) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    this.actorId = null;
    this.questionDrafts.reset();
    this.generation += 1;
    this.pendingDecisions.clear();
    this.pendingExecutorReconnects.clear();
    this.decisionIntentIds.clear();
    this.decisionIntentInputs.clear();
    this.decisionAttempts.clear();
    this.replaceState({});
  }

  async bootstrap(actorId: string | null): Promise<void> {
    if (this.actorId === actorId) return;
    this.actorId = actorId;
    this.questionDrafts.reset();
    this.generation += 1;
    this.pendingDecisions.clear();
    this.pendingExecutorReconnects.clear();
    this.decisionIntentIds.clear();
    this.decisionIntentInputs.clear();
    this.decisionAttempts.clear();
    this.replaceState({});
  }

  getSnapshot = (): ToolProjectionState => this.state;

  async reconcile(reason: string): Promise<void> {
    const tracked = Object.values(this.state).filter(
      (projection) =>
        projection.pending || projection.status === 'unknown_side_effect',
    );
    if (tracked.length === 0) return;
    log.info('toolRuntime', 'Reconciling Station ToolCall projections', {
      reason,
      count: tracked.length,
    });
    await this.reconcileMessages(tracked.map((projection) => ({
      turnId: projection.turnId,
      toolCalls: [toToolCallInfo(projection)],
    })));
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getProjection(toolCallId: string): ToolProjection | undefined {
    return this.state[toolCallId];
  }

  getDecisionAttempt(toolCallId: string): ToolDecisionAttempt | undefined {
    return this.decisionAttempts.get(toolCallId);
  }

  async abandonUnknownReceipts(turnId: string): Promise<void> {
    const generation = this.generation;
    const acknowledgement = await api.cancelAgentTurn(turnId);
    if (generation !== this.generation) throw new Error('Receipt owner session changed');
    if (acknowledgement.turn_id !== turnId || acknowledgement.status !== 'unknown_receipt_abandoned') {
      throw new Error('Station did not confirm ending unknown receipt handling');
    }
    const tracked = Object.values(this.state).filter((tool) => tool.turnId === turnId);
    await this.reconcileMessages([{
      turnId, toolCalls: tracked.map(toToolCallInfo),
    }]);
  }

  consume(event: StreamEvent): boolean {
    const next = reduceToolProjection(this.state, event);
    if (next === this.state) return false;
    this.replaceState(next);
    if (event.event === 'tool_approval_required') {
      const { toolCallId } = projectionIdentity(event.data);
      const proposal = next[toolCallId];
      if (proposal?.turnId) {
        void this.reconcileMessages([{
          turnId: proposal.turnId,
          toolCalls: [toToolCallInfo(proposal)],
        }]).catch((error) => {
          log.warn(
            'toolRuntime',
            'Failed to hydrate ToolCall proposal from Station diagnostics',
            { turnId: proposal.turnId, toolCallId, error: String(error) },
          );
        });
      }
    }
    return true;
  }

  async reconcileMessages(
    messages: readonly ToolProjectionMessage[],
    options: { requireDevice?: boolean } = {},
  ): Promise<boolean> {
    const generation = this.generation;
    const toolCallsByTurn = new Map<string, Map<string, ToolCallInfo>>();
    for (const message of messages) {
      if (!message.turnId || !message.toolCalls?.length) continue;
      const unresolved = message.toolCalls.filter((toolCall) => {
        const current = this.state[toolCall.id];
        return (
          !current
          || current.pending
          || (options.requireDevice && !current.targetDeviceId
            && current.executionOwner !== ToolExecutionOwner.STATION)
          || current.status === 'unknown_side_effect'
          || (current.status === 'error' && !current.decisionErrorCode)
        );
      });
      if (unresolved.length === 0) continue;
      toolCallsByTurn.set(
        message.turnId,
        new Map(unresolved.map((toolCall) => [toolCall.id, toolCall])),
      );
    }

    const reconciled = (
      await Promise.all(
        Array.from(toolCallsByTurn.entries()).map(
          async ([turnId, visibleToolCalls]) => {
            try {
              const diagnostics = await api.exportAgentTurnDiagnostics(turnId);
              const browserWait = Array.from(visibleToolCalls.values()).some((tool) => {
                if (tool.name !== 'ask_user') return false;
                try {
                  const question: unknown = JSON.parse(tool.args ?? '{}');
                  return Boolean(question && typeof question === 'object' && 'browser' in question);
                } catch { return false; }
              });
              if (browserWait && diagnostics.replay?.conversationId && generation === this.generation) {
                const { useBrowserSessionsStore, resolveBrowserDeviceId } = await import('../store/browserSessions');
                const deviceId = await resolveBrowserDeviceId();
                if (generation !== this.generation) return [];
                await useBrowserSessionsStore.getState().probeHost();
                await useBrowserSessionsStore.getState().initConversation(diagnostics.replay.conversationId, deviceId);
              }
              return (diagnostics.replay?.toolCalls ?? [])
                .map((fact) => {
                  const source = visibleToolCalls.get(fact.toolCallId);
                  return source
                    ? projectionFromDiagnostic(fact, source, turnId)
                    : undefined;
                })
                .filter(
                  (projection): projection is ToolProjection =>
                    projection !== undefined,
                );
            } catch (error) {
              log.warn(
                'toolRuntime',
                'Failed to reconcile Station ToolCall projection',
                { turnId, error: String(error) },
              );
              return [];
            }
          },
        ),
      )
    ).flat();

    if (generation !== this.generation) return false;
    const next = reconcileToolProjectionState(this.state, reconciled);
    if (next === this.state) return false;
    this.replaceState(next);
    return true;
  }

  reduceToolCalls(existing: ToolCallInfo[] | undefined, event: StreamEvent): ToolCallInfo[] | undefined {
    const { toolCallId, turnId } = projectionIdentity(event.data);
    if (toolCallId && !this.state[toolCallId]) {
      const persisted = existing?.find((toolCall) => toolCall.id === toolCallId);
      const persistedRevision = readToolDecisionRevision(persisted?.decisionRevision);
      // A cached approval needs its exact revision. Only authoritative replay
      // or diagnostics may restore an approval whose cached identity is invalid.
      if (persisted && (!persisted.approvalId || persistedRevision !== undefined)) {
        this.state = {
          ...this.state,
          [toolCallId]: {
            toolCallId,
            turnId,
            toolName: persisted.name,
            arguments: persisted.args || '',
            serverName: persisted.serverName,
            source: persisted.source,
            status: persisted.status ?? 'queued',
            pending: !isTerminalToolStatus(persisted.status ?? 'queued'),
            result: persisted.result,
            error: persisted.error,
            progress: persisted.progress,
            progressPct: persisted.progressPct,
            executionProgress: persisted.executionProgress,
            approvalId: persisted.approvalId,
            decisionId: persisted.decisionId,
            decisionRevision: persistedRevision ?? 0,
            payloadHash: persisted.payloadHash,
            expiresAt: persisted.expiresAt,
            approvalActor: persisted.approvalActor,
            decidedAt: persisted.approvedAt,
            executionOwner: persisted.executionOwner,
            approvalPolicy: persisted.approvalPolicy,
            approvalContext: persisted.approvalContext,
            manifestId: persisted.manifestId,
            manifestVersion: persisted.manifestVersion,
            bindingId: persisted.bindingId,
            bindingRevision: persisted.bindingRevision,
            readinessSnapshotId: persisted.readinessSnapshotId,
            targetDeviceId: persisted.targetDeviceId,
            delegationResults: persisted.delegationResults,
          },
        };
      }
    }
    this.consume(event);
    return this.projectToolCalls(existing, event);
  }

  projectToolCalls(existing: ToolCallInfo[] | undefined, event: StreamEvent): ToolCallInfo[] | undefined {
    const { toolCallId, turnId } = projectionIdentity(event.data);
    const projections = toolCallId
      ? [this.state[toolCallId]].filter((item): item is ToolProjection => Boolean(item))
      : Object.values(this.state).filter((item) => turnId && item.turnId === turnId);
    if (projections.length === 0) return existing;

    const next = [...(existing ?? [])];
    for (const projection of projections) {
      const projected = toToolCallInfo(projection);
      const index = next.findIndex((toolCall) => toolCall.id === projection.toolCallId);
      if (index < 0) {
        next.push(projected);
      } else {
        next[index] = { ...next[index], ...projected };
      }
    }
    return next;
  }

  submitDecision(
    toolCallId: string,
    approved: boolean,
    answer?: string,
    continueWithoutTool = false,
    grantScope?: string,
  ): Promise<AgentToolDecisionIntentResponse> {
    const generation = this.generation;
    const projection = this.state[toolCallId];
    if (!projection?.approvalId ||
      projection.status !== 'approval_required') {
      return Promise.reject(new Error('agent.toolDecisionUnavailable'));
    }
    if (approved && isExecutorUnavailableProjection(projection)) {
      return Promise.reject(new Error(EXECUTOR_UNAVAILABLE_LOCALE_KEY));
    }

    // Explicit recovery always means denial. A rejection reason rides the same
    // `answer` field as an inline note for the model, so it is allowed together
    // with `continueWithoutTool`; approval must never enter the recovery path.
    if (continueWithoutTool && approved) {
      return Promise.reject(new Error('agent.toolDecisionInvalid'));
    }
    // Blank/whitespace reasons are equivalent to no reason: normalize the
    // parameter so the field is omitted and plain rejections keep the legacy
    // payload and canonical hash unchanged.
    if (continueWithoutTool && answer !== undefined) {
      answer = answer.trim() !== '' ? answer.trim() : undefined;
    }
    const actionKey = JSON.stringify([toolCallId, projection.decisionRevision, approved, answer ?? '', continueWithoutTool, grantScope ?? '']);
    const decisionId = projection.decisionId ||
      this.decisionIntentIds.get(actionKey) ||
      crypto.randomUUID();
    this.decisionIntentIds.set(actionKey, decisionId);
    const pending = this.pendingDecisions.get(actionKey);
    if (pending) return pending;

    let input: AgentToolDecisionIntentInput = this.decisionIntentInputs.get(actionKey) ?? {
      approval_id: projection.approvalId,
      tool_call_id: projection.toolCallId,
      decision_id: decisionId,
      expected_revision: projection.decisionRevision,
      approved,
      idempotency_key: decisionId,
      ...(answer !== undefined ? { answer } : {}),
      ...(grantScope ? { grant_scope: grantScope } : {}),
    };
    const request = (continueWithoutTool ? Promise.resolve().then(async () => {
      if (continueWithoutTool && !input.recovery) {
        const diagnostics = await api.exportAgentTurnDiagnostics(projection.turnId);
        const replay = diagnostics.replay;
        const source = replay?.toolCalls.find((call) => call.toolCallId === toolCallId);
        if (!replay?.conversationId || replay.turnId !== projection.turnId || !source?.attemptId ||
          source.approvalId !== projection.approvalId || source.status !== AgentToolCallStatus.WAITING_APPROVAL ||
          source.decisionRevision !== BigInt(projection.decisionRevision)) {
          throw new Error('agent.toolDecisionUnavailable');
        }
        const conversation = await api.getAgentConversation(replay.conversationId);
        if (!conversation.version || generation !== this.generation) {
          throw new Error('agent.toolDecisionUnavailable');
        }
        input = { ...input, recovery: {
          conversation_id: replay.conversationId,
          turn_id: projection.turnId,
          source_attempt_id: source.attemptId,
          expected_conversation_version: conversation.version,
        } };
      }
      if (generation !== this.generation ||
        this.state[toolCallId]?.decisionRevision !== projection.decisionRevision) {
        throw new Error('agent.toolDecisionUnavailable');
      }
      this.decisionIntentInputs.set(actionKey, input);
      return api.submitAgentToolDecision(input);
    }) : api.submitAgentToolDecision(input))
      .then((response) => {
        if (generation !== this.generation) throw new Error('agent.toolDecisionUnavailable');
        if (response.accepted && !input.recovery && response.recovery) {
          throw new Error('agent.toolDecisionResponseMismatch');
        }
        if (response.accepted && input.recovery &&
          (!response.recovery || response.recovery.conversation_id !== input.recovery.conversation_id ||
            response.recovery.turn_id !== input.recovery.turn_id ||
            response.recovery.source_attempt_id !== input.recovery.source_attempt_id ||
            !response.recovery.attempt_id || response.recovery.attempt_id === input.recovery.source_attempt_id ||
            !response.recovery.continuation_id || !response.recovery.agent_id ||
            response.recovery.conversation_version !== input.recovery.expected_conversation_version + 1)) {
          throw new Error('agent.toolDecisionResponseMismatch');
        }
        this.decisionAttempts.set(toolCallId, { input, response });
        const outcomeError = decisionOutcomeError(response.outcome_error);
        if (!response.accepted) {
          const expired =
            response.error_code
            === 'TOOL_APPROVAL_DECISION_ERROR_CODE_EXPIRED';
          this.patch(toolCallId, {
            ...(expired ? { status: 'expired' as const, pending: false } : {}),
            error: outcomeError || response.error_code,
            decisionErrorCode:
              outcomeError || response.error_code,
            decisionOutcome: response.outcome_error ?? undefined,
          });
          return response;
        }
        this.consume({
          event: 'tool_approval_decision',
          data: {
            approvalId: response.approval_id,
            toolCallId: response.tool_call_id,
            decisionId: response.decision_id,
            decisionRevision: response.decision_revision_decimal ?? response.decision_revision,
            approved: response.approved,
            idempotencyKey: response.idempotency_key,
            payloadHash: response.payload_hash,
          },
        });
        if (response.outcome_error) {
          this.patch(toolCallId, {
            error: outcomeError,
            decisionErrorCode: outcomeError,
            decisionOutcome: response.outcome_error,
          });
        }
        if (response.recovery) {
          eventBus.publish(EVENT.AGENT_TURN_ADMITTED, {
            conversationId: response.recovery.conversation_id,
            agentId: response.recovery.agent_id,
            turnId: response.recovery.turn_id,
            attemptId: response.recovery.attempt_id,
          });
        }
        return response;
      })
      .catch((error: unknown) => {
        if (generation === this.generation) this.patch(toolCallId, {
          decisionErrorCode: error instanceof Error ? error.message : 'agent.toolDecisionFailed',
        });
        throw error;
      })
      .finally(() => {
        if (this.pendingDecisions.get(actionKey) === request) this.pendingDecisions.delete(actionKey);
      });
    this.pendingDecisions.set(actionKey, request);
    return request;
  }

  reconnectExecutor(toolCallId: string): Promise<void> {
    const projection = this.state[toolCallId];
    const recoveryTarget = projection
      ? executorRecoveryTarget(projection)
      : null;
    if (
      !projection
      || projection.status !== 'approval_required'
      || !isExecutorUnavailableProjection(projection)
      || !recoveryTarget
    ) {
      return Promise.reject(new Error('agent.toolExecutorRecoveryUnavailable'));
    }

    const recoveryKey = `${toolCallId}:${projection.decisionRevision}`;
    const pending = this.pendingExecutorReconnects.get(recoveryKey);
    if (pending) return pending;

    const decisionRevision = projection.decisionRevision;
    const request = api.startAgentClientExecutorSupervisor()
      .then(() => undefined)
      .then(() => api.listAgentCapabilitySessions())
      .then((capabilitySessions) => {
        if (!hasExecutorRecoveryTarget(capabilitySessions, recoveryTarget)) {
          throw new Error(EXECUTOR_UNAVAILABLE_LOCALE_KEY);
        }
        const current = this.state[toolCallId];
        const currentTarget = current
          ? executorRecoveryTarget(current)
          : null;
        if (
          !current
          || current.decisionRevision !== decisionRevision
          || !isExecutorUnavailableProjection(current)
          || !currentTarget
          || currentTarget.targetDeviceId !== recoveryTarget.targetDeviceId
          || currentTarget.capabilityId !== recoveryTarget.capabilityId
        ) {
          return;
        }
        this.decisionIntentIds.delete(`${toolCallId}:${decisionRevision}:true`);
        this.decisionAttempts.delete(toolCallId);
        this.patch(toolCallId, {
          error: undefined,
          decisionErrorCode: undefined,
          decisionOutcome: undefined,
        });
      })
      .finally(() => {
        this.pendingExecutorReconnects.delete(recoveryKey);
      });
    this.pendingExecutorReconnects.set(recoveryKey, request);
    return request;
  }

  reset(): void {
    this.generation += 1;
    this.questionDrafts.reset();
    this.pendingDecisions.clear();
    this.pendingExecutorReconnects.clear();
    this.decisionIntentIds.clear();
    this.decisionIntentInputs.clear();
    this.decisionAttempts.clear();
    this.replaceState({});
  }

  private patch(toolCallId: string, patch: Partial<ToolProjection>): void {
    const current = this.state[toolCallId];
    if (!current) return;
    this.replaceState({
      ...this.state,
      [toolCallId]: { ...current, ...patch },
    });
  }

  private replaceState(next: ToolProjectionState): void {
    if (next === this.state) return;
    for (const projection of Object.values(next)) {
      if (isTerminalToolStatus(projection.status)) this.questionDrafts.settle(projection.toolCallId);
    }
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}

export const toolRuntime = new ToolRuntime();
export const submitAgentToolDecision = (
  toolCallId: string,
  approved: boolean,
  answer?: string,
  grantScope?: string,
): Promise<AgentToolDecisionIntentResponse> =>
  toolRuntime.submitDecision(toolCallId, approved, answer, false, grantScope);
/**
 * Plain denial that admits the existing continue-without-tool recovery with no
 * user reason. Callers that collected a rejection reason must use
 * {@link rejectAgentToolWithReason} so the two payloads stay distinguishable.
 */
export const continueAgentWithoutTool = (
  toolCallId: string,
): Promise<AgentToolDecisionIntentResponse> =>
  toolRuntime.submitDecision(toolCallId, false, undefined, true);

/**
 * Deny the tool and carry the user's reason through the same recovery command.
 * Station persists the reason on the denied call and injects it into the
 * recovery denial note the model receives; the reason is never a tool result.
 */
export const rejectAgentToolWithReason = (
  toolCallId: string,
  reason: string,
): Promise<AgentToolDecisionIntentResponse> =>
  toolRuntime.submitDecision(toolCallId, false, reason, true);
export const reconnectAgentToolExecutor = (toolCallId: string): Promise<void> =>
  toolRuntime.reconnectExecutor(toolCallId);

export function logToolDecisionFailure(toolCallId: string, error: unknown): void {
  log.error('toolRuntime', 'Failed to submit Station tool decision intent', {
    toolCallId,
    error: error instanceof Error ? error.message : String(error),
  });
}

export function logToolRecoveryFailure(toolCallId: string, error: unknown): void {
  log.error('toolRuntime', 'Failed to request ToolCall recovery', {
    toolCallId,
    error: error instanceof Error ? error.message : String(error),
  });
}
