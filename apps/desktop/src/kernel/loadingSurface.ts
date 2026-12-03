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

/** A real paint opportunity; suspension cannot masquerade as a painted shell. */
export function nextPaint(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error('paint cancelled')); return; }
    let frame = 0;
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
      signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve();
    };
    const abort = () => finish(new Error('paint cancelled'));
    const timeout = setTimeout(() => finish(new Error('Window painting paused; retry when the window is visible.')), 2000);
    signal.addEventListener('abort', abort, { once: true });
    frame = requestAnimationFrame(() => finish());
  });
}
