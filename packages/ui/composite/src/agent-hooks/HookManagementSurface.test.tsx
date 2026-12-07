import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { HookManagementSurface } from './HookManagementSurface';
import { HOOK_LOCALES } from './locales';
import type { HookManagementActions, HookManagementView } from './types';

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;
let view: HookManagementView;
let actions: HookManagementActions;
const t = (key: string) => HOOK_LOCALES.en[key] ?? key;
function mount() {
  act(() => root.render(<UIProvider><HookManagementSurface view={view} actions={actions} t={t} /></UIProvider>));
}
async function click(id: string) {
  const button = document.querySelector<HTMLButtonElement>(`[data-action-id="${id}"]`);
  expect(button).not.toBeNull();
  await act(async () => button!.click());
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  container = document.createElement('div'); document.body.appendChild(container);
  root = createRoot(container);
  actions = { save: vi.fn(async () => {}), remove: vi.fn(async () => {}),
    select: vi.fn(async () => {}), decide: vi.fn(async () => {}) };
  view = {
    rules: [{ id: 'original-rule', version: '7', editable: true, definition: {
      name: 'Original rule', enabled: true, event: 'PreToolUse', toolNames: [],
      taskAttributes: {}, executorRecordIds: [], actions: [{
        kind: 'command', capabilityId: 'original-capability', toolName: 'original-method',
        argumentsJson: '{"path":"original"}', modelKey: '', prompt: '', timeoutMs: 1000,
      }], order: 0, failurePolicy: 'continue', global: false, required: false,
    } }],
    agents: [], executors: [], models: [], runs: [], loading: false,
    capabilities: [{ capabilityId: 'original-capability', toolName: 'original-method',
      label: 'Original method', kinds: ['command'] }],
  };
});
afterEach(() => {
  act(() => root.unmount()); container.remove(); document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

it('retains the original draft and refuses save after a concurrent rule revision', async () => {
  mount(); await click('hooks.edit.original-rule');
  view = { ...view, rules: view.rules.map(rule => ({ ...rule, version: '8',
    definition: { ...rule.definition, name: 'Concurrent rule' } })) };
  mount();
  expect(document.querySelector('[data-pt-hook-editor] input')?.getAttribute('value')).toBe('Original rule');
  expect(document.querySelector('[data-action-id="hooks.editor.save"]')?.getAttribute('aria-disabled')).toBe('true');
  await click('hooks.editor.save');
  expect(actions.save).not.toHaveBeenCalled();
  expect(document.querySelector('[data-pt-hook-editor]')).not.toBeNull();
});

it('keeps the editor and original input after a failed command without declaring success', async () => {
  actions.save = vi.fn(async () => { throw new Error('Original Station command rejected'); });
  mount(); await click('hooks.edit.original-rule'); await click('hooks.editor.save');
  expect(actions.save).toHaveBeenCalledWith('original-rule', '7', view.rules[0].definition);
  expect(document.querySelector('[data-pt-hook-editor]')).not.toBeNull();
  expect(document.querySelector('[data-pt-hook-editor] input')?.getAttribute('value')).toBe('Original rule');
  expect(document.body.textContent).toContain('Original Station command rejected');
  expect(document.querySelector('.pt-dialog-footer .ptc-agent-hooks-editor-status')?.textContent)
    .toContain('Original Station command rejected');
});

it('does not acquire a second approval for an ended Hook whose ToolCall is still waiting', async () => {
  view = { ...view, runs: [{ id: 'ended-session', hookId: 'original-rule', hookVersion: '7',
    event: 'SessionStart', status: 'failed', conversationId: 'original-conversation',
    sessionId: 'original-session', turnId: '', executionLocation: 'station', startedAt: '',
    toolCall: { id: 'original-call', name: 'original-method', arguments: '{}', status: 'waiting_approval',
      approvalId: 'original-approval', decisionRevision: '4', executionOwner: 'station' },
  }] };
  mount();
  const runs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    .find(button => button.textContent === 'Runs');
  await act(async () => runs!.click());
  expect(document.querySelector('[data-action-id="hooks.approve.ended-session"]')).toBeNull();
  expect(document.querySelector('[data-action-id="hooks.reject.ended-session"]')).toBeNull();
  expect(actions.decide).not.toHaveBeenCalled();
});

it('does not present an empty result when initial loading or reading fails', () => {
  view = { ...view, rules: [], runs: [], loading: true };
  mount();
  expect(container.textContent).toContain('Loading rules');
  expect(container.textContent).not.toContain('No rules yet');
  view = { ...view, loading: false, error: 'Original read failed' };
  mount();
  expect(container.textContent).toContain('Original read failed');
  expect(container.textContent).not.toContain('No rules yet');
  view = { ...view, error: undefined };
  mount();
  expect(container.textContent).toContain('No rules yet');
  expect(container.textContent).not.toContain('No items');
});
