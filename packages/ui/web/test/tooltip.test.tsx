// @vitest-environment jsdom
import { act, createRef, type ContextType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog, Popover, Tooltip } from '../src/overlays';
import { OverlayContext } from '../src/provider';

describe('Tooltip accessible description', () => {
  let container: HTMLDivElement;
  let portal: HTMLDivElement;
  let root: Root;
  let host: NonNullable<ContextType<typeof OverlayContext>>;

  beforeEach(() => {
    container = document.createElement('div');
    portal = document.createElement('div');
    document.body.append(container, portal);
    root = createRoot(container);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    host = {
      element: portal,
      register: () => () => {},
      isTop: () => true,
      restoreFocus: () => {},
      focusOrigin: () => null,
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    portal.remove();
    vi.unstubAllGlobals();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  function render(content: ReactNode) {
    act(() => root.render(<OverlayContext.Provider value={host}>{content}</OverlayContext.Provider>));
  }

  it('cycles modal focus through visible controls and skips inert or covered content', () => {
    const rects = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue(
      [new DOMRect(0, 0, 30, 30)] as unknown as DOMRectList,
    );
    try {
      render(<Dialog open title="Modal" onDismiss={vi.fn()}>
        <div style={{ visibility: 'hidden' }}><button>Covered</button></div>
        <div inert><button>Inert</button></div>
        <button>First</button><button>Last</button>
      </Dialog>);
      const close = portal.querySelector<HTMLButtonElement>('[data-action-id="dialog.close"]')!;
      const first = [...portal.querySelectorAll('button')].find(button => button.textContent === 'First')!;
      const last = [...portal.querySelectorAll('button')].find(button => button.textContent === 'Last')!;
      act(() => close.focus());
      const press = (shiftKey = false) => act(() => document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true }),
      ));
      press();
      expect(document.activeElement).toBe(first);
      press();
      expect(document.activeElement).toBe(last);
      press();
      expect(document.activeElement).toBe(close);
      press(true);
      expect(document.activeElement).toBe(last);
    } finally {
      rects.mockRestore();
    }
  });

  it('associates the visible tooltip with the focused control and preserves its original description', () => {
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    render(
      <Tooltip label="Find within this federation">
        <button ref={ref} aria-describedby="scope-help" onClick={onClick}>Federation</button>
      </Tooltip>,
    );
    const button = container.querySelector('button')!;
    expect(ref.current).toBe(button);
    expect(button.getAttribute('aria-describedby')).toBe('scope-help');
    act(() => button.focus());
    const tooltip = portal.querySelector('[role="tooltip"]')!;
    expect(tooltip.id).not.toBe('');
    expect(button.getAttribute('aria-describedby')?.split(' ')).toEqual(['scope-help', tooltip.id]);
    expect(document.getElementById(tooltip.id)?.textContent).toBe('Find within this federation');
    act(() => button.click());
    expect(onClick).toHaveBeenCalledOnce();
    act(() => button.blur());
    expect(portal.querySelector('[role="tooltip"]')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBe('scope-help');
  });

  it('keeps controlled tooltips distinct and removes closed references', () => {
    const view = (open: boolean) => <>
      <Tooltip label="First help" open={open}><button>First</button></Tooltip>
      <Tooltip label="Second help" open><button>Second</button></Tooltip>
    </>;
    render(view(true));
    const [first, second] = [...container.querySelectorAll('button')];
    const firstId = first.getAttribute('aria-describedby')!;
    const secondId = second.getAttribute('aria-describedby')!;
    expect(firstId).not.toBe(secondId);
    expect(document.getElementById(firstId)?.textContent).toBe('First help');
    expect(document.getElementById(secondId)?.textContent).toBe('Second help');
    render(view(false));
    expect(first.hasAttribute('aria-describedby')).toBe(false);
    expect(document.getElementById(firstId)).toBeNull();
    expect(second.getAttribute('aria-describedby')).toBe(secondId);
  });

  it('renders a protruding caret wrapper when arrow is enabled', () => {
    render(
      <Tooltip label="Source detail" arrow placement="left" arrowOffset={18}>
        <button>Source</button>
      </Tooltip>,
    );
    act(() => container.querySelector('button')!.focus());
    const anchor = portal.querySelector('.pt-overlay-anchor');
    const arrow = portal.querySelector('.pt-overlay-arrow') as HTMLElement | null;
    expect(anchor).not.toBeNull();
    expect(arrow).not.toBeNull();
    expect(arrow?.getAttribute('data-placement')).toBe('left');
    // Explicit along-edge offset is applied (top for a left/right caret).
    expect(arrow?.style.top).toBe('18px');
  });

  it('preserves nested Popover activation and the forwarded Tooltip anchor', () => {
    const ref = createRef<HTMLSpanElement>();
    render(
      <Popover content={<span>Options</span>}>
        <Tooltip ref={ref} label="Open options"><button>Open</button></Tooltip>
      </Popover>,
    );
    const button = container.querySelector('button')!;
    expect(ref.current).toBe(button.parentElement);
    act(() => button.click());
    expect(portal.querySelector('.pt-popover')?.textContent).toBe('Options');
  });

  it('restores the declared Popover destination instead of overriding it with the trigger', () => {
    const input = createRef<HTMLInputElement>();
    const focus = vi.fn((target: HTMLElement | (() => HTMLElement | null)) => {
      (typeof target === 'function' ? target() : target)?.focus();
    });
    host.restoreFocus = focus;
    render(<>
      <input ref={input} aria-label="Search" />
      <Popover returnFocus={() => input.current} content={<span>Search scope</span>}>
        <button>Information</button>
      </Popover>
    </>);
    act(() => container.querySelector('button')!.click());
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(portal.querySelector('.pt-popover')).toBeNull();
    expect(document.activeElement).toBe(input.current);
    expect(focus).toHaveBeenCalled();
  });
});

describe('Tooltip rail hover-card placement', () => {
  let container: HTMLDivElement;
  let portal: HTMLDivElement;
  let root: Root;
  let host: NonNullable<ContextType<typeof OverlayContext>>;
  let rectSpy: ReturnType<typeof vi.spyOn>;
  let offsetWidthGetter: PropertyDescriptor | undefined;
  let offsetHeightGetter: PropertyDescriptor | undefined;
  let clientWidthGetter: PropertyDescriptor | undefined;
  let clientHeightGetter: PropertyDescriptor | undefined;

  beforeEach(() => {
    container = document.createElement('div');
    portal = document.createElement('div');
    document.body.append(container, portal);
    root = createRoot(container);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    host = {
      element: portal,
      register: () => () => {},
      isTop: () => true,
      restoreFocus: () => {},
      focusOrigin: () => null,
    };
    rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    offsetWidthGetter = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    offsetHeightGetter = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    clientWidthGetter = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    clientHeightGetter = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('pt-tooltip') ? 252 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('pt-tooltip') ? 120 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('rail-clip') ? 238 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('rail-clip') ? 675 : 0;
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    portal.remove();
    rectSpy.mockRestore();
    if (offsetWidthGetter) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offsetWidthGetter);
    if (offsetHeightGetter) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeightGetter);
    if (clientWidthGetter) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthGetter);
    if (clientHeightGetter) Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientHeightGetter);
    vi.unstubAllGlobals();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  function renderCard(anchorTop: number, escapeClip: boolean, crossAlign: 'start' | 'end' | 'auto') {
    const row = { left: 60, right: 298, top: anchorTop, bottom: anchorTop + 40, width: 238, height: 40 };
    const clipRect = { left: 60, right: 298, top: 85, bottom: 760, width: 238, height: 675 };
    rectSpy.mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('pa-task-row-trigger')) return new DOMRect(row.left, row.top, row.width, row.height);
      if (this.classList.contains('rail-clip')) return new DOMRect(clipRect.left, clipRect.top, clipRect.width, clipRect.height);
      return new DOMRect(0, 0, 0, 0);
    });
    act(() => root.render(
      <OverlayContext.Provider value={host}>
        <div className="rail-clip" style={{ overflowX: 'hidden', overflowY: 'hidden', padding: 0 }}>
          <Tooltip
            open
            className="pa-task-row-trigger"
            placement="right"
            gap={10}
            crossAlign={crossAlign}
            escapeClip={escapeClip}
            label={<span>card</span>}
            contentClassName="pa-task-hovercard"
          >
            <button>row</button>
          </Tooltip>
        </div>
      </OverlayContext.Provider>,
    ));
    return portal.querySelector<HTMLElement>('[role="tooltip"]')!;
  }

  it('clamps inside the rail clip frame by default and overlaps the trigger', () => {
    const tooltip = renderCard(120, false, 'start');
    expect(parseFloat(tooltip.style.left)).toBe(70);
  });

  it('escapes the rail clip frame and sits to the right of the row', () => {
    const tooltip = renderCard(120, true, 'start');
    expect(parseFloat(tooltip.style.left)).toBe(308);
    expect(parseFloat(tooltip.style.top)).toBe(120);
  });

  it('bottom-aligns with the row when the card would overflow below', () => {
    const tooltip = renderCard(700, true, 'auto');
    // Row bottom 740 - card height 120 = 620 (start alignment 700 overflows).
    expect(parseFloat(tooltip.style.top)).toBe(620);
  });
});
