import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { AgentTopicRail, type AgentTopicRailRow } from './AgentTopicRail';

const rows: AgentTopicRailRow[] = [
  { id: 'b', title: 'Second', sortOrder: '1', createdAt: '2026-12-07' },
  { id: 'a', title: 'First', sortOrder: '0', createdAt: '2026-01-01' },
  { id: 'inherited', title: 'Inherited', createdAt: '2026-12-07' },
  { id: 'p', title: 'Pinned', pinned: true, sortOrder: '0', createdAt: '2026-12-07' },
  { id: 'append', title: 'Appended', sortOrder: 'append:1000', createdAt: '2026-12-07' },
];
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const ids = () => [...host.querySelectorAll('[data-pt-agent-topic-row]')].map(node => node.getAttribute('data-pt-agent-topic-row'));
const click = async (id: string) => {
  const node = document.querySelector<HTMLElement>(`[data-action-id="${id}"]`);
  expect(node, id).not.toBeNull();
  await act(async () => node!.click());
};
function render(topics = rows, onDelete: (ids: readonly string[]) => void | Promise<void> = () => {}) {
  return act(async () => root.render(<UIProvider><AgentTopicRail topicCount={topics.length} topics={topics}
    selectedTopicId="a" collapsed={false} fullWidth t={key => key} onToggle={() => {}}
    onSelect={() => {}} onNewTopic={() => {}} onRename={() => {}} onPin={() => {}} onDelete={onDelete} /></UIProvider>));
}
describe('Original complete Conversation order at the shared Desktop rail', () => {
  it('keeps saved order across date boundaries and keeps append after inherited rows', async () => {
    await render();
    expect(ids()).toEqual(['p', 'a', 'b', 'inherited', 'append']);
    await render(rows.map(row => ({ ...row, updatedAt: '2099-01-01' })));
    expect(ids()).toEqual(['p', 'a', 'b', 'inherited', 'append']);
  });
  it('retains the rest of the order after an archived row disappears and returns', async () => {
    await render(rows.filter(row => row.id !== 'b'));
    expect(ids()).toEqual(['p', 'a', 'inherited', 'append']);
    await render();
    expect(ids()).toEqual(['p', 'a', 'b', 'inherited', 'append']);
  });
  it('keeps delete confirmation and selection on failure, then clears the old error on retry', async () => {
    const remove = vi.fn().mockRejectedValueOnce(new Error('original version changed')).mockResolvedValue(undefined);
    await render(rows, remove);
    await click('agent.topic.batch-select');
    const checkbox = host.querySelector<HTMLInputElement>('input[data-pt-agent-topic-row="a"]');
    expect(checkbox).not.toBeNull();
    await act(async () => checkbox!.click());
    await click('agent.topic.batch-delete');
    await click('agent.topic.delete.confirm');
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('original version changed');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await click('agent.topic.delete.confirm');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(remove).toHaveBeenNthCalledWith(1, ['a']);
    expect(remove).toHaveBeenNthCalledWith(2, ['a']);
  });
});
