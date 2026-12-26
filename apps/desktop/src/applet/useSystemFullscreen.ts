import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * System (window-level) fullscreen for the applet runtime.
 *
 * Desktop runs inside Tauri, so it drives the native window fullscreen via
 * `@tauri-apps/api/window`. Plain-browser/preview contexts fall back to the
 * DOM Fullscreen API. The state is reconciled from the platform so native ESC
 * or a window-manager exit updates the UI instead of leaving the cluster stuck.
 */

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export interface SystemFullscreenController {
  readonly active: boolean;
  readonly enter: () => void;
  readonly exit: () => void;
}

export function useSystemFullscreen(): SystemFullscreenController {
  const [active, setActive] = useState(false);
  const activeRef = useRef(false);

  const syncFromPlatform = useCallback(async () => {
    try {
      if (isTauri()) {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const next = await getCurrentWindow().isFullscreen();
        activeRef.current = next;
        setActive(next);
        return;
      }
      const next = Boolean(document.fullscreenElement);
      activeRef.current = next;
      setActive(next);
    } catch {
      // Platform query unavailable; keep the last known state.
    }
  }, []);

  useEffect(() => {
    if (isTauri()) {
      let disposed = false;
      let unlisten: (() => void) | undefined;
      void import('@tauri-apps/api/window')
        .then(({ getCurrentWindow }) => getCurrentWindow().onResized(() => { void syncFromPlatform(); }))
        .then((un) => {
          if (disposed) un();
          else unlisten = un;
        })
        .catch(() => undefined);
      return () => {
        disposed = true;
        unlisten?.();
      };
    }
    const onChange = () => { void syncFromPlatform(); };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [syncFromPlatform]);

  const enter = useCallback(() => {
    activeRef.current = true;
    setActive(true);
    void (async () => {
      try {
        if (isTauri()) {
          const { getCurrentWindow } = await import('@tauri-apps/api/window');
          await getCurrentWindow().setFullscreen(true);
        } else {
          await document.documentElement.requestFullscreen?.();
        }
      } catch {
        // ACL/unsupported: revert the optimistic state; the in-app tier remains.
        activeRef.current = false;
        setActive(false);
      }
    })();
  }, []);

  const exit = useCallback(() => {
    activeRef.current = false;
    setActive(false);
    void (async () => {
      try {
        if (isTauri()) {
          const { getCurrentWindow } = await import('@tauri-apps/api/window');
          await getCurrentWindow().setFullscreen(false);
        } else if (document.fullscreenElement) {
          await document.exitFullscreen?.();
        }
      } catch {
        // Ignore exit failures; the platform event will reconcile.
      }
    })();
  }, []);

  return { active, enter, exit };
}
