import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { observeNativeViewport, type NativeBounds } from './nativeViewportGeometry';

function fixture() {
  const events = new Map<string, () => void>();
  const rect = { x: 100, y: 120, left: 100, top: 120, right: 500, bottom: 620, width: 400, height: 500 } as DOMRect;
  const win = {
    innerWidth: 1280, innerHeight: 900, devicePixelRatio: 2,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
    cancelAnimationFrame: clearTimeout, setInterval, clearInterval,
    addEventListener: (name: string, callback: () => void) => events.set(name, callback),
    removeEventListener: (name: string) => events.delete(name),
  };
  const overlays: unknown[] = [];
  const doc = { defaultView: win, body: {}, visibilityState: 'visible',
    querySelectorAll: (selector: string) => overlays.filter(overlay =>
      selector.includes((overlay as { selector?: string }).selector ?? '.pt-modal-layer')),
    addEventListener: win.addEventListener, removeEventListener: win.removeEventListener };
  const element = { ownerDocument: doc, isConnected: true, getBoundingClientRect: () => rect } as unknown as HTMLElement;
  const host = { bounds: vi.fn<(input: NativeBounds) => Promise<unknown>>().mockResolvedValue(undefined),
    detach: vi.fn().mockResolvedValue(undefined), error: vi.fn(), cleanupError: vi.fn() };
  return { element, doc, rect, overlays, host, events };
}

describe('native viewport lifetime and occlusion', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const observer = class { observe() {} disconnect() {} };
    vi.stubGlobal('ResizeObserver', observer);
    vi.stubGlobal('MutationObserver', observer);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('preserves logical points on Retina and hides native pixels for a modal', async () => {
    const f = fixture();
    const dispose = observeNativeViewport(f.element, { sessionId: 'session', tabId: 'tab' }, f.host);
    expect(f.host.bounds.mock.calls[0][0].bounds).toMatchObject({ x: 100, width: 400, scaleFactor: 2, visible: true, occluded: false });
    f.overlays.push({ getClientRects: () => [f.rect], classList: { contains: () => true } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.host.bounds.mock.lastCall?.[0].bounds.occluded).toBe(true);
    f.overlays.length = 0;
    f.doc.visibilityState = 'hidden';
    f.events.get('visibilitychange')?.();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.host.bounds.mock.lastCall?.[0].bounds.visible).toBe(false);
    dispose();
  });

  it('fences delayed updates before a new mount and stops the old heartbeat', async () => {
    const f = fixture();
    const identity = { sessionId: 'session', tabId: 'tab' };
    const dispose = observeNativeViewport(f.element, identity, f.host);
    const first = f.host.bounds.mock.calls[0][0];
    dispose();
    const detached = f.host.detach.mock.calls[0][0];
    expect(detached.owner).toBe(first.owner);
    expect(detached.revision).toBeGreaterThan(first.revision);
    const remount = observeNativeViewport(f.element, identity, f.host);
    const next = f.host.bounds.mock.lastCall![0];
    expect(next.owner).not.toBe(first.owner);
    expect(next.revision).toBeGreaterThan(detached.revision);
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.host.bounds.mock.calls.filter(([input]) => input.owner === first.owner)).toHaveLength(1);
    remount();
  });

  it('ignores an older rejected bounds request after a newer report succeeds', async () => {
    const f = fixture();
    let reject!: (reason: unknown) => void;
    f.host.bounds.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const dispose = observeNativeViewport(f.element, { sessionId: 'session', tabId: 'tab' }, f.host);
    await vi.advanceTimersByTimeAsync(1000);
    reject(new Error('old geometry response'));
    await Promise.resolve();
    expect(f.host.error).not.toHaveBeenCalled();
    dispose();
  });

  it('hides the native page for the peers-ui deletion dialog', async () => {
    const f = fixture();
    const dispose = observeNativeViewport(f.element, { sessionId: 'session', tabId: 'tab' }, f.host);
    f.overlays.push({ selector: '.pt-overlay:not(.pt-tooltip)', getClientRects: () => [f.rect],
      classList: { contains: () => false }, getBoundingClientRect: () => f.rect });
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.host.bounds.mock.lastCall?.[0].bounds.occluded).toBe(true);
    f.overlays.length = 0;
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.host.bounds.mock.lastCall?.[0].bounds.occluded).toBe(false);
    dispose();
  });

  it('retains failed detach diagnostics on the disposed mount without changing its replacement', async () => {
    const f = fixture();
    let reject!: (reason: unknown) => void;
    f.host.detach.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const dispose = observeNativeViewport(f.element, { sessionId: 'session', tabId: 'tab-a' }, f.host);
    dispose();
    const replacement = observeNativeViewport(f.element, { sessionId: 'session', tabId: 'tab-b' }, f.host);
    reject(new Error('tab-a cleanup failed'));
    await Promise.resolve();
    expect(f.host.error).not.toHaveBeenCalled();
    expect(f.host.cleanupError).toHaveBeenCalledWith(
      expect.objectContaining({ tabId: 'tab-a' }), 'tab-a cleanup failed');
    replacement();
  });
});
