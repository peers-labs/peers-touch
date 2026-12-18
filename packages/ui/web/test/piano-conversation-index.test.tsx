// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationIndex } from '../src/conversation-index';
import {
  PianoConversationRail,
  pianoRailMetrics,
  pianoTrackY,
  PIANO_THICK,
  PIANO_GAP_MIN,
  PIANO_GAP_MAX,
  PIANO_IDLE_CURRENT_W,
  PIANO_IDLE_W,
} from '../src/piano-conversation-index';
import { UIProvider } from '../src/provider';

let host: HTMLDivElement;
let root: Root;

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

const items = Array.from({ length: 8 }, (_, index) => ({
  id: `r${index}`,
  label: `Request ${index}`,
  description: index % 2 === 0 ? `Detail for request ${index}` : undefined,
}));

async function renderPiano(props: Partial<ComponentProps<typeof PianoConversationRail>> = {}) {
  const onNavigate = vi.fn();
  await act(async () => root.render(
    <UIProvider>
      <PianoConversationRail
        items={items}
        activeId="r2"
        onNavigate={onNavigate}
        label="Requests"
        {...props}
      />
    </UIProvider>,
  ));
  const rail = host.querySelector<HTMLElement>('.pt-conversation-index-rail.pt-piano-rail')!;
  return { rail, onNavigate };
}

function pointerEnter(element: Element, pointerType = 'mouse') {
  const event = new MouseEvent('pointerover', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  return act(async () => element.dispatchEvent(event));
}

function keyEvent(target: EventTarget, key: string) {
  return act(async () => target.dispatchEvent(new KeyboardEvent('keydown', {
    key, bubbles: true, cancelable: true,
  })));
}

describe('piano rail geometry', () => {
  it('clamps the clear gap to [4, 7] and derives pitch from thickness', () => {
    // Sparse: the fit gap would exceed the maximum.
    const sparse = pianoRailMetrics(3, 400);
    expect(sparse.gap).toBe(PIANO_GAP_MAX);
    expect(sparse.pitch).toBe(PIANO_THICK + PIANO_GAP_MAX);
    // Dense: the fit gap would go negative.
    const dense = pianoRailMetrics(100, 400);
    expect(dense.gap).toBe(PIANO_GAP_MIN);
    expect(dense.pitch).toBe(PIANO_THICK + PIANO_GAP_MIN);
    // Mid density lands strictly inside the allowed seam range.
    const mid = pianoRailMetrics(30, 400);
    expect(mid.gap).toBeGreaterThan(PIANO_GAP_MIN);
    expect(mid.gap).toBeLessThan(PIANO_GAP_MAX);
    expect(mid.pitch).toBe(PIANO_THICK + mid.gap);
    expect(mid.trackHeight).toBe(30 * PIANO_THICK + 29 * mid.gap);
  });

  it('centre-packs a track that fits the viewport', () => {
    const metrics = pianoRailMetrics(3, 400);
    expect(metrics.trackHeight).toBe(20);
    expect(pianoTrackY(0, metrics, 400)).toBe((400 - 20) / 2);
    // Any index stays centre-packed while the whole pack fits.
    expect(pianoTrackY(2, metrics, 400)).toBe(190);
  });

  it('follows the active index for overflowing tracks and clamps the range', () => {
    const metrics = pianoRailMetrics(100, 400);
    expect(metrics.trackHeight).toBe(596);
    // Deep middle: centre the active dash without clamping.
    expect(pianoTrackY(50, metrics, 400)).toBe(-101);
    // First dash pins to 0.
    expect(pianoTrackY(0, metrics, 400)).toBe(0);
    // Last dash clamps to H - trackHeight.
    expect(pianoTrackY(99, metrics, 400)).toBe(400 - metrics.trackHeight);
  });

  it('never returns NaN for degenerate input', () => {
    const metrics = pianoRailMetrics(0, 0);
    expect(metrics.trackHeight).toBe(0);
    expect(Number.isNaN(pianoTrackY(0, metrics, 0))).toBe(false);
    expect(pianoTrackY(3, pianoRailMetrics(4, 0), 0)).toBeLessThanOrEqual(0);
  });
});

describe('piano rail rendering and contract', () => {
  it('renders one dash per item and binds the active target attribute', async () => {
    const { rail } = await renderPiano();
    expect(rail.tagName).toBe('DIV');
    expect(rail.getAttribute('role')).toBe('slider');
    expect(rail.getAttribute('aria-valuemin')).toBe('0');
    expect(rail.getAttribute('aria-valuemax')).toBe(String(items.length - 1));
    expect(rail.getAttribute('aria-valuenow')).toBe('2');
    expect(rail.getAttribute('data-pt-conversation-index-target')).toBe('r2');
    const keys = rail.querySelectorAll('.pt-piano-key');
    expect(keys).toHaveLength(items.length);
    expect(rail.querySelectorAll('.pt-piano-key[data-current="true"]')).toHaveLength(1);
    expect(keys[2]!.getAttribute('data-current')).toBe('true');
  });

  it('keeps the outer ConversationIndex nav contract with the piano variant', async () => {
    const onNavigate = vi.fn();
    await act(async () => root.render(
      <UIProvider>
        <ConversationIndex items={items} activeId="r1" onNavigate={onNavigate}
          label="Requests" listLabel="Request list" variant="piano" />
      </UIProvider>,
    ));
    const nav = host.querySelector<HTMLElement>('[data-pt-conversation-index]')!;
    expect(nav.getAttribute('data-count')).toBe(String(items.length));
    expect(nav.getAttribute('data-placement')).toBe('right');
    expect(nav.getAttribute('data-variant')).toBe('piano');
    expect(nav.querySelector('.pt-piano-key')).not.toBeNull();
    // The default dots markup must not appear in piano mode.
    expect(nav.querySelector('.pt-conversation-index-tick')).toBeNull();
  });

  it('does not change the default dots variant', async () => {
    await act(async () => root.render(
      <UIProvider>
        <ConversationIndex items={items} activeId="r1" onNavigate={() => undefined}
          label="Requests" listLabel="Request list" />
      </UIProvider>,
    ));
    expect(host.querySelector('button.pt-conversation-index-rail')).not.toBeNull();
    expect(host.querySelector('.pt-piano-rail')).toBeNull();
    expect(host.querySelector('[data-variant="piano"]')).toBeNull();
  });
});

describe('piano rail interaction', () => {
  it('navigates when a dash is clicked', async () => {
    const { rail, onNavigate } = await renderPiano();
    const dash = rail.querySelectorAll<HTMLElement>('.pt-piano-key')[4]!;
    await act(async () => dash.click());
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('r4');
  });

  it('maps a rail/gap click to the same geometric index as hover', async () => {
    const { rail, onNavigate } = await renderPiano();
    // jsdom reports a zero-height rail, so the component keeps its 320px
    // fallback viewport. With 8 sparse items pitch is 9px and the pack is
    // centre-packed at trackY 127.5px; the centre of index 3 is 155.5px.
    const railRect = new DOMRect(0, 0, 28, 320);
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(railRect);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientY: 155.5 });
    await act(async () => rail.dispatchEvent(click));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('r3');
  });

  it('navigates with arrow keys and activates with Enter', async () => {
    const { rail, onNavigate } = await renderPiano();
    await act(async () => rail.focus());
    await keyEvent(rail, 'ArrowDown');
    expect(onNavigate).toHaveBeenLastCalledWith('r3');
    await keyEvent(rail, 'ArrowDown');
    expect(onNavigate).toHaveBeenLastCalledWith('r4');
    await keyEvent(rail, 'ArrowUp');
    expect(onNavigate).toHaveBeenLastCalledWith('r3');
    await keyEvent(rail, 'Enter');
    expect(onNavigate).toHaveBeenLastCalledWith('r3');
  });

  it('forwards wheel deltas and prevents default only when wired', async () => {
    const onWheelScroll = vi.fn();
    const { rail } = await renderPiano({ onWheelScroll });
    const event = new WheelEvent('wheel', { deltaY: 96, cancelable: true, bubbles: true });
    rail.dispatchEvent(event);
    expect(onWheelScroll).toHaveBeenCalledExactlyOnceWith(96);
    expect(event.defaultPrevented).toBe(true);
  });

  it('opens the hover preview card with localized chip and go action', async () => {
    const onNavigate = vi.fn();
    await act(async () => root.render(
      <UIProvider>
        <PianoConversationRail
          items={items} activeId="r0" onNavigate={onNavigate} label="Requests"
          navigateLabel="Go to request"
          turnLabel={n => `TURN ${String(n).padStart(2, '0')}`}
        />
      </UIProvider>,
    ));
    const rail = host.querySelector<HTMLElement>('.pt-piano-rail')!;
    const dash = rail.querySelectorAll<HTMLElement>('.pt-piano-key')[1]!;
    await pointerEnter(dash);
    const card = document.querySelector<HTMLElement>('.pt-piano-card')!;
    expect(card).not.toBeNull();
    expect(card.querySelector('.pt-piano-card__chip')?.textContent).toBe('TURN 02');
    expect(card.querySelector('.pt-piano-card__q')?.textContent).toBe('Request 1');
    expect(card.querySelector('.pt-piano-card__a')?.textContent).toBeUndefined();
    expect(card.querySelector('.pt-piano-card__go-label')?.textContent).toBe('Go to request');
    const go = card.querySelector<HTMLButtonElement>('.pt-piano-card__go')!;
    expect(go.getAttribute('aria-label')).toBe('Go to request');
    await act(async () => go.click());
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('r1');
  });

  it('falls back to a bare turn number and the rail label for the go action', async () => {
    await renderPiano();
    const rail = host.querySelector<HTMLElement>('.pt-piano-rail')!;
    await pointerEnter(rail.querySelectorAll<HTMLElement>('.pt-piano-key')[0]!);
    const card = document.querySelector<HTMLElement>('.pt-piano-card')!;
    expect(card.querySelector('.pt-piano-card__chip')?.textContent).toBe('01');
    const go = card.querySelector<HTMLButtonElement>('.pt-piano-card__go')!;
    expect(go.getAttribute('aria-label')).toBe('Requests');
    expect(go.querySelector('.pt-piano-card__go-label')).toBeNull();
  });

  it('collapses to the idle data state after the scroll pulse', async () => {
    const { rail } = await renderPiano();
    expect(rail.getAttribute('data-pt-piano-state')).toBe('engaged');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1150)); });
    expect(rail.getAttribute('data-pt-piano-state')).toBe('idle');
    // The current turn keeps the wider idle nub even when collapsed.
    const current = rail.querySelector<HTMLElement>('.pt-piano-key[data-current="true"]')!;
    expect(parseFloat(current.style.width)).toBeCloseTo(PIANO_IDLE_CURRENT_W, 5);
    const other = rail.querySelector<HTMLElement>('.pt-piano-key[data-index="0"]')!;
    expect(parseFloat(other.style.width)).toBeCloseTo(PIANO_IDLE_W, 5);
  });
});
