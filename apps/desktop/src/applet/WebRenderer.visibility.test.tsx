// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebRenderer } from './WebRenderer';
import {
  resetNativeSurfaceRegistry,
  setActiveNativeSurface,
} from './nativeSurfaceRegistry';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface MockHandle {
  show: ReturnType<typeof vi.fn>;
  hide: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  setPosition: ReturnType<typeof vi.fn>;
  setSize: ReturnType<typeof vi.fn>;
}

const native = vi.hoisted(() => ({ handles: [] as MockHandle[] }));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => 'ok'),
}));

vi.mock('@tauri-apps/api/webview', () => ({
  Webview: class MockWebview {
    show = vi.fn(async () => undefined);
    hide = vi.fn(async () => undefined);
    close = vi.fn(async () => undefined);
    setPosition = vi.fn(async () => undefined);
    setSize = vi.fn(async () => undefined);
    once = vi.fn((event: string, callback?: () => void) => {
      if (event === 'tauri://created' && callback) queueMicrotask(callback);
    });
    constructor(_window: unknown, _label: string, _options: Record<string, unknown>) {
      native.handles.push(this as unknown as MockHandle);
    }
  },
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onResized: vi.fn(async () => vi.fn()),
  }),
}));

vi.mock('@tauri-apps/api/dpi', () => ({
  LogicalPosition: class LogicalPosition {},
  LogicalSize: class LogicalSize {},
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const URL = 'http://127.0.0.1:18680/dashboard';
const SURFACE_ID = 'applet:station.dashboard';

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

describe('WebRenderer native surface lifecycle', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    native.handles.length = 0;
    resetNativeSurfaceRegistry();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    resetNativeSurfaceRegistry();
    vi.clearAllMocks();
  });

  it('hides a webview registered while its route is inactive', async () => {
    setActiveNativeSurface(null);
    await act(async () => {
      root.render(<WebRenderer url={URL} label="station.dashboard" surfaceId={SURFACE_ID} />);
    });
    await settle();

    expect(native.handles).toHaveLength(1);
    expect(native.handles[0].hide).toHaveBeenCalled();
    expect(native.handles[0].show).not.toHaveBeenCalled();
  });

  it('is shown by the active-page authority and hidden when another route wins', async () => {
    setActiveNativeSurface(SURFACE_ID);
    await act(async () => {
      root.render(<WebRenderer url={URL} label="station.dashboard" surfaceId={SURFACE_ID} />);
    });
    await settle();

    const handle = native.handles[0];
    expect(handle.show).toHaveBeenCalledTimes(1);

    // Navigate to Chat/Plugins: bridge reports a non-applet page -> all hidden.
    await act(async () => {
      setActiveNativeSurface(null);
    });
    expect(handle.hide).toHaveBeenCalledTimes(1);

    // Return to the dashboard route.
    await act(async () => {
      setActiveNativeSurface(SURFACE_ID);
    });
    expect(handle.show).toHaveBeenCalledTimes(2);
  });

  it('hides every other surface when a different applet becomes active', async () => {
    setActiveNativeSurface(SURFACE_ID);
    await act(async () => {
      root.render(<WebRenderer url={URL} label="station.dashboard" surfaceId={SURFACE_ID} />);
    });
    await settle();
    const dashboard = native.handles[0];

    await act(async () => {
      setActiveNativeSurface('applet:peers.note');
    });
    expect(dashboard.hide).toHaveBeenCalledTimes(1);
  });

  it('closes the native webview on unmount so no surface survives the page', async () => {
    setActiveNativeSurface(SURFACE_ID);
    await act(async () => {
      root.render(<WebRenderer url={URL} label="station.dashboard" surfaceId={SURFACE_ID} />);
    });
    await settle();

    expect(native.handles).toHaveLength(1);
    expect(native.handles[0].close).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
    });
    expect(native.handles[0].close).toHaveBeenCalledTimes(1);
  });
});
