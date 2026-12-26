import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentTurnTimelineSurface } from './AgentTurnTimelineSurface';
import type { AgentTurnTimelineBlock } from './types';

describe('AgentTurnTimelineSurface promotion contract', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const labels = {
    groupLabel: () => 'Read',
    usedCount: (n: number) => `Used ${n}`,
    runningTitle: 'Running',
    failedTitle: 'Failed',
    approvalTitle: 'Approval',
  };
  const icons = { reading: 'R', files: 'F', command: 'C', activity: 'A' };

  it('keeps every original row hook and renders host content', () => {
    const blocks: AgentTurnTimelineBlock[] = [
      { kind: 'text', id: 't1', row: { kind: 'text', sequence: 1, lastSequence: 1, messageId: 'm1' } },
    ];
    act(() => root.render(
      <AgentTurnTimelineSurface blocks={blocks} ariaLabel="process" labels={labels} icons={icons}
        renderRow={row => <span data-row-content={row.sequence}>row-{row.sequence}</span>} />,
    ));
    const li = host.querySelector('li[data-pt-agent-ordered-reading-kind="text"]')!;
    expect(li.getAttribute('data-pt-agent-ordered-reading-sequence')).toBe('1');
    expect(li.getAttribute('data-pt-agent-message-anchor')).toBe('m1');
    expect(host.querySelector('[data-row-content="1"]')?.textContent).toBe('row-1');
  });

  it('collapses reading groups by default and toggles on head click', () => {
    const blocks: AgentTurnTimelineBlock[] = [{
      kind: 'group', id: 'reading-1', category: 'reading',
      rows: [{ kind: 'tool_call', sequence: 2, lastSequence: 2, callId: 'c1' }],
      counts: { tools: 1, activities: 0, succeeded: 1, running: 0, failed: 0, approval: 0 },
      forceExpanded: false, defaultCollapsed: true,
    }];
    act(() => root.render(
      <AgentTurnTimelineSurface blocks={blocks} ariaLabel="process" labels={labels} icons={icons}
        renderRow={row => <span>{row.kind}</span>} />,
    ));
    const group = host.querySelector('[data-pt-agent-turn-group="reading-1"]')!;
    expect(group.getAttribute('data-pt-agent-turn-group-open')).toBe('false');
    expect(group.classList.contains('is-collapsed')).toBe(true);
    const head = group.querySelector('button') as HTMLButtonElement;
    act(() => head.click());
    expect(group.getAttribute('data-pt-agent-turn-group-open')).toBe('true');
    expect(group.classList.contains('is-collapsed')).toBe(false);
    expect(host.querySelector('[data-pt-agent-ordered-reading-call="c1"]')).toBeTruthy();
  });

  it('forces failed groups open and exposes failure count', () => {
    const blocks: AgentTurnTimelineBlock[] = [{
      kind: 'group', id: 'command-3', category: 'command',
      rows: [{ kind: 'tool_result', sequence: 3, lastSequence: 3, callId: 'c3' }],
      counts: { tools: 1, activities: 0, succeeded: 0, running: 0, failed: 1, approval: 0 },
      forceExpanded: true, defaultCollapsed: false,
    }];
    act(() => root.render(
      <AgentTurnTimelineSurface blocks={blocks} ariaLabel="process" labels={labels} icons={icons}
        renderRow={() => <span>ok</span>} />,
    ));
    const group = host.querySelector('[data-pt-agent-turn-group="command-3"]')!;
    expect(group.getAttribute('data-pt-agent-turn-group-open')).toBe('true');
    expect(group.classList.contains('is-failed')).toBe(true);
    expect(group.querySelector('.ptc-att-group__stat.is-failed')?.textContent).toContain('1');
  });
});
