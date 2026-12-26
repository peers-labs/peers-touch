// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContentReel } from '../src/content-reel';
import type { ContentReelBlock } from '../src/content-reel';

const blocks: ContentReelBlock[] = [
  { id: 't1', kind: 'narration', body: '先读取页面', streaming: true },
  { id: 'tool1', kind: 'step', status: 'running', title: 'browser_navigate', body: '打开中' },
];

describe('ContentReel', () => {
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

  function render(props: Parameters<typeof ContentReel>[0]) {
    act(() => root.render(<ContentReel {...props} />));
    return container;
  }

  it('renders narration and step blocks while live', () => {
    const node = render({ blocks, live: true });
    expect(node.querySelector('[data-pt-content-reel]')).toBeTruthy();
    expect(node.querySelector('[data-pt-reel-block="narration"]')?.textContent).toContain('先读取页面');
    expect(node.querySelector('.pt-reel-step__title')?.textContent).toBe('browser_navigate');
    expect(node.querySelector('[data-pt-reel-body]')).toBeTruthy();
  });

  it('collapses to the one-line summary once live settles when collapseOnDone', () => {
    const node = render({ blocks, live: true, collapseOnDone: true, summary: '已思考 1 步 · 用时 2s' });
    expect(node.querySelector('[data-pt-reel-body]')).toBeTruthy();
    act(() => root.render(<ContentReel blocks={blocks} live={false} collapseOnDone summary="已思考 1 步 · 用时 2s" />));
    // The body stays mounted for the grid-track height animation, but the
    // expand track is collapsed and removed from the a11y tree.
    const expand = node.querySelector('[data-pt-reel-expand]');
    expect(expand?.classList.contains('is-collapsed')).toBe(true);
    expect(expand?.hasAttribute('inert')).toBe(true);
    expect(node.textContent).toContain('已思考 1 步 · 用时 2s');
    // Expand restores the track (and the body remains present throughout).
    act(() => {
      node.querySelector<HTMLButtonElement>('[data-pt-reel-collapse]')?.click();
    });
    expect(node.querySelector('[data-pt-reel-expand]')?.classList.contains('is-collapsed')).toBe(false);
    expect(node.querySelector('[data-pt-reel-body]')).toBeTruthy();
  });

  it('does not auto-collapse without collapseOnDone', () => {
    const node = render({ blocks, live: false });
    expect(node.querySelector('[data-pt-reel-body]')).toBeTruthy();
  });

  it('lets hosts override block rendering for rich cards', () => {
    const node = render({
      blocks,
      live: false,
      renderBlock: b => <div data-rich={b.id}>RICH:{b.id}</div>,
    });
    expect(node.querySelector('[data-rich="tool1"]')?.textContent).toBe('RICH:tool1');
    expect(node.querySelector('.pt-reel-step__title')).toBeNull();
  });
});
