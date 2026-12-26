// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import type { ToolCallInfo } from '../../store/chat';
import { useAgentPermissionModeStore } from '../../store/agentPermissionMode';

const runtime = vi.hoisted(() => ({
  approve: vi.fn(async () => ({})),
  skip: vi.fn(async () => ({})),
  rejectWithReason: vi.fn(async () => ({})),
}));
const permissionApi = vi.hoisted(() => ({
  setMode: vi.fn(async () => ({ permissionMode: 'ACCEPT_EDITS' })),
}));
vi.mock('../../runtimes/toolRuntime', () => ({
  submitAgentToolDecision: runtime.approve,
  continueAgentWithoutTool: runtime.skip,
  rejectAgentToolWithReason: runtime.rejectWithReason,
  logToolDecisionFailure: vi.fn(),
}));
vi.mock('../../services/desktop_api', () => ({
  api: { agentWorkspaceSetPermissionMode: permissionApi.setMode },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

import { ToolInterventionBlock } from './ToolInterventionBlock';

let host: HTMLDivElement;
let root: Root;
const tool: ToolCallInfo = {
  id: 'call-1',
  name: 'local_file_write',
  status: 'approval_required',
  approvalId: 'ap-1',
  decisionId: 'd-1',
  decisionRevision: 1,
  args: JSON.stringify({ path: '/ws/src/a.ts', content: 'x', cwd: '/ws' }),
};

beforeEach(() => {
  vi.clearAllMocks();
  useAgentPermissionModeStore.getState().resetForTest();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function render(override: Partial<ToolCallInfo> = {}) {
  act(() => root.render(<UIProvider><ToolInterventionBlock tool={{ ...tool, ...override }} /></UIProvider>));
}

it('clicking row 1 submits a plain approval for the original tool id', async () => {
  render();
  const row = host.querySelector<HTMLElement>('[data-pt-intervention-choice="once"]')!;
  expect(row).toBeTruthy();
  await act(async () => row.click());
  expect(runtime.approve).toHaveBeenCalledExactlyOnceWith('call-1', true, undefined, undefined);
  expect(runtime.skip).not.toHaveBeenCalled();
});

it('digit 3 reveals reason and Enter submits a reasoned rejection via the reason API', async () => {
  render();
  const submitBtn = host.querySelector<HTMLElement>('[data-pt-intervention-submit]')!;
  submitBtn.focus();
  await act(async () => {
    submitBtn.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
  });
  const reason = host.querySelector<HTMLTextAreaElement>('[data-pt-intervention-reason]')!;
  expect(reason).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(reason, 'only edit src');
    reason.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    reason.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  expect(runtime.rejectWithReason).toHaveBeenCalledExactlyOnceWith('call-1', 'only edit src');
  expect(runtime.skip).not.toHaveBeenCalled();
  expect(runtime.approve).not.toHaveBeenCalled();
});

it('submitting reject without a reason keeps the plain continue-without-tool recovery', async () => {
  render();
  const submitBtn = host.querySelector<HTMLElement>('[data-pt-intervention-submit]')!;
  await act(async () => {
    submitBtn.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
  });
  expect(host.querySelector('[data-pt-intervention-reason]')).toBeTruthy();
  await act(async () => submitBtn.click());
  expect(runtime.skip).toHaveBeenCalledExactlyOnceWith('call-1');
  expect(runtime.rejectWithReason).not.toHaveBeenCalled();
  expect(runtime.approve).not.toHaveBeenCalled();
});

it('offers SESSION and folder WORKSPACE scopes for file calls and defaults to SESSION', async () => {
  render();
  const rememberRow = host.querySelector<HTMLElement>('[data-pt-intervention-choice="remember"]');
  expect(rememberRow).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-scope="SESSION"]')).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-scope="WORKSPACE"]')).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-choice="once"]')).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-choice="reject"]')).toBeTruthy();

  await act(async () => rememberRow!.click());
  expect(runtime.approve).toHaveBeenCalledExactlyOnceWith('call-1', true, undefined, 'SESSION');
});

it('withholds WORKSPACE scope for shell calls while keeping SESSION', async () => {
  render({
    name: 'local_shell_exec',
    args: JSON.stringify({ command: 'pnpm test', cwd: '/ws' }),
  });
  const rememberRow = host.querySelector<HTMLElement>('[data-pt-intervention-choice="remember"]');
  expect(rememberRow).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-scope="SESSION"]')).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-scope="WORKSPACE"]')).toBeNull();

  await act(async () => rememberRow!.click());
  expect(runtime.approve).toHaveBeenCalledExactlyOnceWith('call-1', true, undefined, 'SESSION');
});

function modeCombobox(): HTMLElement {
  const trigger = host.querySelector<HTMLElement>(
    '[role="combobox"][aria-label="chat.tool.intervention.modeLabel"]',
  );
  expect(trigger).toBeTruthy();
  return trigger!;
}

it('renders the shared store mode in the permission mode selector', () => {
  useAgentPermissionModeStore.setState({ mode: 'plan' });
  render();
  expect(modeCombobox().textContent).toContain('chat.tool.intervention.modePlan');
});

it('changing the mode in the bar persists through the shared store', async () => {
  render();
  await act(async () => modeCombobox().click());
  const option = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
    .find((element) => element.textContent?.includes('modeAcceptEdits'));
  expect(option).toBeTruthy();
  await act(async () => option!.click());
  await vi.waitFor(() =>
    expect(permissionApi.setMode).toHaveBeenCalledExactlyOnceWith('ACCEPT_EDITS'));
  expect(useAgentPermissionModeStore.getState().mode).toBe('acceptEdits');
});
