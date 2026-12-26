import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  registerNativeSurface,
  resetNativeSurfaceRegistry,
  setActiveNativeSurface,
} from './nativeSurfaceRegistry';

describe('nativeSurfaceRegistry active-page authority', () => {
  beforeEach(() => resetNativeSurfaceRegistry());

  it('applies the current active id to a surface at registration', () => {
    setActiveNativeSurface('applet:a');
    const a = { setVisible: vi.fn() };
    registerNativeSurface('applet:a', a);
    expect(a.setVisible).toHaveBeenCalledWith(true);

    const b = { setVisible: vi.fn() };
    registerNativeSurface('applet:b', b);
    expect(b.setVisible).toHaveBeenCalledWith(false);
  });

  it('shows only the selected surface and hides all others on change', () => {
    const a = { setVisible: vi.fn() };
    const b = { setVisible: vi.fn() };
    registerNativeSurface('applet:a', a);
    registerNativeSurface('applet:b', b);

    setActiveNativeSurface('applet:a');
    expect(a.setVisible).toHaveBeenLastCalledWith(true);
    expect(b.setVisible).toHaveBeenLastCalledWith(false);

    setActiveNativeSurface(null);
    expect(a.setVisible).toHaveBeenLastCalledWith(false);
    expect(b.setVisible).toHaveBeenLastCalledWith(false);
  });

  it('does not re-command surfaces when the active id is unchanged', () => {
    const a = { setVisible: vi.fn() };
    registerNativeSurface('applet:a', a); // initial authority is null -> hidden
    setActiveNativeSurface('applet:a'); // change -> shown
    expect(a.setVisible).toHaveBeenCalledTimes(2);
    setActiveNativeSurface('applet:a'); // same id -> no-op
    expect(a.setVisible).toHaveBeenCalledTimes(2);
  });

  it('keeps and hides every surface registered under the same id (no orphan overwrite)', () => {
    setActiveNativeSurface('applet:a');
    const first = { setVisible: vi.fn() };
    const second = { setVisible: vi.fn() };
    const disposeFirst = registerNativeSurface('applet:a', first);
    registerNativeSurface('applet:a', second);

    // Both duplicate surfaces are shown while the page is active.
    expect(first.setVisible).toHaveBeenLastCalledWith(true);
    expect(second.setVisible).toHaveBeenLastCalledWith(true);

    // Leaving to a non-applet route must hide BOTH, including the earlier
    // registration that a key-to-one-slot map would have overwritten.
    setActiveNativeSurface(null);
    expect(first.setVisible).toHaveBeenLastCalledWith(false);
    expect(second.setVisible).toHaveBeenLastCalledWith(false);

    // Disposing the first entry must not stop commands to the second.
    disposeFirst();
    setActiveNativeSurface('applet:a');
    expect(second.setVisible).toHaveBeenLastCalledWith(true);
    expect(first.setVisible).toHaveBeenLastCalledWith(false);
  });

  it('stops commanding a surface after disposer', () => {
    setActiveNativeSurface('applet:a');
    const a = { setVisible: vi.fn() };
    const dispose = registerNativeSurface('applet:a', a);
    expect(a.setVisible).toHaveBeenCalledTimes(1); // registration applies active state
    dispose();
    setActiveNativeSurface('applet:b');
    expect(a.setVisible).toHaveBeenCalledTimes(1); // no further commands
  });
});
