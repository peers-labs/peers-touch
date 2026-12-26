// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThinkingView } from '../src/thinking-view';

describe('ThinkingView promotion parity', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  function render(props: Parameters<typeof ThinkingView>[0]) {
    act(() => root.render(<ThinkingView {...props} />));
    return container;
  }

  it('shows spinner label and only the latest reasoning line while live', () => {
    const node = render({
      thinking: 'first thought\nsecond thought\nthird latest',
      done: false,
      liveLabel: 'Thinking',
      thinkingLabel: 'Thought process',
    });
    const live = node.querySelector('[data-pt-thinking="live"]')!;
    expect(live).toBeTruthy();
    expect(node.querySelector('[data-pt-thinking-latest]')?.textContent).toBe('third latest');
    expect(node.querySelector('.pt-thinking__label-text')?.textContent).toBe('Thinking');
    expect(node.querySelector('.pt-thinking__full')).toBeNull();
  });

  it('collapses completed reasoning to one disclosure and expands on click', () => {
    const node = render({
      thinking: 'full reasoning trace',
      done: true,
      liveLabel: 'Thinking',
      thinkingLabel: 'Thought process',
    });
    expect(node.querySelector('[data-pt-thinking="closed"]')).toBeTruthy();
    expect(node.querySelector('[data-pt-thinking-full]')).toBeNull();
    const toggle = node.querySelector('[data-pt-thinking-toggle]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    act(() => toggle.click());
    expect(node.querySelector('[data-pt-thinking="open"]')).toBeTruthy();
    expect(node.querySelector('[data-pt-thinking-full]')?.textContent).toBe('full reasoning trace');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });
});
