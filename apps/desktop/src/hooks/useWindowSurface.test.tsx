// @vitest-environment jsdom
import { bootSurfaceHtml } from '../../../../packages/ui/composite/src/auth/bootSurface';
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { appStateFromIdentity, type IdentityPhase } from '../kernel/identityLifecycle';
import type { AppState } from '../types/navigation';

const native = vi.hoisted(() => ({ auth: vi.fn(), ready: vi.fn(), reduced: false }));
vi.mock('../services/desktop_api', () => ({
  api: { nativeWindowApplyAuthSurface: native.auth, nativeWindowApplyReadySurface: native.ready },
}));
vi.mock('../utils/logger', () => ({ log: { error: vi.fn() } }));
vi.mock('./useMediaQuery', () => ({ useMediaQuery: () => native.reduced }));
import { useWindowSurface } from './useWindowSurface';

let root: Root;
let frames: Map<number, FrameRequestCallback>;
let sequence: number;
function View({ state }: { state: AppState }) {
  const { contentSurface } = useWindowSurface(state);
  return contentSurface ? <div data-destination={contentSurface} /> : null;
}
async function render(state: AppState) {
  await act(async () => root.render(<StrictMode><View state={state} /></StrictMode>));
}
async function paint() {
  const pending = [...frames.entries()];
  await act(async () => {
    for (const [id, callback] of pending) {
      if (frames.delete(id)) callback(performance.now());
    }
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  native.reduced = false;
  native.auth.mockResolvedValue({ surface: 'auth' });
  native.ready.mockResolvedValue({ surface: 'ready' });
  frames = new Map();
  sequence = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++sequence, callback); return sequence;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  document.body.innerHTML = '<div id="root"></div>';
  document.body.insertAdjacentHTML('beforeend', bootSurfaceHtml('/src/assets/peers-app-icon.png'));
  window.__PT_BOOT_ERROR__ = vi.fn();
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps loading through every undecided identity phase without choosing compact auth', async () => {
  const phases: IdentityPhase[] = [
    { kind: 'booting', reason: 'cold_launch' },
    { kind: 'checkingLaunchContext', reason: 'renderer_reload' },
    { kind: 'resolvingSession', reason: 'renderer_reload', source: 'live' },
    { kind: 'loggingOut' },
  ];
  const ring = document.getElementById('pt-boot-ring');
  for (const phase of phases) {
    expect(appStateFromIdentity(phase)).toBe('resuming');
    await render(appStateFromIdentity(phase));
    await paint();
    expect(document.getElementById('pt-boot-ring')).toBe(ring);
    expect(document.querySelector('[data-destination]')).toBeNull();
    expect(document.getElementById('pt-boot-fallback')?.hasAttribute('data-hidden')).toBe(false);
  }
  expect(native.auth).not.toHaveBeenCalled();
  expect(native.ready).not.toHaveBeenCalled();
});

it('keeps the auth surface mounted for the fresh login PIN decision', async () => {
  await render('onboarding'); await paint(); await paint(); await paint();
  const destination = document.querySelector('[data-destination="auth"]');
  const phase: IdentityPhase = {
    kind: 'authenticatedPendingCompletion',
    user: { name: 'Alice', email: 'alice@p.t' },
    readiness: { profile: 'unknown', accountCache: 'unknown', avatar: 'unknown' },
  };
  expect(appStateFromIdentity(phase)).toBe('onboarding');
  await render(appStateFromIdentity(phase));
  expect(document.querySelector('[data-destination="auth"]')).toBe(destination);
  expect(native.auth).toHaveBeenCalledTimes(1);
  expect(native.ready).not.toHaveBeenCalled();
});

it('mounts the destination only after native confirmation and retains the ring through its paint', async () => {
  let settle!: (value: unknown) => void;
  native.ready.mockReturnValue(new Promise(resolve => { settle = resolve; }));
  const ring = document.getElementById('pt-boot-ring');
  await render('resuming');
  await render('ready');
  expect(native.ready).toHaveBeenCalledExactlyOnceWith(false);
  expect(native.auth).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
  expect(document.querySelector('[data-destination]')).toBeNull();
  await act(async () => settle({ surface: 'ready' }));
  expect(document.querySelector('[data-destination="ready"]')).not.toBeNull();
  expect(document.getElementById('pt-boot-fallback')?.hasAttribute('data-hidden')).toBe(false);
  await paint();
  await paint();
  expect(document.getElementById('pt-boot-fallback')?.hasAttribute('data-hidden')).toBe(true);
  expect(document.getElementById('pt-boot-ring')).toBe(ring);
});

it('retains loading when destination paint stalls after native confirmation', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await render('onboarding');
  expect(native.auth).toHaveBeenCalledExactlyOnceWith(false);
  expect(document.querySelector('[data-destination="auth"]')).not.toBeNull();
  expect(document.getElementById('pt-boot-fallback')?.hasAttribute('data-hidden')).toBe(false);
  await act(async () => vi.advanceTimersByTime(2001));
  expect(window.__PT_BOOT_ERROR__).toHaveBeenCalledWith(
    'Window painting paused; retry when the window is visible.',
  );
  expect(document.getElementById('pt-boot-fallback')?.hasAttribute('data-hidden')).toBe(false);
  expect(frames.size).toBe(0);
});

it('ignores an interrupted native completion and reuses the same loading node for logout', async () => {
  let settle!: (value: unknown) => void;
  native.ready.mockReturnValue(new Promise(resolve => { settle = resolve; }));
  const loading = document.getElementById('pt-boot-fallback');
  await render('ready'); await paint();
  await render('resuming');
  await act(async () => settle({ surface: 'ready' }));
  expect(document.querySelector('[data-destination]')).toBeNull();
  await render('onboarding'); await paint(); await paint(); await paint();
  expect(document.querySelector('[data-destination="auth"]')).not.toBeNull();
  expect(document.getElementById('pt-boot-fallback')).toBe(loading);
});

it('does not expose an unconfirmed shell on native failure and retries the actual command', async () => {
  native.ready.mockRejectedValueOnce(new Error('native frame unavailable'));
  await render('ready'); await paint();
  expect(document.querySelector('[data-destination]')).toBeNull();
  expect(window.__PT_BOOT_ERROR__).toHaveBeenCalledWith('native frame unavailable');
  await act(async () => document.querySelector<HTMLButtonElement>('#pt-boot-error button')?.click());
  await paint(); await paint(); await paint();
  expect(native.ready).toHaveBeenCalledTimes(2);
  expect(document.querySelector('[data-destination="ready"]')).not.toBeNull();
});

it('passes reduced motion to the same native owner', async () => {
  native.reduced = true;
  await render('onboarding'); await paint();
  expect(native.auth).toHaveBeenCalledExactlyOnceWith(true);
});

it('bounds a stalled native command and fences its late result after retry', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let oldSettle!: () => void;
  let retrySettle!: () => void;
  native.ready.mockReturnValueOnce(new Promise<void>(resolve => { oldSettle = resolve; }))
    .mockReturnValueOnce(new Promise<void>(resolve => { retrySettle = resolve; }));
  const loading = document.getElementById('pt-boot-fallback');
  await render('ready'); await paint();
  await act(async () => vi.advanceTimersByTime(5001));
  expect(window.__PT_BOOT_ERROR__).toHaveBeenCalledWith(expect.stringContaining('Window did not respond'));
  expect(document.querySelector('[data-destination]')).toBeNull();
  expect(loading?.hasAttribute('data-hidden')).toBe(false);
  await act(async () => document.querySelector<HTMLButtonElement>('#pt-boot-error button')?.click());
  await paint();
  await act(async () => oldSettle());
  await paint(); await paint();
  expect(document.querySelector('[data-destination]')).toBeNull();
  expect(loading?.hasAttribute('data-hidden')).toBe(false);
  await act(async () => retrySettle());
  await paint(); await paint();
  expect(native.ready).toHaveBeenCalledTimes(2);
  expect(document.querySelector('[data-destination="ready"]')).not.toBeNull();
  expect(loading?.hasAttribute('data-hidden')).toBe(true);
  expect(document.getElementById('pt-boot-fallback')).toBe(loading);
  expect(vi.getTimerCount()).toBe(0);
});
