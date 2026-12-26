// The HTML node outlives React commits and renderer surface transitions.
// Retaining it also retains the ring's animation phase.
function surface(): HTMLElement | null {
  return document.getElementById('pt-boot-fallback');
}

/** Release is a lifecycle state; the animation node remains in the document. */
export function loadingIsReleased(): boolean {
  const element = surface();
  return !element || element.hasAttribute('data-hidden');
}

export function coverLoading(): void {
  const element = surface();
  if (!element) return;
  const theme = document.querySelector('.pt-ui.ds-theme');
  if (theme) {
    const tokens = getComputedStyle(theme);
    for (const name of ['canvas', 'text', 'border', 'accent']) {
      const value = tokens.getPropertyValue(`--pt-${name}`).trim();
      if (value) element.style.setProperty(`--pt-boot-${name}`, value);
    }
  }
  element.removeAttribute('data-hidden');
  element.removeAttribute('aria-hidden');
  element.setAttribute('aria-busy', 'true');
  element.dataset.ptSurfaceVeil = 'covering';
  const loading = document.getElementById('pt-boot-loading');
  const error = document.getElementById('pt-boot-error');
  if (loading) loading.style.display = '';
  if (error) error.style.display = '';
}

export function releaseLoading(): void {
  const element = surface();
  if (!element) return;
  element.setAttribute('data-hidden', '');
  element.setAttribute('aria-hidden', 'true');
  element.setAttribute('aria-busy', 'false');
  element.dataset.ptSurfaceVeil = 'leaving';
}

export function failLoading(error: unknown, retry: () => void): void {
  surface()?.removeAttribute('data-hidden');
  surface()?.removeAttribute('aria-hidden');
  surface()?.setAttribute('aria-busy', 'false');
  window.__PT_BOOT_ERROR__?.(error instanceof Error ? error.message : String(error));
  const button = document.querySelector<HTMLButtonElement>('#pt-boot-error button');
  if (button) button.onclick = retry;
}

/** Grace window for a visible document to produce a real paint frame. */
const PAINT_STALL_MS = 2000;

/**
 * Wait for one real paint frame. A hidden document has rAF suspended by the
 * compositor, so the stall deadline is armed only while the document is
 * visible; becoming visible again re-arms the frame request and deadline. A
 * visible document that still produces no frame within the grace window is a
 * genuine stall and rejects, so suspension never masquerades as a painted shell
 * and a hidden window never false-fails the boot gate.
 */
export function nextPaint(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error('paint cancelled')); return; }

    let frame = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    const detach = () => {
      if (timeout !== undefined) clearTimeout(timeout);
      cancelAnimationFrame(frame);
      signal.removeEventListener('abort', onAbort);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      detach();
      if (error) reject(error);
      else resolve();
    };
    const onAbort = () => finish(new Error('paint cancelled'));
    const onVisibilityChange = () => arm();

    // Arm the frame request and stall deadline only for a visible surface.
    const arm = () => {
      if (timeout !== undefined) clearTimeout(timeout);
      cancelAnimationFrame(frame);
      if (document.visibilityState !== 'visible') return;
      timeout = setTimeout(
        () => finish(new Error('Window painting paused; retry when the window is visible.')),
        PAINT_STALL_MS,
      );
      frame = requestAnimationFrame(() => finish());
    };

    signal.addEventListener('abort', onAbort, { once: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    arm();
  });
}
