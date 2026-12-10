import { create } from '@bufbuild/protobuf';
import { timestampDate } from '@bufbuild/protobuf/wkt';
import {
  HOOK_EVENTS, type HookAgent, type HookCapability, type HookDefinition,
  type HookEvent, type HookExecutor, type HookModel, type HookRule, type HookRun,
} from '@peers-touch/ui-composite/agent-hooks';
import {
  AgentHookDefinitionSchema,
  type AgentHookRule, type AgentHookRun,
} from '../gen/proto/domain/agent/hook_pb';
import {
  type AgentCommandCapabilitySnapshot,
  CapabilityReadinessState,
} from '../gen/proto/domain/agent/capability_pb';
import { ExecutionSelectionSchema } from '../gen/proto/domain/agent/execution_selection_pb';
import type { Agent, AvailableModel, ExecutionSelection, MCPServerRecord } from './desktop_api';

export type HookMCPServer = Pick<MCPServerRecord, 'enabled' | 'type' | 'tools'>;

export function hookModelKey(selection: ExecutionSelection): string {
  return JSON.stringify([selection.kind, selection.record_id, selection.model_id, selection.target_id]);
}

function hookEvent(value: string): HookEvent {
  if (!HOOK_EVENTS.includes(value as HookEvent)) throw new Error('Unknown Agent Hook event.');
  return value as HookEvent;
}

export function hookAgents(agents: readonly Agent[]): HookAgent[] {
  return agents.map(agent => {
    const selection = agent.hook_selection;
    const version = agent.hookAgentVersion
      ?? (Number.isSafeInteger(agent.version) ? String(agent.version) : '0');
    return {
      id: agent.id, name: agent.title || agent.name, version,
      editable: /^[1-9]\d*$/.test(version),
      inheritGlobal: selection === undefined ? true : selection.inheritGlobal === true,
      hookIds: selection?.hookIds ?? [],
    };
  });
}

export function hookRules(rules: readonly AgentHookRule[], actorPtid: string): HookRule[] {
  return rules.map(rule => {
    const definition = rule.definition;
    if (!definition) throw new Error('The Hook rule has no definition.');
    return {
      id: rule.hookId, version: String(rule.version),
      editable: rule.ownerKind === 'actor' && rule.ownerPtid === actorPtid,
      definition: {
        name: definition.name, enabled: definition.enabled, event: hookEvent(definition.event),
        toolNames: definition.matcher?.toolNames ?? [],
        taskAttributes: definition.matcher?.taskAttributes ?? {},
        executorRecordIds: definition.matcher?.executorRecordIds ?? [],
        actions: definition.actions.map(action => ({
          kind: action.kind as 'command' | 'http' | 'model',
          capabilityId: action.capabilityId, toolName: action.toolName,
          argumentsJson: new TextDecoder('utf-8', { fatal: true }).decode(action.argumentsJson),
          modelKey: action.modelSelection ? hookModelKey({
            kind: action.modelSelection.kind, record_id: action.modelSelection.recordId,
            model_id: action.modelSelection.modelId, target_id: action.modelSelection.targetId,
          }) : '',
          prompt: action.prompt, timeoutMs: action.timeoutMs,
        })),
        order: definition.order,
        failurePolicy: definition.failurePolicy as 'continue' | 'deny',
        global: definition.global, required: definition.required,
      },
    };
  });
}

export function hookRuns(runs: readonly AgentHookRun[]): HookRun[] {
  return runs.map(run => ({
    id: run.runId, hookId: run.hookId, hookVersion: String(run.hookVersion),
    event: hookEvent(run.event), status: run.status,
    conversationId: run.conversationId, sessionId: run.sessionId, turnId: run.turnId,
    executionLocation: run.executionLocation,
    startedAt: run.startedAt ? timestampDate(run.startedAt).toISOString() : '',
    error: run.errorCode || undefined,
    toolCall: run.toolCall ? {
      id: run.toolCall.toolCallId, name: run.toolCall.toolName,
      arguments: run.toolCall.redactedArguments, status: run.toolCall.status,
      approvalId: run.toolCall.approvalId, decisionRevision: String(run.toolCall.decisionRevision),
      executionOwner: run.toolCall.executionOwner,
      expiresAt: run.toolCall.expiresAt ? timestampDate(run.toolCall.expiresAt).toISOString() : undefined,
      error: run.toolCall.errorCode || undefined,
    } : undefined,
  }));
}

export function hookModels(models: readonly AvailableModel[]): HookModel[] {
  return models.flatMap(model => model.enabled && model.execution_selection?.kind === 1 ? [{
    key: hookModelKey(model.execution_selection),
    label: `${model.display_name} · ${model.provider_name}`,
  }] : []);
}

export function hookExecutors(models: readonly AvailableModel[]): HookExecutor[] {
  const executors = new Map<string, HookExecutor>();
  for (const model of models) {
    const selection = model.execution_selection;
    if (!model.enabled || !selection) continue;
    executors.set(selection.record_id, {
      recordId: selection.record_id, label: model.provider_name,
      events: (model.hook_events ?? []).map(hookEvent),
      blockingEvents: (model.blocking_hook_events ?? []).map(hookEvent),
    });
  }
  return [...executors.values()];
}

export function hookCapabilities(
  snapshots: Readonly<Record<string, AgentCommandCapabilitySnapshot | undefined>>,
  agents: readonly HookAgent[],
  servers: readonly HookMCPServer[],
  actorPtid: string,
): HookCapability[] {
  const capabilities = new Map<string, HookCapability>();
  for (const agent of agents) {
    const snapshot = snapshots[agent.id];
    if (!snapshot || snapshot.ptid !== actorPtid || String(snapshot.agentVersion) !== agent.version ||
      !snapshot.expiresAt || timestampDate(snapshot.expiresAt).getTime() <= Date.now()) continue;
    for (const item of snapshot.items) {
      if (item.readiness !== CapabilityReadinessState.READY) continue;
      for (const name of item.toolNames) {
        const command = name === 'local_shell_exec' || name === 'local_shell_safe';
        const http = item.capabilityId.startsWith('mcp.tool.') && servers.some(server =>
          server.enabled && (server.type === 'http' || server.type === 'sse') &&
          server.tools?.some(tool => typeof tool !== 'string' &&
            tool.capabilityId === item.capabilityId &&
            tool.capabilityVersion === item.capabilityVersion &&
            tool.providerToolName === name));
        if (!command && !http) continue;
        const capability: HookCapability = {
          capabilityId: item.capabilityId, toolName: name,
          label: `${item.displayMetadata?.name || name} · ${name}`,
          kinds: command ? ['command'] : ['http'],
        };
        capabilities.set(`${item.capabilityId}\0${name}`, capability);
      }
    }
  }
  return [...capabilities.values()];
}

export function hookDefinitionRequest(
  definition: HookDefinition,
  models: readonly AvailableModel[],
) {
  return create(AgentHookDefinitionSchema, {
    ...definition, matcher: {
      toolNames: definition.toolNames, taskAttributes: definition.taskAttributes,
      executorRecordIds: definition.executorRecordIds,
    },
    actions: definition.actions.map(action => {
      const selection = action.kind === 'model'
        ? models.find(model => model.enabled && model.execution_selection?.kind === 1 &&
          hookModelKey(model.execution_selection) === action.modelKey)?.execution_selection
        : undefined;
      if (action.kind === 'model' && !selection) throw new Error('The selected judgment model is unavailable.');
      return {
        kind: action.kind, timeoutMs: action.timeoutMs,
        capabilityId: action.kind === 'model' ? '' : action.capabilityId,
        toolName: action.kind === 'model' ? '' : action.toolName,
        argumentsJson: action.kind === 'model' ? new Uint8Array() : new TextEncoder().encode(action.argumentsJson),
        prompt: action.kind === 'model' ? action.prompt : '',
        modelSelection: selection ? create(ExecutionSelectionSchema, {
          kind: selection.kind, recordId: selection.record_id,
          modelId: selection.model_id, targetId: selection.target_id,
        }) : undefined,
      };
    }),
  });
}
