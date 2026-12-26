import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentAttributionSurface, AgentAttributionUnavailable } from './AgentAttributionSurface';

describe('AgentAttributionSurface promotion contract', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

  const labels = { sources: 'Sources', details: 'Details', pinned: 'Pinned' };
  const chips = [{
    key: 'skill', kindKey: 'skill', iconId: 'sparkles' as const, label: 'Skill',
    ariaLabel: 'Skill included', actionId: 'attribution-kind.skill', count: 1, outcome: 'included' as const,
  }];
  const details = [{
    key: 'a1', kindKey: 'skill', iconId: 'sparkles' as const, name: 'weather',
    reasonLabel: 'Included', outcomeKey: 'included' as const, outcomeLabel: 'Included', tone: 'success' as const,
  }];

  it('emits the stable attribution hooks and expands details', () => {
    act(() => root.render(
      <AgentAttributionSurface turnId="t1" attemptId="a1" chips={chips} details={details} labels={labels} />,
    ));
    const rootEl = host.querySelector('[data-turn-attribution]')!;
    expect(rootEl.getAttribute('data-turn-attribution-turn-id')).toBe('t1');
    expect(rootEl.getAttribute('data-turn-attribution-attempt-id')).toBe('a1');
    const chip = host.querySelector('[data-attribution-kind="skill"]')!;
    expect(chip.getAttribute('data-attribution-count')).toBe('1');
    expect(chip.getAttribute('data-attribution-outcome')).toBe('included');
    expect(host.querySelector('[data-attribution-detail-kind="skill"]')).toBeNull();
    act(() => (chip as HTMLButtonElement).click());
    const row = host.querySelector('[data-attribution-detail-kind="skill"]')!;
    expect(row.getAttribute('data-attribution-detail-outcome')).toBe('included');
    expect(row.textContent).toContain('weather');
  });

  it('renders the unavailable marker with its state hook', () => {
    act(() => root.render(<AgentAttributionUnavailable label="Unavailable" />));
    const el = host.querySelector('[data-turn-attribution-state="unavailable"]')!;
    expect(el.textContent).toContain('Unavailable');
  });
});
