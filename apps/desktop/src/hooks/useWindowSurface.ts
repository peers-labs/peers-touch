import { useEffect, useRef, useState } from 'react';
import { api } from '../services/desktop_api';
import { log } from '../utils/logger';
import { useMediaQuery } from './useMediaQuery';
import type { AppState } from '../types/navigation';

// Matches the `.pt-surface-veil` opacity fade in northstar.css. Overlays may
// only cross-fade (never translate), per the surface motion contract.
const VEIL_FADE_MS = 160;

// Hard degradation guard: a normal transition finishes in a handful of frames.
// If a native command or frame callback ever stalls, release the veil anyway so
// the user is never trapped behind an opaque surface.
const VEIL_FORCE_RELEASE_MS = 2000;

// WebKit may suspend rAF in an occluded native window without changing the
// page's visibility state. A paint opportunity must not block native surface
// application; keep each barrier bounded and retire its unused callback.
const FRAME_OPPORTUNITY_MS = 100;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function') {
      setTimeout(resolve, 0);
      return;
    }
    let frameId: number | undefined;
    const finish = () => {
      clearTimeout(timer);
      if (frameId !== undefined) cancelAnimationFrame(frameId);
      resolve();
    };
    const timer = setTimeout(finish, FRAME_OPPORTUNITY_MS);
    frameId = requestAnimationFrame(finish);
  });
}

// The window only has two geometries: the compact auth surface (login and the
// resuming splash share it) and the expanded ready shell. Views within the same
// geometry family must not trigger a resize or flash the veil.
type WindowSurface = 'auth' | 'ready';

function surfaceForViewState(viewState: AppState): WindowSurface {
  return viewState === 'ready' ? 'ready' : 'auth';
}

export interface WindowSurfaceTransition {
  /** The boot veil is mounted and covering the window. */
  veilVisible: boolean;
  /** The veil is playing its opacity-only exit fade. */
  veilLeaving: boolean;
  /** The shell can mount after native confirmation or the veil failsafe. */
  readyShellMayMount: boolean;
}

// Drives native window geometry from the lifecycle surface while hiding the
// auth ↔ ready resize behind a boot veil. A transition runs only when the
// target geometry actually changes:
//   1. veil paints one opaque frame
//   2. native surface command applies the atomic frame
//   3. two frames let the WebView re-lay out at the final bounds
//   4. ready shell mounts behind the veil and commits one paint
//   5. the veil cross-fades out
// An epoch guard makes rapid/interrupted transitions safe, and a force-release
// timer plus per-command catch guarantee the veil can never trap the user.
export function useWindowSurface(viewState: AppState): WindowSurfaceTransition {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [veilVisible, setVeilVisible] = useState(false);
  const [veilLeaving, setVeilLeaving] = useState(false);
  const [readyShellMayMount, setReadyShellMayMount] = useState(false);

  const epochRef = useRef(0);
  // A renderer reload can inherit a ready-sized native window. Confirm the
  // first surface with its native owner instead of assuming the config size.
  const appliedSurfaceRef = useRef<WindowSurface | null>(null);
  // True while a transition is unfinished. An interrupted effect (StrictMode
  // remount, rapid view flip) leaves this true so the next run re-applies the
  // target geometry instead of assuming the previous frame landed.
  const inFlightRef = useRef(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const targetSurface = surfaceForViewState(viewState);

    // Stable geometry family (e.g. onboarding ↔ resuming) with nothing in
    // flight: no resize, no veil, no native command.
    if (!inFlightRef.current && targetSurface === appliedSurfaceRef.current) {
      return;
    }

    const epoch = ++epochRef.current;
    inFlightRef.current = true;
    appliedSurfaceRef.current = null;

    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
    setReadyShellMayMount(false);
    setVeilLeaving(false);
    setVeilVisible(true);

    let cancelled = false;
    let veilReleased = false;
    const schedule = (fn: () => void, ms: number) => {
      const id = setTimeout(() => {
        if (!cancelled && epoch === epochRef.current) fn();
      }, ms);
      timersRef.current.push(id);
    };
    // The veil is a UI safeguard. Its release cannot confirm native chrome.
    const failsafe = setTimeout(() => {
      if (cancelled || epoch !== epochRef.current) return;
      veilReleased = true;
      setReadyShellMayMount(targetSurface === 'ready');
      setVeilVisible(false);
      setVeilLeaving(false);
    }, VEIL_FORCE_RELEASE_MS);
    timersRef.current.push(failsafe);

    void (async () => {
      // Let the veil paint an opaque frame before any native geometry work.
      await nextFrame();
      if (cancelled || epoch !== epochRef.current) return;
      try {
        if (targetSurface === 'ready') {
          await api.nativeWindowApplyReadySurface();
        } else {
          await api.nativeWindowApplyAuthSurface();
        }
      } catch (error) {
        log.error('app', 'native window surface apply failed', { error });
        if (!cancelled && epoch === epochRef.current) inFlightRef.current = false;
        return;
      }
      if (cancelled || epoch !== epochRef.current) return;
      appliedSurfaceRef.current = targetSurface;
      if (veilReleased) {
        inFlightRef.current = false;
        return;
      }
      // The native frame commits before the command resolves; two frames give
      // the WebView time to re-lay out at the final bounds so nothing mounts at
      // an intermediate width.
      await nextFrame();
      await nextFrame();
      if (cancelled || epoch !== epochRef.current) return;

      if (targetSurface === 'ready') {
        // Mount the heavy shell behind the opaque veil, then wait for its first
        // commit before fading, so a half-laid-out shell is never revealed.
        setReadyShellMayMount(true);
        await nextFrame();
        if (cancelled || epoch !== epochRef.current) return;
      } else {
        setReadyShellMayMount(false);
      }

      inFlightRef.current = false;
      if (veilReleased) return;
      clearTimeout(failsafe);
      setVeilLeaving(true);
      const fadeMs = reducedMotion ? 0 : VEIL_FADE_MS;
      schedule(() => {
        setVeilVisible(false);
        setVeilLeaving(false);
      }, fadeMs);
    })();

    return () => {
      cancelled = true;
      // Keep inFlightRef set on interruption so the replacement effect
      // re-applies the target geometry rather than no-opping.
    };
  }, [viewState, reducedMotion]);

  useEffect(() => () => {
    timersRef.current.forEach(clearTimeout);
  }, []);

  return { veilVisible, veilLeaving, readyShellMayMount };
}
