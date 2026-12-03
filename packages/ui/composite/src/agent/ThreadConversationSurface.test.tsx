import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { ThreadConversationSurface, type ThreadConversationMessage } from './ThreadConversationSurface';

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;
const messages: ThreadConversationMessage[] = [
  { id: 'one', role: 'user', content: 'First question', timestamp: 1796251200000, body: 'First question' },
  { id: 'tool', role: 'tool', content: 'Private tool output', body: 'Tool body' },
  { id: 'answer-one', role: 'assistant', content: 'First answer', body: 'First answer' },
  { id: 'two', role: 'user', content: '', timeLabel: 'Yesterday', body: 'Attachment body' },
  { id: 'answer-two', role: 'assistant', content: 'Second answer', body: 'Second answer' },
];
function mount(data = messages) {
  act(() => root.render(<UIProvider><ThreadConversationSurface messages={data}
    label="Thread" navigationLabel="Requests" emptyLabel="No messages" attachmentLabel="Attachment" locale="en" />
  </UIProvider>));
}
function key(value: string) {
  act(() => container.querySelector('[role="slider"]')!.dispatchEvent(
    new KeyboardEvent('keydown', { key: value, bubbles: true }),
  ));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

it('shows only the selected request, its own assistant answer and original time', () => {
  mount();
  expect(container.querySelectorAll('[data-pt-agent-thread-request]')).toHaveLength(2);
  key('Home');
  let preview = document.querySelector('.ptc-agent-thread-preview')!;
  expect(preview.textContent).toContain('First question');
  expect(preview.textContent).toContain('First answer');
  expect(preview.textContent).not.toContain('Second answer');
  expect(preview.textContent).not.toContain('Private tool output');
  expect(preview.querySelector('time')!.dateTime).toBe(new Date(1796251200000).toISOString());
  key('End');
  preview = document.querySelector('.ptc-agent-thread-preview')!;
  expect(document.querySelectorAll('.ptc-agent-thread-preview')).toHaveLength(1);
  expect(preview.textContent).toContain('Attachment');
  expect(preview.textContent).toContain('Second answer');
  expect(preview.textContent).not.toContain('First answer');
  expect(preview.querySelector('time')!.textContent).toBe('Yesterday');
});

it('dismisses and reopens previews from the same focused navigation without stealing focus', () => {
  mount();
  const nav = container.querySelector<HTMLElement>('[role="slider"]')!;
  act(() => nav.focus());
  key('Home');
  expect(document.activeElement).toBe(nav);
  key('Escape');
  expect(document.querySelector('.ptc-agent-thread-preview')).toBeNull();
  key('ArrowDown');
  expect(document.querySelector('.ptc-agent-thread-preview')!.textContent).toContain('Second answer');
  expect(document.activeElement).toBe(nav);
});

it('does not invent request navigation or timestamps for an empty thread', () => {
  mount([]);
  expect(container.textContent).toBe('No messages');
  expect(container.querySelector('[role="slider"]')).toBeNull();
  expect(document.querySelector('time')).toBeNull();
});
