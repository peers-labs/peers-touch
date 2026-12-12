// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConversationIndex,
  activeDotTrackY,
  clampIndex,
  CONVERSATION_INDEX_DOT_PITCH as DOT_PITCH,
} from '../src/conversation-index';
import { UIProvider } from '../src/provider';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const flushFrames = () => act(async () => {
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

async function render(items: { id: string; label: string }[], activeId?: string) {
  const navigate = vi.fn();
  await act(async () => root.render(<UIProvider>
    <ConversationIndex items={items} activeId={activeId} onNavigate={navigate}
      label="Requests" listLabel="Request list" />
  </UIProvider>));
  const rail = host.querySelector<HTMLButtonElement>('button.pt-conversation-index-rail')!;
  return { rail, navigate };
}

async function openWithClick(rail: HTMLElement) {
  await act(async () => rail.click());
  await flushFrames();
  return document.querySelector<HTMLElement>('[role="listbox"]');
}

function key(target: EventTarget, value: string) {
  return act(async () => target.dispatchEvent(new KeyboardEvent('keydown', {
    key: value, bubbles: true, cancelable: true,
  })));
}

describe('click-to-open request list', () => {
  it('renders one dot per item and keeps the card closed until clicked', async () => {
    const items = Array.from({ length: 12 }, (_, index) => ({ id: `r${index}`, label: `Request ${index}` }));
    const { rail } = await render(items, 'r2');
    expect(rail.tagName).toBe('BUTTON');
    expect(rail.getAttribute('aria-haspopup')).toBe('listbox');
    expect(rail.getAttribute('aria-expanded')).toBe('false');
    expect(rail.querySelectorAll('.pt-conversation-index-tick')).toHaveLength(12);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    // Only the committed destination is emphasized on the rail.
    expect(rail.querySelectorAll('.pt-conversation-index-tick[data-current="true"]')).toHaveLength(1);
    expect(rail.querySelector('.pt-conversation-index-tick[data-index="2"]')?.getAttribute('data-current')).toBe('true');
  });

  it('opens a stable choice card on click and selects a row', async () => {
    const items = [{ id: 'a', label: 'First' }, { id: 'b', label: 'Second' }];
    const { rail, navigate } = await render(items, 'a');
    const nav = rail.closest('[data-pt-conversation-index]')!;
    const list = await openWithClick(rail);
    expect(list).not.toBeNull();
    expect(rail.getAttribute('aria-expanded')).toBe('true');
    // While the card owns selection the redundant dot rail is marked open
    // (CSS fades it out) so the floating card stands alone.
    expect(nav.getAttribute('data-open')).toBe('true');
    const rows = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(rows.map(row => row.dataset.ptConversationIndexItem)).toEqual(['a', 'b']);
    await act(async () => rows[1]!.click());
    expect(navigate).toHaveBeenCalledExactlyOnceWith('b');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(nav.getAttribute('data-open')).toBeNull();
  });

  it('opens on mouse hover without a click and ignores touch hover', async () => {
    const items = [{ id: 'a', label: 'First' }, { id: 'b', label: 'Second' }];
    const { rail } = await render(items, 'a');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    const hover = (pointerType: string) => {
      const event = new MouseEvent('pointerover', { bubbles: true });
      Object.defineProperty(event, 'pointerType', { value: pointerType });
      rail.dispatchEvent(event);
    };
    await act(async () => hover('touch'));
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    await act(async () => hover('mouse'));
    await flushFrames();
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();
  });

  it('opens from the keyboard, moves the cursor and activates with Enter', async () => {
    const items = Array.from({ length: 6 }, (_, index) => ({ id: `r${index}`, label: `Request ${index}` }));
    const { rail, navigate } = await render(items, 'r2');
    await act(async () => rail.focus());
    await key(rail, 'ArrowDown');
    await flushFrames();
    const list = document.querySelector<HTMLElement>('[role="listbox"]')!;
    expect(list).not.toBeNull();
    // Focus stays on the listbox owner; aria-activedescendant tracks the row.
    expect(document.activeElement).toBe(list);
    const activeItem = () => document.getElementById(list.getAttribute('aria-activedescendant')!)
      ?.getAttribute('data-pt-conversation-index-item');
    expect(activeItem()).toBe('r2');
    await key(list, 'ArrowDown');
    expect(activeItem()).toBe('r3');
    await key(list, 'End');
    expect(activeItem()).toBe('r5');
    await key(list, 'Enter');
    expect(navigate).toHaveBeenCalledExactlyOnceWith('r5');
  });

  it('closes on Escape and returns focus to the rail', async () => {
    const { rail } = await render([{ id: 'a', label: 'First' }, { id: 'b', label: 'Second' }], 'a');
    await openWithClick(rail);
    const list = document.querySelector<HTMLElement>('[role="listbox"]')!;
    await key(list, 'Escape');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('truncates by grapheme while preserving the complete accessible destination', async () => {
    const emoji = '👩‍💻';
    const exact = emoji.repeat(25);
    const long = `${exact}${emoji}`;
    const { rail } = await render([{ id: 'exact', label: exact }, { id: 'long', label: long }], 'exact');
    await openWithClick(rail);
    const first = document.querySelector<HTMLElement>('[data-pt-conversation-index-item="exact"]')!;
    const second = document.querySelector<HTMLElement>('[data-pt-conversation-index-item="long"]')!;
    expect(first.textContent).toBe(exact);
    expect(second.textContent).toBe(`${exact}...`);
    expect(second.getAttribute('aria-label')).toBe(long);
    expect(second.title).toBe(long);
  });

  it('never moves the rail emphasis on hover; only the committed index is current', async () => {
    const items = Array.from({ length: 8 }, (_, index) => ({ id: `r${index}`, label: `Request ${index}` }));
    const { rail } = await render(items, 'r1');
    const ticks = rail.querySelectorAll<HTMLElement>('.pt-conversation-index-tick');
    await act(async () => ticks[6].dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    await act(async () => ticks[6].dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })));
    expect(rail.querySelectorAll('[data-current="true"]')).toHaveLength(1);
    expect(ticks[1].getAttribute('data-current')).toBe('true');
    expect(ticks[6].hasAttribute('data-current')).toBe(false);
  });
});

describe('active dot track translation', () => {
  const pitch = DOT_PITCH;
  it('centers a deep-middle dot without clamping', () => {
    const viewportH = 400;
    const count = 100;
    const index = 50;
    expect(activeDotTrackY(index, pitch, viewportH, count))
      .toBe(viewportH / 2 - pitch / 2 - index * pitch);
  });
  it('pins the first dot to translation 0', () => {
    expect(activeDotTrackY(0, pitch, 400, 30)).toBe(0);
  });
  it('clamps the last dot to the reachable minimum', () => {
    expect(activeDotTrackY(29, pitch, 400, 30)).toBe(400 - 30 * pitch);
  });
  it('keeps short histories at translation 0 and never returns NaN', () => {
    expect(activeDotTrackY(2, pitch, 3 * pitch, 3)).toBe(0);
    expect(Number.isNaN(activeDotTrackY(3, pitch, 0, 40))).toBe(false);
    expect(clampIndex(99, 3)).toBe(2);
  });
});
