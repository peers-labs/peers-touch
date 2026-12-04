import { useLayoutEffect, type ReactNode } from 'react';
import { nextPaint, releaseLoading } from './loadingSurface';

/** Report a real React commit; Share has no App lifecycle to release loading. */
export function BootstrapCommit({ children, standalone }: { children: ReactNode; standalone: boolean }) {
  useLayoutEffect(() => {
    window.__PT_BOOT_READY__?.();
    if (!standalone) return;
    const abort = new AbortController();
    void nextPaint(abort.signal).then(() => nextPaint(abort.signal)).then(() => {
      if (!abort.signal.aborted) releaseLoading();
    }).catch(error => {
      if (!abort.signal.aborted) window.__PT_BOOT_ERROR__?.(String(error));
    });
    return () => abort.abort();
  }, [standalone]);
  return children;
}
