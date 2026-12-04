// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Text } from '../src/data';
import { ToolCallView } from '../../../prototypes/shared/ui-system/agent/conversation/ToolCallView';

describe('Text motion keeps real values and releases animations', () => {
  let container: HTMLDivElement;
  let root: Root;
  let reduced: boolean;
  let media: MediaQueryList;
  let animate: ReturnType<typeof vi.fn>;
  let previousAnimate: PropertyDescriptor | undefined;
  const cancellations: ReturnType<typeof vi.fn>[] = [];

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    reduced = false;
    cancellations.length = 0;
    const events = new EventTarget();
    media = Object.assign(events, { media: '(prefers-reduced-motion: reduce)' }) as MediaQueryList;
    Object.defineProperty(media, 'matches', { get: () => reduced });
    vi.stubGlobal('matchMedia', () => media);
    animate = vi.fn(() => {
      const cancel = vi.fn();
      cancellations.push(cancel);
      return { cancel };
    });
    previousAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    if (previousAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', previousAnimate);
    else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    vi.unstubAllGlobals();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  function value(text: string, transition: 'none' | 'value' = 'value') {
    act(() => root.render(<Text transition={transition}>{text}</Text>));
  }

  it('mounts history and duplicate receipts statically, then reveals the exact new value', () => {
    value('+31');
    value('+31');
    expect(animate).not.toHaveBeenCalled();
    value('+32');
    expect(container.textContent).toBe('+32');
    expect(animate).toHaveBeenCalledTimes(1);
    value('+32');
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it('cancels previous motion on replacement, opt-out and unmount', () => {
    value('');
    value('+31');
    value('+32');
    expect(cancellations[0]).toHaveBeenCalledOnce();
    value('+32', 'none');
    expect(cancellations[1]).toHaveBeenCalledOnce();
    value('+63');
    act(() => root.render(null));
    expect(cancellations[2]).toHaveBeenCalledOnce();
  });

  it('honors reduced motion both before a receipt and while an animation is active', () => {
    value('');
    reduced = true;
    value('+31');
    expect(container.textContent).toBe('+31');
    expect(animate).not.toHaveBeenCalled();
    reduced = false;
    value('+32');
    reduced = true;
    media.dispatchEvent(new Event('change'));
    expect(cancellations[0]).toHaveBeenCalledOnce();
  });

  it('retains the live file title when its actual change counts arrive', () => {
    const openLocation = vi.fn();
    const tool = {
      id: 'file-call', kind: 'file-write' as const, title: 'local_file_edit',
      path: 'src/main.rs', diffBefore: 'old\n', diffAfter: 'new\n',
    };
    act(() => root.render(<ToolCallView tool={{ ...tool, status: 'running' }} onOpenLocation={openLocation} />));
    const title = container.querySelector('.pa-tool__head');
    expect(container.querySelector('[data-pt-tool-diff-stats]')?.textContent).toBe('');
    act(() => root.render(<ToolCallView tool={{ ...tool, status: 'completed' }} onOpenLocation={openLocation} />));
    expect(container.querySelector('.pa-tool__head')).toBe(title);
    expect(container.querySelector('[data-pt-tool-diff-stats]')?.textContent).toBe('+1−1');
    expect(animate).toHaveBeenCalledTimes(2);
    act(() => container.querySelector<HTMLButtonElement>('.pt-collapsible-title-action')!.click());
    expect(openLocation).toHaveBeenCalledExactlyOnceWith('src/main.rs');
    expect(container.querySelector('.pt-collapsible-trigger')?.getAttribute('aria-expanded')).toBe('false');
  });
});
