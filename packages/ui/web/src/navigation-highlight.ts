/**
 * Generic cross-surface navigation highlight.
 *
 * A navigation action may target a stable selector. Once the destination
 * surface renders the target, call {@link pulseNavigationTarget} (or
 * {@link pulseNavigationSelector}) to draw attention with a short
 * border/ring "breathing" animation. The visual is the `.pt-nav-highlight`
 * class plus the `pt-nav-highlight-breathe` keyframes in styles.css; it uses a
 * box-shadow ring so it never changes layout. Framework-agnostic.
 */

export const NAV_HIGHLIGHT_CLASS = 'pt-nav-highlight';

/** Number of breathing cycles. */
export const NAV_HIGHLIGHT_CYCLES = 3;

/** One breathe in + out, in milliseconds (kept in sync with the CSS). */
export const NAV_HIGHLIGHT_CYCLE_MS = 620;

export const NAV_HIGHLIGHT_DURATION_MS = NAV_HIGHLIGHT_CYCLES * NAV_HIGHLIGHT_CYCLE_MS;

export interface PulseNavigationOptions {
  cycles?: number;
  scroll?: boolean;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Apply the breathing highlight and remove it after the cycles finish. */
export function pulseNavigationTarget(
  element: HTMLElement | null | undefined,
  options: PulseNavigationOptions = {},
): boolean {
  if (!element || !element.isConnected) return false;

  const { cycles = NAV_HIGHLIGHT_CYCLES, scroll = true } = options;
  const durationMs = cycles * NAV_HIGHLIGHT_CYCLE_MS;

  element.classList.remove(NAV_HIGHLIGHT_CLASS);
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
    if (!event.animationName.includes('pt-nav-highlight')) return;
    element.removeEventListener('animationend', onAnimationEnd);
    cleanup();
  };
  element.addEventListener('animationend', onAnimationEnd);
  window.setTimeout(() => {
    element.removeEventListener('animationend', onAnimationEnd);
    cleanup();
  }, durationMs + 240);

  return true;
}

export interface PulseSelectorOptions extends PulseNavigationOptions {
  root?: ParentNode | null;
  timeoutMs?: number;
  intervalMs?: number;
}

/** Resolve a selector after render and pulse it; returns a cancel function. */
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

  timer = window.setTimeout(attempt, 0);

  return () => {
    cancelled = true;
    if (timer !== undefined) window.clearTimeout(timer);
  };
}
