// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ setMinSize: vi.fn() }));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setMinSize: mocks.setMinSize }),
  LogicalSize: class LogicalSize {
    constructor(public width: number, public height: number) {}
  },
}));

import {
  SHELL_MIN_HEIGHT,
  SHELL_MIN_WIDTH,
  SETTINGS_MIN_HEIGHT,
  SETTINGS_MIN_WIDTH,
  useSettingsWindowMinimum,
} from './useSettingsWindowMinimum';

let ioCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
class MockIntersectionObserver {
  constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
    ioCallback = callback;
  }
  observe() {}
  unobserve() {}
  disconnect() { ioCallback = null; }
}

function Harness() {
  const ref = useRef<HTMLDivElement>(null);
  useSettingsWindowMinimum(ref);
  return <div ref={ref} data-testid="settings-root" />;
}

describe('useSettingsWindowMinimum', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    mocks.setMinSize.mockReset();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('enforces the settings floor while visible and restores the shell floor when hidden', async () => {
    await act(async () => root.render(<Harness />));
    const el = host.querySelector('[data-testid="settings-root"]')!;
    // jsdom reports zero rects by default: no constraint until visible.
    expect(mocks.setMinSize).not.toHaveBeenCalled();

    el.getClientRects = () => [{} as DOMRect] as unknown as DOMRectList;
    await act(async () => {
      ioCallback?.([{ isIntersecting: true }]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.setMinSize).toHaveBeenCalledWith(
      expect.objectContaining({ width: SETTINGS_MIN_WIDTH, height: SETTINGS_MIN_HEIGHT }),
    );

    await act(async () => {
      ioCallback?.([{ isIntersecting: false }]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.setMinSize).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: SHELL_MIN_WIDTH, height: SHELL_MIN_HEIGHT }),
    );
  });

  it('restores the shell floor on unmount', async () => {
    await act(async () => root.render(<Harness />));
    const el = host.querySelector('[data-testid="settings-root"]')!;
    el.getClientRects = () => [{} as DOMRect] as unknown as DOMRectList;
    await act(async () => {
      ioCallback?.([{ isIntersecting: true }]);
      await Promise.resolve();
    });
    await act(async () => root.unmount());
    expect(mocks.setMinSize).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: SHELL_MIN_WIDTH, height: SHELL_MIN_HEIGHT }),
    );
  });
});
