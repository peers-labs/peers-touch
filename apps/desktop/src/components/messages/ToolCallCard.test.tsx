// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import type { ToolCallInfo } from '../../store/chat';

const fixture = vi.hoisted(() => ({
  approve: vi.fn(async () => {}), skip: vi.fn(async () => {}),
  reconnect: vi.fn(async () => {}), requestAgain: vi.fn(async () => {}),
  snapshot: {},
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('../../runtimes/toolRuntime', () => ({
  toolRuntime: { subscribe: () => () => {}, getProjection: () => undefined,
    getSnapshot: () => fixture.snapshot },
  resolveToolCallProjection: (source: ToolCallInfo) => source,
  submitAgentToolDecision: fixture.approve, continueAgentWithoutTool: fixture.skip,
  reconnectAgentToolExecutor: fixture.reconnect,
  logToolDecisionFailure: vi.fn(), logToolRecoveryFailure: vi.fn(),
}));
vi.mock('../../store/agentCapabilities', () => ({
  useAgentCapabilityStore: (selector: (state: { manifests: unknown[] }) => unknown) =>
    selector({ manifests: [] }),
}));
vi.mock('./TurnArtifactBar', () => ({ TurnArtifactBar: () => null }));

import { ToolCallItem, ToolCallsBlock } from './ToolCallCard';

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
let tool: ToolCallInfo;
function render(group = false) {
  act(() => root.render(<UIProvider>{group
    ? <ToolCallsBlock toolCalls={[tool]} turnId="original-turn" onRequestAgain={fixture.requestAgain} />
    : <ToolCallItem tool={tool} groupOpen single turnId="original-turn" onRequestAgain={fixture.requestAgain} />}
  </UIProvider>));
}
async function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button).not.toBeNull();
  await act(async () => button!.click());
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  host = document.createElement('div'); document.body.appendChild(host);
  root = createRoot(host);
  tool = {
    id: 'original-call', name: 'original-method', status: 'approval_required', pending: true,
    approvalId: 'original-approval', decisionId: 'original-decision', decisionRevision: 3,
    approvalContext: 'Original native permission explanation',
    manifestId: 'original-capability', manifestVersion: '2', targetDeviceId: 'original-device',
  };
});
afterEach(() => {
  act(() => root.unmount()); host.remove(); vi.unstubAllGlobals();
});

it('exposes the persisted decision and forwards only its original tool identity', async () => {
  render(true);
  expect(host.querySelector('[data-pt-agent-tool-approval-context]')?.textContent)
    .toContain(tool.approvalContext);
  await click('[data-pt-agent-tool-decision="approve"]');
  expect(fixture.approve).toHaveBeenCalledExactlyOnceWith('original-call', true);
  expect(fixture.skip).not.toHaveBeenCalled();
});

it('keeps pending controls and blocks a duplicate decision', async () => {
  let release!: () => void;
  fixture.approve.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  render();
  await click('[data-pt-agent-tool-decision="approve"]');
  expect(host.querySelector('[data-pt-agent-tool-decision="approve"]')?.getAttribute('aria-busy')).toBe('true');
  await click('[data-pt-agent-tool-decision="approve"]');
  expect(fixture.approve).toHaveBeenCalledTimes(1);
  await act(async () => release());
});

it('uses the original explicit skip command', async () => {
  render(); await click('[data-pt-agent-tool-recovery="continue-without-tool"]');
  expect(fixture.skip).toHaveBeenCalledExactlyOnceWith('original-call');
  expect(fixture.approve).not.toHaveBeenCalled();
});

it('keeps unavailable execution disabled with its reason and offers original reconnect', async () => {
  tool.error = 'agent.errors.executorUnavailable';
  render();
  const approve = host.querySelector<HTMLButtonElement>('[data-pt-agent-tool-decision="approve"]')!;
  expect(approve.getAttribute('aria-disabled')).toBe('true');
  expect(approve.title).toBe('agent.errors.executorUnavailable');
  await click('[data-pt-agent-tool-decision="approve"]');
  expect(fixture.approve).not.toHaveBeenCalled();
  await click('[data-pt-agent-tool-recovery="reconnect-executor"]');
  expect(fixture.reconnect).toHaveBeenCalledExactlyOnceWith('original-call');
});

it('offers a new request for an expired approval and never resubmits the old decision', async () => {
  tool = { ...tool, status: 'expired', pending: false, error: 'agent.errors.toolApprovalExpired' };
  render(); await click('[data-pt-agent-tool-recovery="request-again"]');
  expect(fixture.requestAgain).toHaveBeenCalledOnce();
  expect(fixture.approve).not.toHaveBeenCalled();
  expect(host.querySelector('[data-pt-agent-tool-decision]')).toBeNull();
  expect(host.textContent).toContain(tool.approvalContext);
});

it('keeps unknown receipts and governance readable without an automatic retry', async () => {
  tool = { ...tool, status: 'unknown_side_effect', pending: false, error: 'agent.errors.toolUnknownSideEffect' };
  render();
  expect(host.querySelector('[data-pt-agent-tool-receipt]')?.getAttribute('data-pt-agent-tool-receipt'))
    .toBe('original-call');
  expect(host.querySelector('[data-pt-agent-tool-recovery]')).toBeNull();
  await click('[data-pt-agent-tool-governance-toggle]');
  expect(host.textContent).toContain('original-capability @ 2');
  expect(host.textContent).toContain('original-device');
  expect(host.textContent).toContain('original-decision · r3');
});
