// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import type { ToolCallInfo } from '../../store/chat';

const fixture = vi.hoisted(() => ({ open: vi.fn(), animate: vi.fn() }));
vi.mock('../../runtimes/toolRuntime', () => ({
  toolRuntime: { subscribe: () => () => {}, getProjection: () => undefined },
  resolveToolCallProjection: (tool: ToolCallInfo) => tool,
}));
vi.mock('../../services/workbenchLocations', () => ({
  openToolFileLocation: fixture.open,
}));
vi.mock('../../store/agentCapabilities', () => ({
  useAgentCapabilityStore: (select: (state: object) => unknown) => select({ manifests: [] }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('./TurnArtifactBar', () => ({ TurnArtifactBar: () => null }));
import { ToolCallItem } from './ToolCallCard';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let previousAnimate: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  fixture.animate.mockReturnValue({ cancel: vi.fn() });
  previousAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: fixture.animate });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  if (previousAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', previousAnimate);
  else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  vi.unstubAllGlobals();
});

async function render(tool: ToolCallInfo, motionActive = true) {
  await act(() => root.render(<UIProvider><ToolCallItem tool={tool} motionActive={motionActive} /></UIProvider>));
}

it('keeps the live file receipt title and animates its actual counts before opening the exact location', async () => {
  const tool = {
    id: 'original-edit', name: 'local_file_edit', status: 'pending', pending: true,
    args: JSON.stringify({ path: 'src/main.rs', old_string: 'old\n', new_string: 'new\n' }),
  } as ToolCallInfo;
  await render(tool);
  const title = host.querySelector('.sc-tool-item__heading');
  const count = host.querySelector('[data-pt-tool-diff-stats]');
  expect(count?.textContent).toBe('');
  await render({
    ...tool, pending: false, status: 'success',
    result: JSON.stringify({ callId: tool.id, toolName: tool.name, output: {
      path: 'src/main.rs', diff_stats: { added: 1, deleted: 1 },
    } }),
  }, false);
  expect(host.querySelector('.sc-tool-item__heading')).toBe(title);
  expect(host.querySelector('[data-pt-tool-diff-stats]')).toBe(count);
  expect(count?.textContent).toBe('+1−1');
  expect(fixture.animate).toHaveBeenCalledTimes(2);
  await act(() => host.querySelector<HTMLButtonElement>('.pt-collapsible-title-action')!.click());
  expect(fixture.open).toHaveBeenCalledExactlyOnceWith('original-edit', 'src/main.rs');
});

it('discloses unresolved and multiple applied files, while a locked receipt cannot act', async () => {
  const tool = {
    id: 'original-patch', name: 'local_file_patch', status: 'pending', pending: true,
    args: JSON.stringify({ files: [{ path: 'a.rs' }, { path: 'b.rs' }] }),
  } as ToolCallInfo;
  await render(tool);
  const title = host.querySelector<HTMLButtonElement>('.pt-collapsible-title-action')!;
  await act(() => title.click());
  expect(host.querySelector('.pt-collapsible-trigger')?.getAttribute('aria-expanded')).toBe('true');
  expect(fixture.open).not.toHaveBeenCalled();
  await render({
    ...tool, status: 'success', pending: false,
    result: JSON.stringify({ output: { files: ['a.rs', 'b.rs'].map(path => ({
      path, status: 'applied', diff_stats: { added: 1, deleted: 0 },
    })) } }),
  });
  await act(() => title.click());
  expect(host.querySelector('.pt-collapsible-trigger')?.getAttribute('aria-expanded')).toBe('false');
  expect(fixture.open).not.toHaveBeenCalled();
  await render({ ...tool, pending: false, status: 'unknown_side_effect' });
  expect(title.getAttribute('aria-disabled')).toBe('true');
  await act(() => title.click());
  expect(host.querySelector('.pt-collapsible-trigger')?.getAttribute('aria-expanded')).toBe('true');
  expect(fixture.open).not.toHaveBeenCalled();
});
