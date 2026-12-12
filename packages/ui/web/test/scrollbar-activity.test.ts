// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installGlobalScrollbarActivity, SCROLL_ACTIVE_ATTRIBUTE } from '../src/scrollbar-activity';

describe('global scrollbar activity', () => {
  let host: HTMLDivElement;
  let destroy: (() => void) | undefined;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    destroy?.();
    host.remove();
    vi.useRealTimers();
  });

  function makeScrollable() {
    const el = document.createElement('div');
    Object.defineProperties(el, {
      clientHeight: { value: 100, configurable: true },
      scrollHeight: { value: 400, configurable: true },
      clientWidth: { value: 200, configurable: true },
      scrollWidth: { value: 200, configurable: true },
    });
    host.appendChild(el);
    return el;
  }

  it('marks a scrolling host active and clears it after the idle delay', async () => {
    destroy = installGlobalScrollbarActivity({ idleDelay: 20 }).destroy;
    const el = makeScrollable();

    el.dispatchEvent(new Event('scroll'));
    expect(el.getAttribute(SCROLL_ACTIVE_ATTRIBUTE)).toBe('true');

    await new Promise(resolve => setTimeout(resolve, 40));
    expect(el.hasAttribute(SCROLL_ACTIVE_ATTRIBUTE)).toBe(false);
  });

  it('keeps the host active while a gutter drag is held and hides after release', async () => {
    destroy = installGlobalScrollbarActivity({ idleDelay: 20 }).destroy;
    const el = makeScrollable();

    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 5, clientY: 50 }));
    expect(el.getAttribute(SCROLL_ACTIVE_ATTRIBUTE)).toBe('true');

    await new Promise(resolve => setTimeout(resolve, 40));
    // The drag set keeps the paint alive past the idle timer.
    expect(el.getAttribute(SCROLL_ACTIVE_ATTRIBUTE)).toBe('true');

    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(el.hasAttribute(SCROLL_ACTIVE_ATTRIBUTE)).toBe(false);
  });

  it('does not mark non-scrollable content on pointer press', () => {
    destroy = installGlobalScrollbarActivity({ idleDelay: 20 }).destroy;
    const el = document.createElement('div');
    host.appendChild(el);
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 1, clientY: 1 }));
    expect(el.hasAttribute(SCROLL_ACTIVE_ATTRIBUTE)).toBe(false);
  });
});
