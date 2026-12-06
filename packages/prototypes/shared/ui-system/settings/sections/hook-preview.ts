import { useRef, useState } from 'react';
import {
  BLOCKING_HOOK_EVENTS, HOOK_EVENTS, HOOK_LOCALES,
  type HookDefinition, type HookManagementActions, type HookManagementView,
  type HookRule, type HookTranslate,
} from '@peers-touch/ui-composite/agent-hooks';
import { usePrefs } from '../../prefs';

const command: HookDefinition = {
  name: 'Workspace command check', enabled: true, event: 'PreToolUse',
  toolNames: ['shell_execute'], taskAttributes: {}, executorRecordIds: [],
  actions: [{ kind: 'command', capabilityId: 'shell', toolName: 'shell_execute',
    argumentsJson: JSON.stringify({ command: 'printf \'{"decision":"allow"}\'' }), modelKey: '', prompt: '', timeoutMs: 10000 }],
  order: 0, failurePolicy: 'continue', global: true, required: false,
};
function initialView(): HookManagementView {
  const rules: HookRule[] = [
    { id: 'preview-command', version: '1', editable: true, definition: command },
    { id: 'preview-session', version: '1', editable: true,
      definition: { ...command, name: 'Session initialization', event: 'SessionStart', global: false, toolNames: [] } },
    { id: 'preview-station', version: '3', editable: false,
      definition: { ...command, name: 'Station permission policy', event: 'PermissionRequest', required: true } },
  ];
  const view: HookManagementView = {
    rules,
    agents: [
      { id: 'agent-dogfood', name: 'Dogfood Agent', version: '2', editable: true, inheritGlobal: true, hookIds: [] },
      { id: 'agent-research', name: 'Research Agent', version: '1', editable: true, inheritGlobal: false, hookIds: [] },
    ],
    executors: [
      { recordId: 'preview-http', label: 'HTTP model', events: HOOK_EVENTS, blockingEvents: BLOCKING_HOOK_EVENTS },
      { recordId: 'preview-cli', label: 'CLI (sample descriptor)', events: ['PreToolUse', 'PostToolUse', 'Stop'],
        blockingEvents: ['PreToolUse', 'Stop'] },
    ],
    capabilities: [
      { capabilityId: 'shell', toolName: 'shell_execute', label: 'Shell · shell_execute', kinds: ['command'] },
      { capabilityId: 'http', toolName: 'http_request', label: 'HTTP · http_request', kinds: ['http'] },
    ],
    models: [{ key: 'preview-model', label: 'Seed2.1-Pro' }],
    runs: [
      { id: 'preview-session-approval', hookId: 'preview-session', hookVersion: '1',
        event: 'SessionStart', status: 'started', conversationId: 'preview-conversation',
        sessionId: 'original-session', turnId: '', executionLocation: 'station',
        startedAt: new Date().toISOString(),
        toolCall: { id: 'original-session-tool-call', name: 'shell_execute',
          arguments: '{"command":"git status --short"}', status: 'waiting_approval',
          approvalId: 'original-approval', decisionRevision: '1', executionOwner: 'station',
          expiresAt: new Date(Date.now() + 900000).toISOString() } },
      { id: 'preview-session-denial', hookId: 'preview-session', hookVersion: '1',
        event: 'SessionStart', status: 'started', conversationId: 'preview-denied-conversation',
        sessionId: 'original-denied-session', turnId: '', executionLocation: 'station',
        startedAt: new Date().toISOString(),
        toolCall: { id: 'original-session-denied-tool-call', name: 'shell_execute',
          arguments: '{"command":"git status --short"}', status: 'waiting_approval',
          approvalId: 'original-denied-approval', decisionRevision: '1', executionOwner: 'station',
          expiresAt: new Date(Date.now() + 900000).toISOString() } },
      { id: 'preview-completed', hookId: 'preview-command', hookVersion: '1',
        event: 'PreToolUse', status: 'completed', conversationId: 'preview-conversation',
        sessionId: 'original-session', turnId: 'original-turn', executionLocation: 'client',
        startedAt: new Date().toISOString() },
      { id: 'preview-failed', hookId: 'preview-command', hookVersion: '1',
        event: 'Stop', status: 'failed', conversationId: 'preview-conversation',
        sessionId: 'original-session', turnId: 'original-turn', executionLocation: 'station',
        startedAt: new Date().toISOString(), error: 'hook_action_failed' },
    ],
    loading: false,
  };
  const state = new URLSearchParams(window.location.search).get('hooksState');
  if (state === 'empty') return { ...view, rules: [], runs: [] };
  if (state === 'loading') return { ...view, rules: [], runs: [], loading: true };
  if (state === 'error') return { ...view, rules: [], runs: [], error: 'hooks.previewError' };
  return view;
}

// Local preview mutations never claim a real Station result.
export function useHookPreview() {
  const prefs = usePrefs();
  const [view, setView] = useState(initialView);
  const latest = useRef(view);
  latest.current = view;
  const t: HookTranslate = (key, values) => {
    const template = HOOK_LOCALES[prefs.locale]?.[key] ?? HOOK_LOCALES.en[key] ?? key;
    return template.replace(/\{(\w+)\}/g, (match, name: string) => String(values?.[name] ?? match));
  };
  const publish = (next: HookManagementView) => { latest.current = next; setView(next); };
  const actions: HookManagementActions = {
    async save(id, expectedVersion, definition) {
      const current = latest.current;
      const previous = current.rules.find(rule => rule.id === id);
      if (id && (!previous?.editable || previous.version !== expectedVersion)) throw new Error(t('hooks.stale'));
      const next: HookRule = { id: id || `preview-${crypto.randomUUID()}`,
        version: String(BigInt(expectedVersion) + 1n), editable: true, definition: structuredClone(definition) };
      publish({ ...current, rules: previous ? current.rules.map(rule => rule.id === id ? next : rule) : [...current.rules, next] });
    },
    async remove(id, expectedVersion) {
      const current = latest.current;
      const previous = current.rules.find(rule => rule.id === id);
      if (!previous?.editable || previous.version !== expectedVersion) throw new Error(t('hooks.stale'));
      publish({ ...current, rules: current.rules.filter(rule => rule.id !== id),
        agents: current.agents.map(agent => ({ ...agent, hookIds: agent.hookIds.filter(value => value !== id) })) });
    },
    async select(agentId, expectedVersion, inheritGlobal, hookIds) {
      const current = latest.current;
      const previous = current.agents.find(agent => agent.id === agentId);
      if (!previous?.editable || previous.version !== expectedVersion) throw new Error(t('hooks.stale'));
      publish({ ...current, agents: current.agents.map(agent => agent.id !== agentId ? agent
        : { ...agent, version: String(BigInt(expectedVersion) + 1n), inheritGlobal, hookIds }) });
    },
    async decide(call, approved) {
      const current = latest.current;
      const previous = current.runs.find(run => run.toolCall?.id === call.id);
      if (!previous?.toolCall || previous.status !== 'started' ||
        previous.toolCall.decisionRevision !== call.decisionRevision ||
        previous.toolCall.status !== 'waiting_approval') throw new Error(t('hooks.stale'));
      publish({ ...current, runs: current.runs.map(run => run.id !== previous.id ? run : {
        ...run, status: approved ? 'completed' : 'denied',
        toolCall: { ...previous.toolCall!, status: approved ? 'succeeded' : 'denied',
          decisionRevision: String(BigInt(call.decisionRevision) + 1n) },
      }) });
    },
  };
  return { view: { ...view, error: view.error ? t(view.error) : undefined,
    previewLabel: t('hooks.preview') }, actions, t };
}
