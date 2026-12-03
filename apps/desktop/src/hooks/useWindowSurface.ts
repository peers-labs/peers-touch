import { useLayoutEffect, useRef, useState } from 'react';
import { api } from '../services/desktop_api';
import { coverLoading, failLoading, nextPaint, releaseLoading } from '../kernel/loadingSurface';
import { log } from '../utils/logger';
import { useMediaQuery } from './useMediaQuery';
import type { AppState } from '../types/navigation';

type WindowSurface = 'auth' | 'ready';

/** Loading carries no geometry decision, including on renderer reload. */
export function surfaceForViewState(viewState: AppState): WindowSurface | null {
  if (viewState === 'resuming') return null;
  return viewState === 'ready' ? 'ready' : 'auth';
}

export function useWindowSurface(viewState: AppState): { contentSurface: WindowSurface | null } {
  const target = surfaceForViewState(viewState);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [settled, setSettled] = useState<WindowSurface | null>(null);
  const [retry, setRetry] = useState(0);
  const epoch = useRef(0);

  useLayoutEffect(() => {
    const current = ++epoch.current;
    const abort = new AbortController();
    // Cover before this React commit can paint. Never recreate a spinner.
    coverLoading();
    setSettled(null);
    if (!target) return () => abort.abort();

    void (async () => {
      try {
        await nextPaint(abort.signal);
        if (target === 'ready') await api.nativeWindowApplyReadySurface(reducedMotion);
        else await api.nativeWindowApplyAuthSurface(reducedMotion);
        if (abort.signal.aborted || epoch.current !== current) return;
        setSettled(target);
      } catch (error) {
        if (abort.signal.aborted || epoch.current !== current) return;
        log.error('app', 'native window surface apply failed', { error });
        failLoading(error, () => setRetry(value => value + 1));
      }
    })();
    return () => abort.abort();
  }, [target, reducedMotion, retry]);

  useLayoutEffect(() => {
    if (!settled || settled !== target) return;
    const abort = new AbortController();
    // Destination has committed beneath the same opaque HTML surface.
    // Two real frames let WebKit lay out and paint before the exit fade.
    void (async () => {
      try {
        await nextPaint(abort.signal);
        await nextPaint(abort.signal);
        if (!abort.signal.aborted) releaseLoading();
      } catch (error) {
        if (!abort.signal.aborted) failLoading(error, () => setRetry(value => value + 1));
      }
    })();
    return () => abort.abort();
  }, [settled, target]);

  return { contentSurface: settled === target ? settled : null };
}
