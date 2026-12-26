// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResizablePanel } from '../src/advanced-layout';

describe('unified ResizeHandle / ResizablePanel', () => {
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

  function render(content: ReactNode) {
    act(() => root.render(content));
  }

  function handle(): HTMLElement {
    const node = container.querySelector('[role="separator"]');
    expect(node).not.toBeNull();
    return node as HTMLElement;
  }

  function key(key: string) {
    act(() => handle().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  }

  it('exposes separator ARIA with current size and orientation', () => {
    render(<ResizablePanel label="resize rail" size={300} minimum={200} maximum={500}>body</ResizablePanel>);
    const node = handle();
    expect(node.getAttribute('aria-orientation')).toBe('vertical');
    expect(node.getAttribute('aria-valuenow')).toBe('300');
    expect(node.getAttribute('aria-valuemin')).toBe('200');
    expect(node.getAttribute('aria-valuemax')).toBe('500');
    expect(node.getAttribute('data-resize-handle')).toBe('true');
    expect(node.className).toContain('pt-resize-handle');
  });

  it('maps keyboard arrows / Home / End to clamped size commits', () => {
    const onSizeChange = vi.fn();
    render(<ResizablePanel label="r" size={300} minimum={200} maximum={500} onSizeChange={onSizeChange}>b</ResizablePanel>);
    key('ArrowRight');
    expect(onSizeChange).toHaveBeenLastCalledWith(310);
    key('ArrowLeft');
    expect(onSizeChange).toHaveBeenLastCalledWith(290);
    key('Home');
    expect(onSizeChange).toHaveBeenLastCalledWith(200);
    key('End');
    expect(onSizeChange).toHaveBeenLastCalledWith(500);
  });

  it('resets to defaultSize on double click', () => {
    const onSizeChange = vi.fn();
    render(<ResizablePanel label="r" size={420} defaultSize={320} minimum={200} maximum={500} onSizeChange={onSizeChange}>b</ResizablePanel>);
    act(() => handle().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(onSizeChange).toHaveBeenLastCalledWith(320);
  });
});
