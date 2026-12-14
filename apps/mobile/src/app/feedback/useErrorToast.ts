import { useEffect, useRef } from 'react';

import { notifyError, notifyWarning } from './mobileFeedback';

type ErrorTone = 'error' | 'warning';

/**
 * Bridges a transient, already-localized error string into the single global
 * floating feedback channel.
 *
 * Mobile must have exactly one error presentation: the peers-ui toast host.
 * In-flow error banners push content and drift in style between pages, so
 * callers keep their error state as the source of truth (retry/clear/testing)
 * but render it through this hook instead of an inline banner. The toast never
 * occupies layout.
 *
 * The notification fires only when the message identity changes to a new
 * non-empty value. Clearing the error ('' / null) rearms it, so a repeated
 * failure with the same message is announced again.
 */
export function useErrorToast(
  error: string | null | undefined,
  options?: { tone?: ErrorTone; duration?: number },
): void {
  const tone = options?.tone ?? 'error';
  const duration = options?.duration;
  const lastAnnounced = useRef<string | null>(null);

  useEffect(() => {
    const message = error?.trim();
    if (!message) {
      lastAnnounced.current = null;
      return;
    }
    if (lastAnnounced.current === message) return;
    lastAnnounced.current = message;
    if (tone === 'warning') {
      notifyWarning(message, duration);
    } else {
      notifyError(message, duration);
    }
  }, [error, tone, duration]);
}
