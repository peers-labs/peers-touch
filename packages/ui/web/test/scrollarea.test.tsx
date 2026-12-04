// @vitest-environment jsdom
import { act, createRef, startTransition, Suspense, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScrollArea } from '../src/layout';

describe('ScrollArea activity paint ownership', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  function render(content: ReactNode) {
    act(() => root.render(content));
    return container.querySelector<HTMLDivElement>('.pt-scrollarea')!;
  }

  function scroll(node: HTMLDivElement, top: number) {
    node.scrollTop = top;
    act(() => node.dispatchEvent(new Event('scroll')));
  }

  function wheel(node: HTMLDivElement) {
    act(() => node.dispatchEvent(new WheelEvent('wheel', { bubbles: true })));
  }

  it('hides at the idle deadline while a business transition is suspended', () => {
    let suspend: () => void;
    const pending = new Promise<void>(() => {});
    function Content({ blocked }: { blocked: boolean }) {
      if (blocked) throw pending;
      return <span>Original messages</span>;
    }
    function Conversation() {
      const [blocked, setBlocked] = useState(false);
      suspend = () => startTransition(() => setBlocked(true));
      return <Suspense fallback="Loading messages">
        <ScrollArea scrollbarVisibility="activity"><Content blocked={blocked} /></ScrollArea>
      </Suspense>;
    }
    const node = render(<Conversation />);
    wheel(node);
    scroll(node, 120);
    expect(node.dataset.scrollbarActive).toBe('true');
    act(() => suspend());
    expect(node.isConnected).toBe(true);
    expect(node.textContent).toBe('Original messages');
    // No act/React commit here: native chrome must hide independently of business work.
    vi.advanceTimersByTime(599);
    expect(node.dataset.scrollbarActive).toBe('true');
    vi.advanceTimersByTime(1);
    expect(node.dataset.scrollbarActive).toBe('false');
    expect(node.scrollTop).toBe(120);
  });

  it('ignores focus, hover, unmarked scrolling and input without actual scrolling', () => {
    const node = render(<ScrollArea scrollbarVisibility="activity">Messages</ScrollArea>);
    act(() => {
      node.focus();
      node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    scroll(node, 10);
    expect(node.dataset.scrollbarActive).toBe('false');
    wheel(node);
    expect(node.dataset.scrollbarActive).toBe('false');
    vi.advanceTimersByTime(601);
    scroll(node, 20);
    expect(node.dataset.scrollbarActive).toBe('false');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('extends the deadline from the last user scroll and preserves callbacks', () => {
    const onScroll = vi.fn();
    const onWheel = vi.fn();
    const node = render(<ScrollArea scrollbarVisibility="activity" onScroll={onScroll}
      onWheel={onWheel}>Messages</ScrollArea>);
    wheel(node);
    scroll(node, 100);
    vi.advanceTimersByTime(500);
    scroll(node, 200);
    vi.advanceTimersByTime(599);
    expect(node.dataset.scrollbarActive).toBe('true');
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(node.dataset.scrollbarActive).toBe('false');
    expect(onScroll).toHaveBeenCalledTimes(2);
    expect(onWheel).toHaveBeenCalledOnce();
  });

  it('keeps the viewport, forwarded refs and active paint across rerenders', () => {
    const ref = createRef<HTMLDivElement>();
    const view = (text: string) => <ScrollArea ref={ref} scrollbarVisibility="activity"
      maxHeight={400}>{text}</ScrollArea>;
    const node = render(view('First'));
    expect(ref.current).toBe(node);
    wheel(node);
    scroll(node, 80);
    render(view('Second'));
    expect(ref.current).toBe(node);
    expect(node.scrollTop).toBe(80);
    expect(node.dataset.scrollbarActive).toBe('true');
    const callbackRef = vi.fn();
    render(<ScrollArea ref={callbackRef} scrollbarVisibility="activity">Third</ScrollArea>);
    expect(ref.current).toBeNull();
    expect(callbackRef).toHaveBeenCalledWith(node);
    expect(node.dataset.scrollbarActive).toBe('true');
    vi.advanceTimersByTime(600);
    expect(node.dataset.scrollbarActive).toBe('false');
  });

  it('clears activity and the owned timer on mode change and unmount', () => {
    const view = (visibility: 'activity' | 'native') => (
      <ScrollArea scrollbarVisibility={visibility}>Messages</ScrollArea>
    );
    const node = render(view('activity'));
    wheel(node);
    scroll(node, 80);
    render(view('native'));
    expect(node.dataset.scrollbarActive).toBe('false');
    expect(vi.getTimerCount()).toBe(0);
    render(view('activity'));
    scroll(node, 90);
    expect(node.dataset.scrollbarActive).toBe('false');
    wheel(node);
    scroll(node, 100);
    expect(vi.getTimerCount()).toBe(1);
    render(null);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('accepts scroll keys only when the viewport itself owns keyboard focus', () => {
    const node = render(<ScrollArea scrollbarVisibility="activity"><input /></ScrollArea>);
    act(() => node.querySelector('input')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
    ));
    scroll(node, 50);
    expect(node.dataset.scrollbarActive).toBe('false');
    act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    scroll(node, 100);
    expect(node.dataset.scrollbarActive).toBe('true');
    vi.advanceTimersByTime(600);
    expect(node.dataset.scrollbarActive).toBe('false');
  });
});
