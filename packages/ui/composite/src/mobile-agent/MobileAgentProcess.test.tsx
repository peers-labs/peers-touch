import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { MobileAgentProcess, MobileAgentProcessDetail } from './MobileAgentProcess';
import type { MobileAgentProcessRecord } from './mobile-agent.types';
import { mobileAgentProcessMarkdown, mobileAgentProcessPath } from './mobile-agent-process';

vi.mock('shiki', () => ({ bundledLanguages: {}, codeToTokens: async () => ({ tokens: [] }) }));
let root: ReturnType<typeof createRoot>, container: HTMLDivElement;
const records: MobileAgentProcessRecord[] = [
  { id: 'failed', kind: 'shell', title: '第一次验证', status: 'failed', command: 'test first',
    exitCode: 1, durationMs: 0, lines: [{ id: 'line', stream: 'stderr', text: 'failed' }] },
  { id: 'retry', kind: 'shell', title: '重试验证', status: 'running', command: 'test retry', lines: [] },
  { id: 'file', kind: 'file-write', title: '更新文件', status: 'complete', path: 'a.md', before: 'old\n', after: 'new\n' },
];
const select = vi.fn();
const t = (key: string) => key;
const mount = (entries = records) => act(() => root.render(<UIProvider><MobileAgentProcess records={entries} sample t={t} onSelect={select} /></UIProvider>));
const detail = (entry: MobileAgentProcessRecord) => act(() => root.render(<UIProvider><MobileAgentProcessDetail entry={entry} t={t} onSelect={select} /></UIProvider>));
const open = (id: string) => act(() => container.querySelector<HTMLButtonElement>(`[data-process-id="${id}"] button`)!.click());
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  select.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
it('interleaves public narrative and operation entrances without mounting inline tool bodies', () => {
  mount([{ id: 'note', kind: 'note', title: '公开进度', text: '先验证，再修正。', status: 'complete' }, ...records]);
  expect([...container.querySelectorAll('[data-process-id]')].map(node => node.getAttribute('data-process-id'))).toEqual(['note', 'failed', 'retry', 'file']);
  expect(container.querySelectorAll('.ptc-mobile-agent-process-detail')).toHaveLength(0);
  expect(container.querySelector('[data-process-id="note"] button')).toBeNull();
  expect(container.textContent).toContain('先验证，再修正。');
  const trigger = container.querySelector('[data-process-id="failed"] button')!;
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
  open('failed');
  expect(select).toHaveBeenCalledWith(records[0], trigger);
  expect(container.querySelectorAll('.ptc-mobile-agent-process-detail')).toHaveLength(0);
  expect(container.textContent).not.toContain('test first');
  detail(records[0]);
  expect(container.textContent).toContain('mobile.agent.ui.process.exitCode 1');
  expect(container.textContent).toContain('0 ms');
});
it('keeps settled records in plain flow and only wraps live turns in the follow reel', () => {
  mount();
  expect(container.querySelector('[data-pt-reel-viewport]')).toBeNull();
  act(() => root.render(<UIProvider><MobileAgentProcess records={records} live t={t} onSelect={select} /></UIProvider>));
  const reel = container.querySelector('[data-pt-reel-viewport]');
  expect(reel).toBeTruthy();
  expect(reel?.classList.contains('ptc-mobile-agent-process-reel')).toBe(true);
  // The reel is only a scroll shell: ordered rows and operation triggers survive.
  expect([...container.querySelectorAll('[data-process-id]')].map(node => node.getAttribute('data-process-id'))).toEqual(['failed', 'retry', 'file']);
  expect(container.querySelector('[data-process-id="failed"] button')).toBeTruthy();
});

it('does not infer an exit code or duration from missing output and distinguishes pending execution', () => {
  detail(records[1]);
  const body = container.querySelector('[data-process-detail-id="retry"]')!;
  expect(body.textContent).toContain('进行中');
  expect(body.textContent).toContain('mobile.agent.ui.process.emptyOutput');
  expect(body.textContent).not.toContain('退出码');
  expect(body.textContent).not.toContain('0 秒');
});
it('resolves children only within their original ordered parent and retains parent navigation', () => {
  const parent: MobileAgentProcessRecord = { id: 'parent', kind: 'tool', name: 'delegate_task',
    title: '受限子任务', status: 'complete', children: records };
  expect(mobileAgentProcessPath([parent], 'failed')).toEqual([parent, records[0]]);
  expect(mobileAgentProcessPath([parent], 'missing')).toEqual([]);
  detail(parent);
  expect(container.textContent).toContain('mobile.agent.ui.process.noResult');
  expect(container.querySelectorAll('[data-process-detail-id]')).toHaveLength(1);
  open('file');
  expect(select.mock.calls[0][0]).toEqual(records[2]);
  detail(records[2]);
  expect(container.querySelectorAll('[data-process-detail-id]')).toHaveLength(1);
  expect(container.querySelector('[data-process-detail-id="parent"]')).toBeNull();
});
it('distinguishes empty snapshots, missing snapshots and unknown execution without inferring success', () => {
  detail({ id: 'empty', kind: 'file-read', title: '空文件', path: 'empty.md', status: 'complete', content: '' });
  expect(container.textContent).toContain('mobile.agent.ui.process.fileSnapshot');
  expect(container.textContent).not.toContain('mobile.agent.ui.process.noFileSnapshot');
  detail({ id: 'missing', kind: 'file-read', title: '缺少快照', path: 'missing.md', status: 'complete' });
  expect(container.textContent).toContain('mobile.agent.ui.process.noFileSnapshot');
  detail({ id: 'unknown', kind: 'shell', title: '未取得执行结果', command: 'pwd', status: 'failed',
    lines: [], truncation: '输出尚未取得。' });
  expect(container.textContent).toContain('mobile.agent.ui.process.statusUnknown');
  expect(container.textContent).toContain('输出尚未取得。');
  expect(container.textContent).not.toContain('退出码');
});
it('exports embedded backticks safely and includes child invocations in their own order', () => {
  const text = mobileAgentProcessMarkdown([{ id: 'parent', kind: 'tool', name: 'delegate_task',
    title: '受限子任务', status: 'complete', result: '```sh\npwd\n```',
    children: [{ ...records[0], title: '子任务验证' }, { ...records[2], title: '子任务文件' }] }]);
  expect(text).toContain('````text');
  expect(text.indexOf('子任务验证')).toBeLessThan(text.indexOf('子任务文件'));
  expect(text).toContain('退出码：1');
});
