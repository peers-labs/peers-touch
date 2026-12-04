// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConversationTools } from '../src/conversation-tools';
import { UIProvider } from '../src/provider';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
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

it('keeps composition keys with the input and navigates only completed key presses', async () => {
  const locate = vi.fn();
  await act(async () => root.render(<UIProvider>
    <ConversationTools tools={[]} onOpenTool={() => {}} label="Tools"
      searchOpen onSearchOpenChange={() => {}} query="result" onQueryChange={() => {}}
      results={[{ id: 'a', label: 'First result' }, { id: 'b', label: 'Second result' }, { id: 'c', label: 'Third result' }]}
      activeId="a" onLocate={locate} searchLabel="Search" placeholder="Find"
      resultsLabel="Results" emptyLabel="No match" closeLabel="Close" />
  </UIProvider>));
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Find"]')!;
  expect(input).not.toBeNull();
  for (const key of ['Enter', 'ArrowDown', 'ArrowUp']) {
    const composing = new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true });
    act(() => input.dispatchEvent(composing));
    expect(composing.defaultPrevented).toBe(false);
  }
  expect(locate).not.toHaveBeenCalled();
  for (const [key, shiftKey] of [['Enter', false], ['Enter', true], ['ArrowDown', false], ['ArrowUp', false]] as const) {
    const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
    act(() => input.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
  }
  expect(locate.mock.calls.map(([id]) => id)).toEqual(['b', 'c', 'b', 'c']);
});
