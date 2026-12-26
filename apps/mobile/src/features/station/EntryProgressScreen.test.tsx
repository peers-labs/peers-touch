// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRevealAfterDelay } from './EntryProgressScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness({ delayMs, enabled }: { delayMs: number; enabled: boolean }) {
  const revealed = useRevealAfterDelay(delayMs, enabled);
  return <div data-revealed={revealed ? 'true' : 'false'}>{revealed ? 'shown' : 'hidden'}</div>;
}

describe('useRevealAfterDelay', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it('keeps transient progress hidden until the threshold elapses', () => {
    act(() => root.render(<Harness delayMs={200} enabled />));
    expect(container.querySelector('[data-revealed]')?.getAttribute('data-revealed')).toBe('false');

    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(container.querySelector('[data-revealed]')?.getAttribute('data-revealed')).toBe('false');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container.querySelector('[data-revealed]')?.getAttribute('data-revealed')).toBe('true');
  });

  it('reveals immediately when the delay is disabled (e.g. failure state)', () => {
    act(() => root.render(<Harness delayMs={200} enabled={false} />));
    expect(container.querySelector('[data-revealed]')?.getAttribute('data-revealed')).toBe('true');
  });
});
