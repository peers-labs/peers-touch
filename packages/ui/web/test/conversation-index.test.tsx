// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConversationIndex } from '../src/conversation-index';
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
