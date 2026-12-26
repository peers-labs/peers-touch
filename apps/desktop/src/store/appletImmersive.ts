import { create } from 'zustand';

/**
 * Shell-level immersion for an open applet runtime.
 *
 * The runtime page owns its local `immersive` flag (which hides the applet
 * SubBar), but a true full-window surface must also collapse the outer
 * 60px navigation rail owned by {@link ReadyView}/{@link GlobalLayout}. This
 * tiny ephemeral store is the single bridge between the page and the shell
 * frame. It is intentionally not persisted: immersion always starts off on a
 * fresh applet open.
 */
interface AppletImmersiveState {
  /** Applet currently driving shell immersion; null when the rail is shown. */
  readonly appletId: string | null;
  readonly active: boolean;
  enter: (appletId: string) => void;
  exit: () => void;
}

export const useAppletImmersive = create<AppletImmersiveState>((set) => ({
  appletId: null,
  active: false,
  enter: (appletId) => set({ appletId, active: true }),
  exit: () => set({ appletId: null, active: false }),
}));
