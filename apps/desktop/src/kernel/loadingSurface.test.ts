// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextPaint } from './loadingSurface';

describe('nextPaint visibility-aware stall gate', () => {
  let visibility: DocumentVisibilityState;
  let rafCallback: FrameRequestCallback | null;
  let prototypeDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    visibility = 'visible';
    rafCallback = null;
    prototypeDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      rafCallback = callback;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, 'visibilityState');
    if (prototypeDescriptor) {
      Object.defineProperty(Document.prototype, 'visibilityState', prototypeDescriptor);
    }
  });

  it('resolves on a real frame when visible', async () => {
    const promise = nextPaint(new AbortController().signal);
    rafCallback?.(performance.now());
    await expect(promise).resolves.toBeUndefined();
  });

  it('rejects after the grace window when a visible document cannot paint', async () => {
    const promise = nextPaint(new AbortController().signal);
    const rejection = expect(promise).rejects.toThrow(
      'Window painting paused; retry when the window is visible.',
    );
    await vi.advanceTimersByTimeAsync(2001);
    await rejection;
  });

  it('does not fail while hidden from the start and recovers after visibility returns', async () => {
    visibility = 'hidden';
    const promise = nextPaint(new AbortController().signal);

    // A hidden window suspends rAF; advancing well past the stall grace must
    // not produce a fatal boot error.
    await vi.advanceTimersByTimeAsync(10_000);
    let resolved = false;
    void promise.then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
    expect(rafCallback).toBeNull();

    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(typeof rafCallback).toBe('function');
    rafCallback?.(performance.now());

    await expect(promise).resolves.toBeUndefined();
  });

  it('cancels the stall deadline when hidden mid-wait and re-arms on return', async () => {
    const promise = nextPaint(new AbortController().signal);

    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(10_000);

    let settled = false;
    void promise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await Promise.resolve();
    expect(settled).toBe(false);

    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    rafCallback?.(performance.now());
    await expect(promise).resolves.toBeUndefined();
  });

  it('rejects with paint cancelled when the signal aborts', async () => {
    const controller = new AbortController();
    const promise = nextPaint(controller.signal);
    controller.abort();
    await expect(promise).rejects.toThrow('paint cancelled');
  });
});
