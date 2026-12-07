import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { ToolCallSurface } from './ToolCallSurface';
import type { ToolCallSurfaceProps } from './tool-call.types';

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
let props: ToolCallSurfaceProps;
function render() {
  act(() => root.render(<UIProvider><ToolCallSurface {...props} /></UIProvider>));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  host = document.createElement('div'); document.body.appendChild(host);
  root = createRoot(host);
  props = {
    model: {
      id: 'original-call', name: 'original-method', title: 'Original method',
      status: 'approval_required', statusLabel: 'Needs approval', statusTone: 'warning',
      approvalContext: 'Original permission context <script>literal</script>',
      technicalDetailsLabel: 'Technical details', contextLabel: 'Before approval', expiresLabel: 'Expires',
      technicalRows: [{ label: 'Decision', value: 'original-approval · r9007199254740993' }],
    },
    open: true, locked: true, onOpenChange: vi.fn(),
    content: <div data-original-reader>Original retained result</div>,
    actions: [
      { kind: 'approve', label: 'Approve', activate: vi.fn() },
      { kind: 'continue-without-tool', label: 'Skip and continue', activate: vi.fn() },
    ],
  };
});
afterEach(() => {
  act(() => root.unmount()); host.remove(); vi.unstubAllGlobals();
});

it('shows the original context as literal text and keeps technical identity behind one disclosure', async () => {
  render();
  expect(host.querySelector('[data-pt-agent-tool-approval-context]')?.textContent)
    .toContain(props.model.approvalContext);
  expect(host.querySelector('script')).toBeNull();
  expect(host.textContent).not.toContain('9007199254740993');
  await act(async () => host.querySelector<HTMLButtonElement>('[data-pt-agent-tool-governance-toggle]')!.click());
  expect(host.textContent).toContain('9007199254740993');
});

it('keeps unavailable and pending decisions readable and refuses their activation', async () => {
  props.actions = props.actions!.map(action => ({
    ...action, disabledReason: action.kind === 'approve' ? 'Original executor is unavailable' : 'Submitting',
    busy: action.kind !== 'approve',
  }));
  render();
  for (const action of props.actions) {
    const button = host.querySelector<HTMLButtonElement>(`[data-action-id="tool.${action.kind}.original-call"]`)!;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.title).toBe(action.disabledReason);
    await act(async () => button.click());
    expect(action.activate).not.toHaveBeenCalled();
  }
});

it('dispatches only the selected original action and retains context and result after settlement', async () => {
  render();
  await act(async () => host.querySelector<HTMLButtonElement>('[data-pt-agent-tool-recovery="continue-without-tool"]')!.click());
  expect(props.actions![0].activate).not.toHaveBeenCalled();
  expect(props.actions![1].activate).toHaveBeenCalledTimes(1);
  props = { ...props, model: { ...props.model, status: 'denied', statusLabel: 'Not executed' }, actions: [] };
  render();
  expect(host.querySelector('[data-pt-agent-tool-decision]')).toBeNull();
  expect(host.textContent).toContain(props.model.approvalContext);
  expect(host.querySelector('[data-original-reader]')?.textContent).toBe('Original retained result');
});
