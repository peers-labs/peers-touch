import { useEffect, type RefObject } from 'react';
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';

/**
 * Settings-scoped window floor. The global shell floor stays 320 (login and
 * the other responsive surfaces keep their narrow-width motion); only while
 * the Settings surface is actually visible does the desktop window enforce a
 * width that keeps its group tabs, section rail and content usable.
 */
export const SETTINGS_MIN_WIDTH = 760;
export const SETTINGS_MIN_HEIGHT = 560;
export const SHELL_MIN_WIDTH = 320;
export const SHELL_MIN_HEIGHT = 440;

function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function applyMinimum(width: number, height: number): Promise<void> {
  if (!inTauri()) return;
  try {
    await getCurrentWindow().setMinSize(new LogicalSize(width, height));
  } catch {
    // Non-Tauri hosts (web preview / SSR / unit tests) have no window control.
  }
}

/**
 * Applies the settings floor while `root` has visible rects and restores the
 * shell floor when Settings is hidden or unmounted. Settings is kept mounted
 * by the page host, so visibility (not mount) drives the constraint.
 */
export function useSettingsWindowMinimum(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = rootRef.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;

    let active = false;
    const update = (visible: boolean) => {
      if (visible === active) return;
      active = visible;
      void applyMinimum(
        visible ? SETTINGS_MIN_WIDTH : SHELL_MIN_WIDTH,
        visible ? SETTINGS_MIN_HEIGHT : SHELL_MIN_HEIGHT,
      );
    };

    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      update(Boolean(entry?.isIntersecting) && element.getClientRects().length > 0);
    }, { threshold: 0 });
    observer.observe(element);
    update(element.getClientRects().length > 0);

    return () => {
      observer.disconnect();
      void applyMinimum(SHELL_MIN_WIDTH, SHELL_MIN_HEIGHT);
    };
  }, [rootRef]);
}
