import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';

import type { BrowserSurfaceShortcut } from '@peers-touch/ui-composite';

interface NativeEvent {
  sessionId: string;
  tabId: string;
  kind: string;
  action?: BrowserSurfaceShortcut;
  error?: string;
}
let shortcutId = 0;
export function useNativeBrowserEvents(sessionId: string | undefined, tabId: string | undefined) {
  const [state, setState] = useState<{
    sessionId?: string; tabId?: string; error?: string; controlRequired?: boolean;
    shortcut?: { id: number; action: BrowserSurfaceShortcut };
  }>({});
  useEffect(() => {
    if (!sessionId || !tabId) return;
    let disposed = false;
    const subscription = listen<NativeEvent>('embedded-browser://event', ({ payload }) => {
      if (disposed || payload.sessionId !== sessionId || payload.tabId !== tabId) return;
      if (payload.kind === 'shortcut' && payload.action) {
        setState({ sessionId, tabId, shortcut: { id: ++shortcutId, action: payload.action } });
      } else if (payload.kind === 'navigation') {
        // Page failures live in worker tab metadata, independent of this
        // active-view shortcut subscription and its mount lifetime.
        setState({ sessionId, tabId });
      } else if (payload.kind === 'control-required') {
        setState({ sessionId, tabId, controlRequired: true });
      }
    });
    void subscription.catch((reason: unknown) => {
      if (!disposed) setState({ sessionId, tabId, error: String(reason) });
    });
    return () => { disposed = true; void subscription.then(unlisten => unlisten(), () => undefined); };
  }, [sessionId, tabId]);
  return state.sessionId === sessionId && state.tabId === tabId ? state : {};
}
