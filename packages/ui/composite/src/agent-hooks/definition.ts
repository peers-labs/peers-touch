import { BLOCKING_HOOK_EVENTS, type HookAction, type HookDefinition, type HookEvent } from './types';

export function newHookAction(): HookAction {
  return { kind: 'command', capabilityId: '', toolName: '', argumentsJson: '{}',
    modelKey: '', prompt: '', timeoutMs: 10000 };
}

export function newHookDefinition(): HookDefinition {
  return { name: '', enabled: true, event: 'PreToolUse', toolNames: [],
    taskAttributes: {}, executorRecordIds: [], actions: [newHookAction()],
    order: 0, failurePolicy: 'continue', global: false, required: false };
}

export function parseHookAttributes(text: string): Record<string, string> | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const entries = Object.entries(value);
    if (entries.length > 32 || entries.some(([key, item]) =>
      !key || key.trim() !== key || key.length > 128 ||
      typeof item !== 'string' || item.length > 1024)) return null;
    return Object.fromEntries(entries);
  } catch { return null; }
}

export function hookDefinitionError(definition: HookDefinition): string | null {
  if (!definition.name.trim() || definition.name.length > 128) return 'hooks.invalidName';
  if (!Number.isInteger(definition.order) || definition.order < -2147483648 ||
    definition.order > 2147483647) return 'hooks.invalidOrder';
  if (definition.actions.length < 1 || definition.actions.length > 8) return 'hooks.actionLimit';
  if (definition.failurePolicy === 'deny' && !BLOCKING_HOOK_EVENTS.includes(definition.event)) {
    return 'hooks.observationOnly';
  }
  for (const values of [definition.toolNames, definition.executorRecordIds]) {
    if (values.length > 32 || new Set(values).size !== values.length ||
      values.some(value => !value || value.trim() !== value || value.length > 200)) {
      return 'hooks.invalidMatcher';
    }
  }
  const encoder = new TextEncoder();
  for (const action of definition.actions) {
    if (!Number.isInteger(action.timeoutMs) || action.timeoutMs < 1 || action.timeoutMs > 120000) {
      return 'hooks.invalidTimeout';
    }
    if (action.kind === 'model') {
      if (!action.modelKey || !action.prompt.trim() || encoder.encode(action.prompt).length > 32768) {
        return 'hooks.invalidModel';
      }
    } else {
      if (!action.capabilityId || !action.toolName) return 'hooks.chooseCapability';
      try {
        const value: unknown = JSON.parse(action.argumentsJson);
        if (!value || typeof value !== 'object' || Array.isArray(value) ||
          encoder.encode(action.argumentsJson).length > 32768) return 'hooks.invalidArguments';
      } catch { return 'hooks.invalidArguments'; }
    }
  }
  return null;
}

export function changeHookEvent(definition: HookDefinition, event: HookEvent): HookDefinition {
  return { ...definition, event,
    failurePolicy: BLOCKING_HOOK_EVENTS.includes(event) ? definition.failurePolicy : 'continue' };
}
