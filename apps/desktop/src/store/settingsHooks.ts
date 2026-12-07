import { create, equals, toJsonString } from '@bufbuild/protobuf';
import type { HookDefinition, HookToolCall } from '@peers-touch/ui-composite/agent-hooks';
import {
  DeleteAgentHookRequestSchema, ListAgentHookRunsRequestSchema,
  PutAgentHookRequestSchema, SetAgentHookSelectionRequestSchema,
  AgentHookRuleSchema, AgentHookRunSchema,
  type AgentHookRule, type AgentHookRun,
} from '../gen/proto/domain/agent/hook_pb';
import { api, agentHooksApi, type Agent, type AvailableModel } from '../services/desktop_api';
import { hookDefinitionRequest, type HookMCPServer } from '../services/agentHooksProjection';
import type { SessionIdentityScope } from '../kernel/sessionIdentity';
import type { AgentCatalogLoadResult } from './settings';

export interface SettingsHooksState {
  hookRules: AgentHookRule[];
  hookRuns: AgentHookRun[];
  hookModels: AvailableModel[];
  hookMCPServers: HookMCPServer[];
  hookLoading: boolean;
  hookLoaded: boolean;
  hookError: string | null;
  loadHooks(): Promise<void>;
  resetHooks(): void;
  saveHook(id: string, expectedVersion: string, definition: HookDefinition): Promise<void>;
  removeHook(id: string, expectedVersion: string): Promise<void>;
  selectHooks(agentId: string, expectedVersion: string, inheritGlobal: boolean, hookIds: string[]): Promise<void>;
  decideHook(call: HookToolCall, approved: boolean): Promise<void>;
}

type HooksHost = SettingsHooksState & { agents: Agent[]; loadAgents(): Promise<AgentCatalogLoadResult> };
type HooksOperation = { scope: SessionIdentityScope | null; current(): boolean };

function retainRows<T>(before: T[], after: T[], identity: (row: T) => string, same: (a: T, b: T) => boolean): T[] {
  const previous = new Map(before.map(row => [identity(row), row]));
  const rows = after.map(row => {
    const prior = previous.get(identity(row));
    return prior && same(prior, row) ? prior : row;
  });
  return rows.length === before.length && rows.every((row, index) => row === before[index]) ? before : rows;
}

// A slice of the original Settings store. Runtime owns refresh and retirement;
// this module does not create a store, a Session or another approval ledger.
export function createSettingsHooks(
  set: (state: Partial<SettingsHooksState>) => void,
  get: () => HooksHost,
  capture: () => HooksOperation,
): SettingsHooksState {
  let generation = 0;
  let revision = 0;
  let flight: Promise<void> | null = null;
  let trailingRead = false;
  const mutations = new Map<string, Promise<void>>();
  const decisionIds = new Map<string, string>();
  const requireCurrent = (operation: HooksOperation) => {
    if (!operation.scope || !operation.current()) throw new Error('The active account changed. Open Hooks again.');
  };
  const mutate = (key: string, submit: () => Promise<void>, confirmReadback?: () => void): Promise<void> => {
    const existing = mutations.get(key);
    if (existing) return existing;
    const operation = capture();
    requireCurrent(operation);
    revision += 1;
    const promise = Promise.resolve().then(() => {
      requireCurrent(operation);
      return submit();
    }).then(async () => {
      requireCurrent(operation);
      const catalog = await get().loadAgents();
      requireCurrent(operation);
      if (catalog.status === 'failed') throw new Error(catalog.error);
      if (catalog.status === 'superseded') throw new Error('The active account changed. Open Hooks again.');
      await get().loadHooks();
      requireCurrent(operation);
      if (get().hookError) throw new Error(get().hookError!);
      confirmReadback?.();
    }).finally(() => {
      if (mutations.get(key) === promise) mutations.delete(key);
    });
    mutations.set(key, promise);
    return promise;
  };
  const initial = {
    hookRules: [], hookRuns: [], hookModels: [], hookMCPServers: [],
    hookLoading: false, hookLoaded: false, hookError: null,
  };
  return {
    ...initial,
    resetHooks: () => {
      generation += 1; revision += 1;
      flight = null; trailingRead = false; mutations.clear(); decisionIds.clear();
      set(initial);
    },
    loadHooks: () => {
      if (flight) { trailingRead = true; return flight; }
      const operation = capture();
      if (!operation.scope) return Promise.resolve();
      const observedGeneration = generation;
      const current = () => operation.current() && observedGeneration === generation;
      const promise = Promise.resolve().then(async () => {
        do {
          trailingRead = false;
          const observedRevision = revision;
          // Refresh retains all current rows and controls. Only first load
          // presents loading; old-account results are never committed.
          set({ hookLoading: !get().hookLoaded });
          try {
            const [rules, runs, models, servers] = await Promise.all([
              agentHooksApi.list(),
              agentHooksApi.runs(create(ListAgentHookRunsRequestSchema, { limit: 50 })),
              api.listAvailableModels(),
              (async () => {
                const catalog = await api.listMCPServers();
                if (!current()) return [];
                return Promise.all(catalog.filter(server => server.enabled &&
                  (server.type === 'http' || server.type === 'sse')).map(async server => {
                  const record = await api.getMCPServer(server.name);
                  if (record.serverId !== server.serverId || record.name !== server.name) {
                    throw new Error('The MCP server changed while reading Hook capabilities.');
                  }
                  return { enabled: record.enabled, type: record.type, tools: record.tools };
                }));
              })(),
            ]);
            if (!current()) return;
            if (observedRevision !== revision) { trailingRead = true; continue; }
            set({
              hookRules: retainRows(get().hookRules, rules.rules, rule => rule.hookId, (a, b) => equals(AgentHookRuleSchema, a, b)),
              hookRuns: retainRows(get().hookRuns, runs.runs, run => run.runId, (a, b) => equals(AgentHookRunSchema, a, b)),
              hookModels: models.models, hookMCPServers: servers,
              hookLoaded: true, hookError: null,
            });
          } catch (error) {
            if (!current()) return;
            if (observedRevision !== revision) { trailingRead = true; continue; }
            set({ hookError: error instanceof Error ? error.message : 'Could not read Hooks.' });
          } finally {
            if (current()) set({ hookLoading: false });
          }
        } while (trailingRead && current());
      }).finally(() => { if (flight === promise) flight = null; });
      flight = promise;
      return promise;
    },
    saveHook: (id, expectedVersion, definition) => {
      const request = create(PutAgentHookRequestSchema, {
        hookId: id, expectedVersion: BigInt(expectedVersion),
        definition: hookDefinitionRequest(definition, get().hookModels),
      });
      let updatedId = id;
      return mutate(`put:${toJsonString(PutAgentHookRequestSchema, request)}`, async () => {
        const response = await agentHooksApi.put(request);
        if (!response.rule || (id && response.rule.hookId !== id) ||
          response.rule.version !== request.expectedVersion + 1n) throw new Error('The Hook update was not confirmed.');
        updatedId = response.rule.hookId;
      }, () => {
        const rule = get().hookRules.find(row => row.hookId === updatedId);
        if (!rule || rule.version < request.expectedVersion + 1n) throw new Error('The updated Hook has not been read back.');
      });
    },
    removeHook: (id, expectedVersion) => {
      const request = create(DeleteAgentHookRequestSchema, { hookId: id, expectedVersion: BigInt(expectedVersion) });
      return mutate(`delete:${id}:${expectedVersion}`, async () => {
        if (!(await agentHooksApi.remove(request)).deleted) throw new Error('The Hook deletion was not confirmed.');
      }, () => {
        if (get().hookRules.some(rule => rule.hookId === id)) throw new Error('The Hook deletion has not been read back.');
      });
    },
    selectHooks: (agentId, expectedVersion, inheritGlobal, hookIds) => {
      const request = create(SetAgentHookSelectionRequestSchema, {
        agentId, expectedAgentVersion: BigInt(expectedVersion), selection: { inheritGlobal, hookIds },
      });
      return mutate(`selection:${toJsonString(SetAgentHookSelectionRequestSchema, request)}`, async () => {
        const response = await agentHooksApi.select(request);
        if (response.agentVersion !== request.expectedAgentVersion + 1n ||
          !response.selection || response.selection.inheritGlobal !== inheritGlobal ||
          JSON.stringify(response.selection.hookIds) !== JSON.stringify(hookIds)) {
          throw new Error('The Agent Hook selection was not confirmed.');
        }
      }, () => {
        const agent = get().agents.find(row => row.id === agentId);
        const version = agent?.hookAgentVersion
          ?? (agent && Number.isSafeInteger(agent.version) ? String(agent.version) : '0');
        if (!agent || BigInt(version) < request.expectedAgentVersion + 1n ||
          (BigInt(version) === request.expectedAgentVersion + 1n &&
            (agent.hook_selection?.inheritGlobal !== inheritGlobal ||
              JSON.stringify(agent.hook_selection?.hookIds ?? []) !== JSON.stringify(hookIds)))) {
          throw new Error('The Agent Hook selection has not been read back.');
        }
      });
    },
    decideHook: (call, approved) => {
      const source = get().hookRuns.find(run => run.toolCall?.toolCallId === call.id);
      const original = source?.toolCall;
      if (!original || source.status !== 'started' || original.status !== 'waiting_approval' ||
        original.approvalId !== call.approvalId || String(original.decisionRevision) !== call.decisionRevision) {
        return Promise.reject(new Error('This original approval is no longer waiting.'));
      }
      const key = `decision:${call.id}:${call.decisionRevision}:${approved}`;
      const decisionId = original.decisionId || decisionIds.get(key) || crypto.randomUUID();
      decisionIds.set(key, decisionId);
      return mutate(key, async () => {
        const response = await api.submitAgentToolDecision({
          approval_id: original.approvalId, tool_call_id: original.toolCallId,
          decision_id: decisionId, expected_revision: String(original.decisionRevision),
          approved, idempotency_key: decisionId,
        });
        if (!response.accepted || response.approval_id !== original.approvalId ||
          response.tool_call_id !== original.toolCallId || response.decision_id !== decisionId ||
          response.idempotency_key !== decisionId || response.approved !== approved ||
          response.decision_revision_decimal !== String(original.decisionRevision + 1n)) {
          throw new Error('The original approval decision was not confirmed.');
        }
      }, () => {
        const readback = get().hookRuns.find(run => run.toolCall?.toolCallId === original.toolCallId)?.toolCall;
        if (!readback || readback.approvalId !== original.approvalId ||
          readback.decisionId !== decisionId || readback.decisionRevision !== original.decisionRevision + 1n ||
          readback.status === 'waiting_approval') throw new Error('The original approval decision has not been read back.');
      });
    },
  };
}
