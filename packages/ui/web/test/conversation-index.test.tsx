// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationIndex } from '../src/conversation-index';
import { UIProvider } from '../src/provider';

describe('request summary and navigation', () => {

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
async function render(items: { id: string; label: string }[], activeId = items[2]?.id) {
  const navigate = vi.fn();
  await act(async () => root.render(<UIProvider>
    <ConversationIndex items={items} activeId={activeId} onNavigate={navigate}
      label="Requests" listLabel="Request list" />
  </UIProvider>));
  const rail = host.querySelector<HTMLElement>('[role="slider"]')!;
  await act(async () => rail.focus());
  return { rail, navigate };
}
async function key(target: HTMLElement, value: string) {
  await act(async () => target.dispatchEvent(new KeyboardEvent('keydown', {
    key: value, bubbles: true, cancelable: true,
  })));
}
const selected = () => document.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');

it('shares the rail and list selection through Home, End and keyboard navigation', async () => {
  const items = Array.from({ length: 30 }, (_, index) => ({ id: `r${index}`, label: `Request ${index}` }));
  const { rail, navigate } = await render(items);
  await key(rail, 'Home');
  expect(rail.getAttribute('aria-valuenow')).toBe('1');
  expect(selected()?.dataset.ptConversationIndexItem).toBe('r0');
  await key(rail, 'End');
  expect(rail.getAttribute('aria-valuenow')).toBe('30');
  expect(selected()?.dataset.ptConversationIndexItem).toBe('r29');
  const list = document.querySelector<HTMLElement>('[role="listbox"]')!;
  await act(async () => list.focus());
  await key(list, 'ArrowUp');
  expect(rail.getAttribute('aria-valuenow')).toBe('29');
  expect(selected()?.dataset.ptConversationIndexItem).toBe('r28');
  await key(list, 'Enter');
  expect(navigate).toHaveBeenCalledWith('r28');
});

it('keeps Escape closed after focus restoration and reopens with the next arrow', async () => {
  const { rail } = await render([{ id: 'a', label: 'First' }, { id: 'b', label: 'Second' }], 'a');
  const list = document.querySelector<HTMLElement>('[role="listbox"]')!;
  await act(async () => list.focus());
  await key(list, 'Escape');
  await act(async () => rail.focus());
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  await key(rail, 'ArrowDown');
  expect(document.querySelector('[role="listbox"]')).not.toBeNull();
  expect(selected()?.dataset.ptConversationIndexItem).toBe('b');
});

it('truncates by grapheme while preserving the complete accessible destination', async () => {
  const emoji = '👩‍💻';
  const exact = emoji.repeat(25);
  const long = `${exact}${emoji}`;
  await render([{ id: 'exact', label: exact }, { id: 'long', label: long }], 'exact');
  const first = document.querySelector<HTMLElement>('[data-pt-conversation-index-item="exact"]')!;
  const second = document.querySelector<HTMLElement>('[data-pt-conversation-index-item="long"]')!;
  expect(first.textContent).toBe(exact);
  expect(second.textContent).toBe(`${exact}...`);
  expect(second.getAttribute('aria-label')).toBe(long);
  expect(second.title).toBe(long);
});
});

describe('original pointer and keyboard input ownership', () => {
let host: HTMLDivElement;
let root: Root;
let rail: HTMLElement;
const navigate = vi.fn();
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  navigate.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<UIProvider><ConversationIndex
    items={Array.from({ length: 40 }, (_, index) => ({ id: `original-${index}`, label: `Request ${index}` }))}
    activeId="original-39" onNavigate={navigate} label="Requests" listLabel="Request list" />
  </UIProvider>));
  rail = host.querySelector('[role="slider"]')!;
  await act(async () => rail.focus());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function key(target: Element, key: string) {
  await act(async () => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
}
function selected() {
  return document.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
}
it('rail keyboard selection highlights, scrolls and activates the same original destination', async () => {
  await key(rail, 'ArrowUp');
  expect(document.activeElement).toBe(document.querySelector('[role="listbox"]'));
  expect(selected()?.dataset.ptConversationIndexItem).toBe('original-38');
  expect(rail.dataset.ptConversationIndexTarget).toBe('original-38');
  expect(document.querySelector<HTMLElement>('[role="listbox"]')!.scrollTop).toBeGreaterThan(0);
  expect(document.querySelectorAll('[role="option"]').length).toBeLessThan(40);
  await key(rail, 'Enter');
  expect(navigate).toHaveBeenCalledExactlyOnceWith('original-38');
});
it('pointer reveal preserves focus while a consumed rail key enters the list without a focus repair', async () => {
  expect(document.activeElement).toBe(rail);
  await key(rail, 'ArrowDown');
  expect(document.activeElement).toBe(document.querySelector('[role="listbox"]'));
  await key(document.activeElement!, 'Escape');
  await vi.waitFor(() => expect(document.activeElement).toBe(rail));
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  await key(rail, 'ArrowUp');
  expect(document.activeElement).toBe(document.querySelector('[role="listbox"]'));
});
it('list keyboard and pointer update the rail owner and Escape/reopen resets to current destination', async () => {
  const list = document.querySelector('[role="listbox"]')!;
  await key(list, 'Home');
  expect(selected()?.dataset.ptConversationIndexItem).toBe('original-0');
  expect(rail.dataset.ptConversationIndexTarget).toBe('original-0');
  await act(async () => document.querySelector('[data-pt-conversation-index-item="original-2"]')!
    .dispatchEvent(new MouseEvent('pointermove', { bubbles: true })));
  expect(rail.dataset.ptConversationIndexTarget).toBe('original-2');
  expect(selected()?.dataset.ptConversationIndexItem).toBe('original-2');
  await key(rail, 'Escape');
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  await key(rail, 'ArrowUp');
  expect(selected()?.dataset.ptConversationIndexItem).toBe('original-38');
  await key(rail, ' ');
  expect(navigate).toHaveBeenCalledExactlyOnceWith('original-38');
});
it('pointer preview closes without swallowing Escape from an independently focused input', async () => {
  await key(rail, 'Escape');
  const input = document.createElement('textarea');
  const dismissInputInspection = vi.fn();
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') dismissInputInspection();
  });
  host.append(input);
  await act(async () => input.focus());
  await act(async () => rail.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
  expect(document.querySelector('[role="listbox"]')).not.toBeNull();
  expect(document.activeElement).toBe(input);
  await key(input, 'Escape');
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  expect(dismissInputInspection).toHaveBeenCalledTimes(1);
  await act(async () => new Promise<void>(resolve =>
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))));
  expect(document.activeElement).toBe(input);
});
});
