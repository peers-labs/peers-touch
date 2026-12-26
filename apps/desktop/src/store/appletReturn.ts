import { create } from 'zustand';

/**
 * Where an applet runtime was launched from, so its close/back control can
 * return to the exact owner surface instead of always falling back to
 * Settings → Extensions.
 *
 * - `plugins` with `view: 'apps' | 'market'`: the intrinsic plugin module,
 *   whose Apps home and catalog are two transient views of the same route.
 * - `settings-extensions`: the installed extensions list.
 */
export type AppletReturnTarget =
  | { readonly kind: 'plugins'; readonly view: 'apps' | 'market' }
  | { readonly kind: 'settings-extensions' };

interface AppletReturnState {
  readonly entry: { readonly appletId: string; readonly target: AppletReturnTarget } | null;
  readonly pluginView: 'apps' | 'market' | null;
  record: (appletId: string, target: AppletReturnTarget) => void;
  consume: (appletId: string) => AppletReturnTarget | null;
  /** Consume the view the plugin module should mount with on its next open. */
  consumePluginView: () => 'apps' | 'market' | null;
}

export const useAppletReturn = create<AppletReturnState>((set, get) => ({
  entry: null,
  pluginView: null,
  record: (appletId, target) => set((state) => ({
    entry: { appletId, target },
    pluginView: target.kind === 'plugins' ? target.view : state.pluginView,
  })),
  consume: (appletId) => {
    const current = get().entry;
    if (!current || current.appletId !== appletId) return null;
    set({ entry: null });
    return current.target;
  },
  consumePluginView: () => {
    const view = get().pluginView;
    if (view) set({ pluginView: null });
    return view;
  },
}));
