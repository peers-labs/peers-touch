// @vitest-environment jsdom
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bootSurfaceHtml } from '../../../packages/ui/composite/src/auth/bootSurface';

const boot = vi.hoisted(() => ({
  state: 'onboarding',
  critical: false,
  auth: vi.fn(),
  ready: vi.fn(),
  load: vi.fn(),
}));
vi.mock('./services/desktop_api', () => ({
  api: { nativeWindowApplyAuthSurface: boot.auth, nativeWindowApplyReadySurface: boot.ready },
}));
vi.mock('./utils/logger', () => ({ log: { error: vi.fn() } }));
vi.mock('./hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('./hooks/useAppLifecycle', () => ({ useAppLifecycle: () => ({ state: boot.state }) }));
vi.mock('./hooks/useAppRuntime', () => ({ useAppRuntime: () => boot.critical }));
vi.mock('./hooks/useAppFeedback', async () => ({
  AppFeedbackContext: (await import('react')).createContext(null),
  useAppFeedback: () => null,
}));
vi.mock('@peers-touch/ui', () => ({
  FeedbackHost: () => null,
  useOverlayHost: () => ({ element: null }),
}));
vi.mock('./views/OnboardingView', () => ({ OnboardingView: () => <main data-auth /> }));
vi.mock('./dev/DevOverlayProvider', () => ({ default: () => null }));
vi.mock('./services/identityHandlers', () => ({}));

let root: Root;
let App: typeof import('./App').default;
let frames: Map<number, FrameRequestCallback>;
let sequence: number;
let resolveView: (module: { ReadyView: () => React.JSX.Element }) => void;
let rejectView: (error: Error) => void;
const ReadyView = () => <main data-ready />;

async function render(state: string, critical = true) {
  boot.state = state;
  boot.critical = critical;
  await act(async () => root.render(<StrictMode><App /></StrictMode>));
}
async function paint() {
  const pending = [...frames.entries()];
  await act(async () => {
    for (const [id, callback] of pending) {
      if (frames.delete(id)) callback(performance.now());
    }
  });
}
async function loadView() {
  await act(async () => {
    resolveView({ ReadyView });
    await vi.dynamicImportSettled();
  });
}
function covered() {
  return !document.getElementById('pt-boot-fallback')?.hasAttribute('data-hidden');
}

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  boot.state = 'onboarding';
  boot.critical = false;
  boot.auth.mockResolvedValue({});
  boot.ready.mockResolvedValue({});
  boot.load.mockReturnValue(new Promise((resolve, reject) => {
    resolveView = resolve;
    rejectView = reject;
  }));
  vi.doMock('./views/ReadyView', () => boot.load());
  frames = new Map();
  sequence = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++sequence, callback); return sequence;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  document.body.innerHTML = '<div id="root"></div>';
  document.body.insertAdjacentHTML('beforeend', bootSurfaceHtml('original-logo.png'));
  window.__PT_BOOT_ERROR__ = vi.fn();
  App = (await import('./App')).default;
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('boots Auth without requesting Ready code and keeps loading until code and native confirmation settle', async () => {
  await render('onboarding'); await paint(); await paint(); await paint();
  expect(document.querySelector('[data-auth]')).not.toBeNull();
  expect(boot.load).not.toHaveBeenCalled();
  const ring = document.getElementById('pt-boot-ring');
  let confirm!: () => void;
  boot.ready.mockReturnValue(new Promise<void>(resolve => { confirm = resolve; }));
  await render('ready');
  await paint(); await paint(); await paint();
  expect(covered()).toBe(true);
  expect(boot.ready).not.toHaveBeenCalled();
  expect(document.querySelector('[data-ready]')).toBeNull();
  await loadView();
  await paint();
  expect(boot.ready).toHaveBeenCalledOnce();
  expect(document.querySelector('[data-ready]')).toBeNull();
  await act(async () => confirm());
  const destination = document.querySelector('[data-ready]');
  expect(destination).not.toBeNull();
  expect(covered()).toBe(true);
  await paint(); await paint();
  expect(covered()).toBe(false);
  await render('ready');
  expect(document.querySelector('[data-ready]')).toBe(destination);
  expect(document.getElementById('pt-boot-ring')).toBe(ring);
  expect(boot.load).toHaveBeenCalledOnce();
});

it('waits for the original critical runtime even after Ready code has loaded', async () => {
  await render('ready', false);
  await loadView();
  await paint(); await paint();
  expect(covered()).toBe(true);
  expect(boot.ready).not.toHaveBeenCalled();
  await render('ready', true);
  await paint(); await paint(); await paint();
  expect(document.querySelector('[data-ready]')).not.toBeNull();
  expect(covered()).toBe(false);
});

it('discards an old Ready load after identity exits without disturbing Auth', async () => {
  await render('ready');
  await render('onboarding');
  await paint(); await paint(); await paint();
  const destination = document.querySelector('[data-auth]');
  await loadView();
  expect(document.querySelector('[data-auth]')).toBe(destination);
  expect(document.querySelector('[data-ready]')).toBeNull();
  expect(boot.ready).not.toHaveBeenCalled();
  expect(covered()).toBe(false);
});

it('keeps the same HTML covered on module failure and exposes its existing retry', async () => {
  await render('ready');
  await act(async () => {
    rejectView(new Error('shell download failed'));
    await vi.dynamicImportSettled();
  });
  expect(window.__PT_BOOT_ERROR__).toHaveBeenCalledExactlyOnceWith(expect.any(String));
  expect(covered()).toBe(true);
  expect(boot.ready).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLButtonElement>('#pt-boot-error button')?.onclick).toBeTypeOf('function');
  vi.doMock('./views/ReadyView', () => ({ ReadyView }));
  await act(async () => {
    document.querySelector<HTMLButtonElement>('#pt-boot-error button')?.click();
    await vi.dynamicImportSettled();
  });
  await paint(); await paint(); await paint();
  expect(document.querySelector('[data-ready]')).not.toBeNull();
  expect(covered()).toBe(false);
});

it('bounds a pending load and rejects its late completion', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await render('ready');
  await act(async () => vi.advanceTimersByTime(30_001));
  expect(window.__PT_BOOT_ERROR__).toHaveBeenCalledWith(expect.stringContaining('code did not load'));
  await loadView();
  await paint(); await paint();
  expect(covered()).toBe(true);
  expect(boot.ready).not.toHaveBeenCalled();
  expect(document.querySelector('[data-ready]')).toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('#pt-boot-error button')?.click());
  await vi.dynamicImportSettled();
  await paint(); await paint(); await paint();
  expect(document.querySelector('[data-ready]')).not.toBeNull();
  expect(covered()).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});
