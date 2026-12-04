// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FeedbackHost, UIProvider, createFeedbackChannel } from '@peers-touch/ui';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('renders both categories through one host and keeps manual closure separate from recovery', async () => {
  const channel = createFeedbackChannel();
  await act(async () => root.render(<FeedbackHost channel={channel} />));
  const read = { id: 'read', message: 'read unavailable', category: 'function' as const,
    duration: 0, tone: 'warning' as const, dedupeKey: 'unavailable', dismissLabel: 'close read' };
  await act(async () => {
    channel.notify(read);
    channel.notify({ id: 'publish', message: 'draft preserved', tone: 'danger', duration: 0 });
  });
  expect(container.querySelector('[data-category="function"]')?.textContent).toContain('read unavailable');
  expect(container.querySelector('[data-category="process"]')?.textContent).toContain('draft preserved');
  const close = container.querySelector('[aria-label="close read"]') as HTMLButtonElement;
  await act(async () => close.click());
  await act(async () => channel.notify(read));
  expect(container.querySelector('[data-notice-id="read"]')).toBeNull();
  expect(container.querySelector('[data-notice-id="publish"]')).not.toBeNull();
  await act(async () => { channel.resolveNotice('read'); channel.notify(read); });
  expect(container.querySelector('[data-notice-id="read"]')).not.toBeNull();
});

it('cancels a replaced transient timer when the same notice becomes persistent', async () => {
  vi.useFakeTimers();
  const channel = createFeedbackChannel();
  await act(async () => root.render(<FeedbackHost channel={channel} />));
  await act(async () => channel.notify({ id: 'work', message: 'temporary', duration: 100 }));
  await act(async () => channel.notify({ id: 'work', message: 'failure', duration: 0 }));
  await act(async () => vi.advanceTimersByTime(1000));
  expect(container.querySelector('[data-notice-id="work"]')?.textContent).toContain('failure');
  expect(vi.getTimerCount()).toBe(0);
});

it('shows a startup error emitted before the overlay host mounts', async () => {
  const channel = createFeedbackChannel();
  channel.notify({ id: 'startup-read', message: 'read unavailable', category: 'function',
    duration: 0, dedupeKey: 'offline' });
  await act(async () => root.render(<FeedbackHost channel={channel} />));
  expect(container.querySelector('[data-notice-id="startup-read"]')?.textContent).toContain('read unavailable');
});

it('keeps failed confirmation feedback outside the dialog and removes it on dismissal', async () => {
  const channel = createFeedbackChannel();
  await act(async () => root.render(<UIProvider><FeedbackHost channel={channel} /></UIProvider>));
  let result!: Promise<boolean>;
  await act(async () => {
    result = channel.requestConfirmation({ title: 'Save settings?', confirmLabel: 'Save', cancelLabel: 'Cancel',
      onConfirm: () => { throw new Error('save failed'); } });
  });
  const save = document.querySelector('[data-action-id="confirm.1"]') as HTMLButtonElement;
  await act(async () => save.click());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelector('[role="dialog"] .pt-alert')).toBeNull();
  expect(document.querySelector('[data-category="process"]')?.textContent).toContain('save failed');
  await act(async () => (document.querySelector('[data-action-id="confirm.1.cancel"]') as HTMLButtonElement).click());
  await expect(result).resolves.toBe(false);
  expect(document.querySelector('.pt-toast')).toBeNull();
});
