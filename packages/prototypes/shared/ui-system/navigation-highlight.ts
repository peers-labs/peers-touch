/**
 * Generic cross-surface navigation highlight.
 *
 * A navigation request may carry a `highlightSelector` (a stable CSS selector
 * or `[data-...]` key). Once the destination surface has rendered the target,
 * call {@link pulseNavigationTarget} (or {@link pulseNavigationSelector}) to
 * draw the destination's attention with a short border/ring "breathing"
 * animation. The mechanism is framework-agnostic and shared by Settings, the
 * Agent profile, the market, and any future jump source.
 *
 * The visual itself is the `.sk-nav-highlight` class plus the
 * `sk-nav-highlight-breathe` keyframes in `design-directions.css`; it uses a
 * box-shadow ring so it never changes layout or causes the page to shift.
 */

export const NAV_HIGHLIGHT_CLASS = 'sk-nav-highlight';

/** Number of breathing cycles. */
export const NAV_HIGHLIGHT_CYCLES = 3;

/** One breathe in + out, in milliseconds (kept in sync with the CSS keyframes). */
export const NAV_HIGHLIGHT_CYCLE_MS = 620;

export const NAV_HIGHLIGHT_DURATION_MS = NAV_HIGHLIGHT_CYCLES * NAV_HIGHLIGHT_CYCLE_MS;

export interface PulseNavigationOptions {
  /** Override the number of cycles (defaults to {@link NAV_HIGHLIGHT_CYCLES}). */
  cycles?: number;
  /** Scroll the target into view. Defaults to true. */
  scroll?: boolean;
  /** Respect prefers-reduced-motion by skipping smooth scroll. Defaults to true. */
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Apply the breathing highlight to one element and remove it after the cycles
 * finish. Re-triggering on the same element restarts the animation.
 * Returns false when the element is missing.
 */
export function pulseNavigationTarget(
  element: HTMLElement | null | undefined,
  options: PulseNavigationOptions = {},
): boolean {
  if (!element || !element.isConnected) return false;

  const { cycles = NAV_HIGHLIGHT_CYCLES, scroll = true } = options;
  const durationMs = cycles * NAV_HIGHLIGHT_CYCLE_MS;

  element.classList.remove(NAV_HIGHLIGHT_CLASS);
  // Force a style recalc so removing + re-adding restarts the CSS animation.
  void element.getBoundingClientRect();
  element.classList.add(NAV_HIGHLIGHT_CLASS);

  if (scroll) {
    element.scrollIntoView({
      block: 'center',
      inline: 'nearest',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }

  const cleanup = () => element.classList.remove(NAV_HIGHLIGHT_CLASS);
  const onAnimationEnd = (event: AnimationEvent) => {
    if (!event.animationName.includes('sk-nav-highlight')) return;
    element.removeEventListener('animationend', onAnimationEnd);
    cleanup();
  };
  element.addEventListener('animationend', onAnimationEnd);
  // Fallback for environments where animationend does not fire (e.g. reduced
  // motion keeps the class static); always release the class.
  window.setTimeout(() => {
    element.removeEventListener('animationend', onAnimationEnd);
    cleanup();
  }, durationMs + 240);

  return true;
}

export interface PulseSelectorOptions extends PulseNavigationOptions {
  /** Search only inside this root (e.g. the active surface pane). */
  root?: ParentNode | null;
  /** How long to wait for the target to render, in ms. Defaults to 1600. */
  timeoutMs?: number;
  /** Poll interval in ms. Defaults to 60. */
  intervalMs?: number;
}

/**
 * Resolve a selector after the destination renders (section switch, tab
 * mount, etc.) and pulse it. Returns a cancel function for unmount/navigation
 * changes.
 */
export function pulseNavigationSelector(
  selector: string,
  options: PulseSelectorOptions = {},
): () => void {
  const { root, timeoutMs = 1600, intervalMs = 60, ...pulseOptions } = options;
  const scope: ParentNode = root ?? document;
  const startedAt = Date.now();
  let timer: number | undefined;
  let cancelled = false;

  const attempt = () => {
    if (cancelled) return;
    const element = scope.querySelector<HTMLElement>(selector);
    if (element && element.isConnected) {
      pulseNavigationTarget(element, pulseOptions);
      return;
    }
    if (Date.now() - startedAt >= timeoutMs) return;
    timer = window.setTimeout(attempt, intervalMs);
  };

  // Start on the next frame so a just-committed navigation can paint.
  timer = window.setTimeout(attempt, 0);

  return () => {
    cancelled = true;
    if (timer !== undefined) window.clearTimeout(timer);
  };
}
