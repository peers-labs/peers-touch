// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL as NodeURL } from 'node:url';
import { UIProvider } from '@peers-touch/ui';
import { ConversationIndex, activeDotTrackY } from '@peers-touch/ui-composite';
import {
  CONVERSATION_TOOL_RAIL_CENTER_INSET,
  CONVERSATION_TOOL_RAIL_WIDTH,
  CONVERSATION_USER_AXIS_ROW_PADDING,
  CONVERSATION_USER_AVATAR_SIZE,
  CONVERSATION_READING_INSET,
} from '../../pages/conversationLayout';

const renderStatic = (count: number) => renderToStaticMarkup(
  <UIProvider><ConversationIndex
    items={Array.from({ length: count }, (_, index) => ({ id: String(index), label: `Prompt ${index}` }))}
    activeId={String(count - 1)} onNavigate={() => undefined}
    label="Locate task" listLabel="Task list" />
  </UIProvider>,
);

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => vi.unstubAllGlobals());

describe('conversation index 1:1 rendering', () => {
  it('renders exactly one tick per item even for a very large history', () => {
    const html = renderStatic(2000);
    expect(html.match(/class="pt-conversation-index-tick"/g)).toHaveLength(2000);
    expect(html).not.toContain('role="option"');
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain('data-current="true"');
  });
  it('keeps a single task keyboard reachable without invalid geometry', () => {
    const html = renderStatic(1);
    expect(html).toContain('data-current="true"');
    expect(html.match(/class="pt-conversation-index-tick"/g)).toHaveLength(1);
    expect(html).toContain('--pt-index-tick-hit:16px');
    expect(html).not.toMatch(/NaN|Infinity/);
  });
  it('omits navigation for an empty conversation', () => {
    expect(renderStatic(0)).not.toContain('data-pt-conversation-index');
  });
  it('defaults the popover to the right side for the left rail', () => {
    const html = renderStatic(3);
    expect(html).toContain('data-placement="right"');
  });
  it('renders exactly one current marker at rest on the committed index', () => {
    const html = renderStatic(5);
    expect(html.match(/data-current="true"/g)).toHaveLength(1);
  });
});

describe('active dot track translation', () => {
  const pitch = 16;
  const viewportHeight = 408;
  it('centers a deep-middle dot without clamping', () => {
    expect(activeDotTrackY(50, pitch, viewportHeight, 100))
      .toBe(viewportHeight / 2 - pitch / 2 - 50 * pitch);
  });
  it('clamps the first dot to translation 0', () => {
    expect(activeDotTrackY(0, pitch, viewportHeight, 30)).toBe(0);
  });
  it('clamps the last dot to the reachable minimum', () => {
    expect(activeDotTrackY(29, pitch, viewportHeight, 30)).toBe(viewportHeight - 30 * pitch);
  });
  it('returns 0 for short histories and never NaN', () => {
    expect(activeDotTrackY(2, pitch, 3 * pitch, 3)).toBe(0);
    expect(Number.isNaN(activeDotTrackY(3, pitch, 0, 40))).toBe(false);
  });
});

describe('right tool-rail / user avatar axis contract', () => {
  it('derives the rail center inset from the shared tokens (16 + 38/2 = 35)', () => {
    expect(CONVERSATION_TOOL_RAIL_WIDTH).toBe(38);
    expect(CONVERSATION_TOOL_RAIL_CENTER_INSET).toBe(35);
    // Avatar center alignment: row padding + content gutter + half avatar = axis.
    expect(
      CONVERSATION_USER_AXIS_ROW_PADDING
      + CONVERSATION_READING_INSET
      + CONVERSATION_USER_AVATAR_SIZE / 2,
    ).toBe(CONVERSATION_TOOL_RAIL_CENTER_INSET);
    expect(CONVERSATION_USER_AXIS_ROW_PADDING).toBe(11);
  });
  it('binds the rail CSS offset/padding/tile to the same token values', () => {
    const toolsCss = readFileSync(
      new NodeURL('../../../../../packages/ui/web/src/conversation-tools.css', import.meta.url),
      'utf8',
    );
    const stylesCss = readFileSync(
      new NodeURL('../../../../../packages/ui/web/src/styles.css', import.meta.url),
      'utf8',
    );
    // right offset and card padding come from the 16/4 space tokens.
    expect(toolsCss).toMatch(/\.pt-conversation-tools\{[^}]*right:var\(--pt-space-md\)/);
    expect(toolsCss).toMatch(/\.pt-conversation-tools\{[^}]*padding:var\(--pt-space-xxs\)/);
    // Idle rail collapses to a thick 8px line; hover / keyboard focus / open
    // search expand it back to the 38px axis width and fade icons in.
    expect(toolsCss).toMatch(/\.pt-conversation-tools\{[^}]*width:8px/);
    expect(toolsCss).toMatch(/\.pt-conversation-tools:hover[^{}]*\{width:38px/);
    expect(toolsCss).toMatch(/\.pt-conversation-tools>\*\{opacity:0/);
    expect(toolsCss).toMatch(/data-search-open='true'\][^{]*\{[^}]*width:38px/);
    const toolsTsx = readFileSync(
      new NodeURL('../../../../../packages/ui/web/src/conversation-tools.tsx', import.meta.url),
      'utf8',
    );
    expect(toolsTsx).toContain("data-search-open={searchOpen ? 'true' : 'false'}");
    // Compact tile width is the 28px control token.
    expect(stylesCss).toMatch(/\.pt-icon-button\[data-density=compact\]\{width:var\(--pt-control-compact\)\}/);
  });
  it('uses the shared axis padding in ChatPage instead of the old 64px lane', () => {
    const chatPage = readFileSync(new NodeURL('../../pages/ChatPage.tsx', import.meta.url), 'utf8');
    expect(chatPage).toContain('conversationScrollRowRightPadding(toolRailVisible)');
    expect(chatPage).not.toContain('paddingRight: toolRailVisible ? CONVERSATION_TOOL_LANE_WIDTH');
  });
});

describe('click-to-open selection card', () => {
  let host: HTMLDivElement;
  let root: Root;
  const items = Array.from({ length: 12 }, (_, index) => ({ id: `r${index}`, label: `Request ${index}` }));

  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: false, addEventListener() {}, removeEventListener() {},
    }));
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    delete (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  });

  async function renderIndex() {
    const onNavigate = vi.fn();
    await act(async () => root.render(
      <UIProvider><ConversationIndex items={items} activeId="r2" onNavigate={onNavigate}
        label="Requests" listLabel="Request list" /></UIProvider>,
    ));
    const rail = host.querySelector<HTMLButtonElement>('button.pt-conversation-index-rail')!;
    return { rail, onNavigate };
  }

  it('opens the card only on click and keeps hover from moving the rail marker', async () => {
    const { rail } = await renderIndex();
    const ticks = rail.querySelectorAll<HTMLElement>('.pt-conversation-index-tick');
    expect(ticks).toHaveLength(items.length);
    await act(async () => ticks[5].dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(rail.querySelectorAll('[data-current="true"]')).toHaveLength(1);
    expect(ticks[2].getAttribute('data-current')).toBe('true');

    await act(async () => rail.click());
    await act(async () => { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();
    expect(rail.getAttribute('aria-expanded')).toBe('true');
  });

  it('navigates from a card row and closes', async () => {
    const { rail, onNavigate } = await renderIndex();
    await act(async () => rail.click());
    await act(async () => { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
    const row = document.querySelector<HTMLElement>('[data-pt-conversation-index-item="r7"]')!;
    await act(async () => row.click());
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('r7');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('keeps the right-side popover placement for the left rail', async () => {
    const { rail } = await renderIndex();
    const nav = rail.closest('[data-pt-conversation-index]')!;
    expect(nav.getAttribute('data-placement')).toBe('right');
    await act(async () => rail.click());
    const overlay = document.querySelector<HTMLElement>('.pt-conversation-index-popover');
    expect(overlay?.getAttribute('data-placement')).toBe('right');
  });
});
