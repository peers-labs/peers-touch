/**
 * Pure geometry for positioning a Tauri child webview over its React slot.
 *
 * The native child webview is positioned in logical pixels relative to the
 * hosting window; `getBoundingClientRect()` already reports CSS (logical)
 * pixels relative to the main webview viewport, which is the same origin on
 * the overlay-title-bar macOS configuration this shell ships.
 */

export interface WebRendererBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Round and clamp a DOM rect to non-negative finite logical bounds. */
export function boundsFromRect(rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>): WebRendererBounds {
  const round = (value: number): number => Math.max(0, Math.round(value));
  return {
    x: round(rect.left),
    y: round(rect.top),
    width: round(rect.width),
    height: round(rect.height),
  };
}

/** Read the current slot bounds; returns null when the slot has no size yet. */
export function readSlotBounds(element: HTMLElement | null): WebRendererBounds | null {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return boundsFromRect(rect);
}
