import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { AgentTopicRail, type AgentTopicRailProps, type AgentTopicRailRow, type CompareAgentTopicPlacement } from './AgentTopicRail';

const comparePlacement: CompareAgentTopicPlacement = (a, b) => {
  const placement = (value = '') => {
    const append = value.startsWith('append:');
    const rank = append ? value.slice(7) : value;
    if (/^\d+$/.test(rank) && Number.isSafeInteger(Number(rank))) {
      return { group: append ? 2 : 0, rank: Number(rank) };
    }
    return { group: 1, rank: 0 };
  };
  const first = placement(a.sortOrder), second = placement(b.sortOrder);
  return first.group - second.group || first.rank - second.rank
    || b.createdAt - a.createdAt || a.id.localeCompare(b.id);
};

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
function render(topics = rows, onDelete: (ids: readonly string[]) => void | Promise<void> = () => {},
                overrides: Partial<AgentTopicRailProps> = {}) {
  return act(async () => root.render(<UIProvider><AgentTopicRail topicCount={topics.length} topics={topics}
    selectedTopicId="a" collapsed={false} fullWidth t={key => key} onToggle={() => {}}
    onSelect={() => {}} onNewTopic={() => {}} onRename={() => {}} onPin={() => {}} onDelete={onDelete}
    comparePlacement={comparePlacement} {...overrides} /></UIProvider>));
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

describe('Compact Topic menu and toolbar affordances', () => {
  it('exposes only pin, rename and delete and never selects the menu row', async () => {
    const onPin = vi.fn(), onSelect = vi.fn();
    await render(rows, undefined, { onPin, onSelect });
    await click('agent.topic.menu.a');
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map(node => node.textContent)).toEqual([
      'agent.topic.pin', 'agent.topic.rename', 'agent.common.delete',
    ]);
    await act(async () => items[0]!.click());
    expect(onPin).toHaveBeenCalledExactlyOnceWith('a', true);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('keeps the prototype header order, title plus inline count and real actions', async () => {
    const onRetry = vi.fn(), onNewTopic = vi.fn();
    await render(rows, undefined, {
      fullWidth: false, errorLabel: 'Could not load topics', onRetry, onNewTopic,
    });
    const toolbar = host.querySelector('.pa-topics__toolbar')!;
    expect([...toolbar.querySelectorAll('[data-action-id]')].map(node =>
      node.getAttribute('data-action-id'))).toEqual([
      'agent.topic.create', 'agent.topic.batch-select', 'agent.topic.search-open',
    ]);
    const title = toolbar.querySelector('.pa-topics__title')!;
    expect(title).not.toBeNull();
    expect(title.textContent).toContain('agent.topic.title');
    expect(toolbar.querySelector('.pa-topics__count-inline')?.textContent).toBe(String(rows.length));
    expect(host.querySelector('[data-pt-agent-topic-list]')).not.toBeNull();
    expect(host.querySelector('[data-pt-topic-rail]')?.getAttribute('style')).toContain('238');
    await click('agent.topic.retry');
    await click('agent.topic.create');
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onNewTopic).toHaveBeenCalledOnce();
    expect(host.querySelector('[data-action-id="agent.topic.collapse"]')).not.toBeNull();
  });

  it('collapses the rail through the bottom dock toggle', async () => {
    const onToggle = vi.fn();
    await render(rows, undefined, { fullWidth: false, onToggle });
    await click('agent.topic.collapse');
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('searches the original titles and batch deletes only the filtered selection', async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    await render(rows, remove);
    await click('agent.topic.search-open');
    const input = host.querySelector<HTMLInputElement>('input[aria-label="agent.topic.search"]')!;
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'First');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(ids()).toEqual(['a']);
    await click('agent.topic.batch-select');
    await act(async () => host.querySelector<HTMLInputElement>('input[data-pt-topic-select-all]')!.click());
    await click('agent.topic.batch-delete');
    await click('agent.topic.delete.confirm');
    expect(remove).toHaveBeenCalledExactlyOnceWith(['a']);
  });

  it('keeps collapsed creation and count-bearing expansion and removes the embedded dock', async () => {
    const onNewTopic = vi.fn(), onToggle = vi.fn();
    await render(rows, undefined, { collapsed: true, fullWidth: false, onNewTopic, onToggle });
    expect(host.querySelector('[data-pt-topic-rail="collapsed"]')).not.toBeNull();
    expect(host.querySelector('[data-pt-topic-rail]')?.getAttribute('style')).toContain('48');
    await click('agent.topic.create');
    await click('agent.topic.expand');
    expect(onNewTopic).toHaveBeenCalledOnce();
    expect(onToggle).toHaveBeenCalledOnce();
    await render(rows, undefined, { collapsed: false, fullWidth: true });
    expect(host.querySelector('.ptc-agent-topic-rail--embedded')).not.toBeNull();
    expect(host.querySelector('[data-action-id="agent.topic.collapse"]')).toBeNull();
  });

  it('fills a flex-column body via --fill while retaining the inline collapse dock', async () => {
    await render(rows, undefined, { collapsed: false, fullWidth: false, fill: true });
    const rail = host.querySelector('.ptc-agent-topic-rail');
    expect(rail?.classList.contains('ptc-agent-topic-rail--fill')).toBe(true);
    expect(rail?.classList.contains('ptc-agent-topic-rail--embedded')).toBe(false);
    // The fixed 238px width contract is dropped so the owner --fill width wins.
    expect(rail?.getAttribute('style') ?? '').not.toContain('width: 238');
    // fill is not the Drawer contract: the expanded bottom collapse dock stays mounted.
    expect(host.querySelector('[data-action-id="agent.topic.collapse"]')).not.toBeNull();
  });
});
