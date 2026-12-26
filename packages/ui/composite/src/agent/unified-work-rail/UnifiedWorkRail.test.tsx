// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import {
  UnifiedAgentWorkRail,
  UnifiedManageBar,
  UnifiedWorkRow,
  getInlineProgress,
  groupUnifiedWorkItemsByAgent,
  type UnifiedAgentNode,
  type UnifiedWorkItem,
} from './index';

const t = (key: string) => key;

function item(over: Partial<UnifiedWorkItem> = {}): UnifiedWorkItem {
  return {
    key: 'task:1', kind: 'task', id: '1', title: 'Water plants',
    agentId: 'a1', agent: { id: 'a1', name: 'Peer' },
    done: false, tone: 'active', rank: 2, time: 100, ...over,
  };
}

function agent(over: Partial<UnifiedAgentNode> = {}): UnifiedAgentNode {
  return { id: 'a1', name: 'Peer', ...over };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function render(node: React.ReactNode) {
  act(() => root.render(<UIProvider>{node}</UIProvider>));
}

describe('groupUnifiedWorkItemsByAgent', () => {
  it('preserves agent order and buckets items', () => {
    const groups = groupUnifiedWorkItemsByAgent(
      [agent({ id: 'a' }), agent({ id: 'b' })],
      [item({ key: 'task:1', agentId: 'b' }), item({ key: 'task:2', agentId: 'a' })],
    );
    expect(groups.map(g => g.agent.id)).toEqual(['a', 'b']);
    expect(groups[0].items.map(i => i.key)).toEqual(['task:2']);
    expect(groups[1].items.map(i => i.key)).toEqual(['task:1']);
  });
});

describe('UnifiedWorkRow', () => {
  it('renders the title and stable hook and opens on click', () => {
    const onOpen = vi.fn();
    render(<UnifiedWorkRow item={item()} t={t} onOpen={onOpen} />);
    const row = host.querySelector('[data-pt-work-item="task:1"]');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain('Water plants');
    act(() => (row as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('shows a checkbox and routes clicks to selection in manage mode', () => {
    const onToggleSelect = vi.fn();
    render(<UnifiedWorkRow item={item()} t={t} manage selected={false} onToggleSelect={onToggleSelect} />);
    expect(host.querySelector('[data-pt-work-check="task:1"]')).not.toBeNull();
    const row = host.querySelector('[data-pt-work-item="task:1"]') as HTMLElement;
    act(() => row.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onToggleSelect).toHaveBeenCalledWith('task:1');
  });
});

describe('getInlineProgress', () => {
  it('hides the strip for finished/completed rows', () => {
    expect(getInlineProgress(item({ done: true, progress: 100 }))).toBeNull();
    expect(getInlineProgress(item({ kind: 'topic', executionState: 'completed', progress: 100 }))).toBeNull();
  });

  it('uses a determinate ratio for a running topic with steps', () => {
    const p = getInlineProgress(item({
      kind: 'topic', latestRunning: true, executionState: 'running',
      stepCount: 4, completedSteps: 2, progress: 50,
    }));
    expect(p).toMatchObject({ state: 'running', percent: 50, stepDone: 2, stepTotal: 4 });
  });

  it('falls back to an indeterminate strip while running without a ratio', () => {
    expect(getInlineProgress(item({ kind: 'topic', executionState: 'running' })))
      .toMatchObject({ state: 'running', percent: undefined });
  });

  it('derives partial progress from durable steps when idle', () => {
    expect(getInlineProgress(item({
      kind: 'topic', executionState: 'idle', stepCount: 4, completedSteps: 1,
    }))).toMatchObject({ state: 'partial', percent: 25 });
  });

  it('surfaces failed progress but stays quiet for a bare failed state', () => {
    expect(getInlineProgress(item({ kind: 'topic', executionState: 'failed', progress: 40 }))?.state)
      .toBe('failed');
    expect(getInlineProgress(item({ kind: 'topic', executionState: 'failed' }))).toBeNull();
  });
});

describe('UnifiedWorkRow inline progress', () => {
  it('renders a progressbar with step fraction for a running delegated topic', () => {
    render(<UnifiedWorkRow item={item({
      key: 'topic:7', kind: 'topic', id: 't7', title: 'Delegated child',
      latestRunning: true, executionState: 'running', stepCount: 3, completedSteps: 1, progress: 33,
    })} t={t} />);
    const bar = host.querySelector('[data-pt-work-inline-progress="topic:7"]');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute('data-state')).toBe('running');
    expect(bar?.getAttribute('aria-valuenow')).toBe('33');
    expect(host.querySelector('[data-pt-work-steps="topic:7"]')?.textContent)
      .toContain('agent.workItem.stepsProgress');
  });

  it('does not render a strip for a plain idle row', () => {
    render(<UnifiedWorkRow item={item()} t={t} />);
    expect(host.querySelector('[data-pt-work-inline-progress="task:1"]')).toBeNull();
  });
});

describe('UnifiedManageBar', () => {
  it('reports count and fires archive/delete', () => {
    const onArchive = vi.fn();
    const onDelete = vi.fn();
    render(<UnifiedManageBar count={2} t={t} onArchive={onArchive} onDelete={onDelete} />);
    expect(host.querySelector('[data-pt-manage-bar]')?.textContent).toContain('agent.manage.selected');
    const buttons = Array.from(host.querySelectorAll('button'));
    const archive = buttons.find(b => b.getAttribute('data-action-id') === 'agent.manage.archive');
    const del = buttons.find(b => b.getAttribute('data-action-id') === 'agent.manage.delete');
    expect(archive && del).toBeTruthy();
    act(() => archive!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    act(() => del!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onArchive).toHaveBeenCalled();
    expect(onDelete).toHaveBeenCalled();
  });
});

describe('UnifiedAgentWorkRail', () => {
  it('renders ordered roots/children and withholds pin for the system peer', () => {
    const onTogglePin = vi.fn();
    render((
      <UnifiedAgentWorkRail
        t={t}
        agents={[agent({ id: 'peer', name: '小派', systemOwned: true }), agent({ id: 'r1', name: 'reviewer' })]}
        items={[item({ key: 'topic:1', kind: 'topic', id: 't1', agentId: 'peer' })]}
        onTogglePin={onTogglePin}
      />
    ));
    const roots = Array.from(host.querySelectorAll('[data-pt-agent-node]'));
    expect(roots.map(n => n.querySelector('.pa-agent-node__name')?.textContent)).toEqual(['小派', 'reviewer']);
    expect(host.querySelector('[data-pt-agent-pin="peer"]')).toBeNull();
    expect(host.querySelector('[data-pt-agent-pin="r1"]')).not.toBeNull();
    expect(host.querySelector('[data-pt-work-item="topic:1"]')).not.toBeNull();
  });
});
