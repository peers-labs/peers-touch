import { beforeEach, describe, expect, it } from 'vitest';
import { useAppletImmersive } from './appletImmersive';

describe('appletImmersive store', () => {
  beforeEach(() => {
    useAppletImmersive.getState().exit();
  });

  it('starts inactive with no applet', () => {
    const state = useAppletImmersive.getState();
    expect(state.active).toBe(false);
    expect(state.appletId).toBeNull();
  });

  it('enters for a specific applet and exits back to the rail', () => {
    useAppletImmersive.getState().enter('peers.dashboard');
    expect(useAppletImmersive.getState()).toMatchObject({
      active: true,
      appletId: 'peers.dashboard',
    });

    useAppletImmersive.getState().exit();
    expect(useAppletImmersive.getState()).toMatchObject({ active: false, appletId: null });
  });

  it('re-entering with another applet replaces the owner', () => {
    useAppletImmersive.getState().enter('a');
    useAppletImmersive.getState().enter('b');
    expect(useAppletImmersive.getState().appletId).toBe('b');
  });
});
