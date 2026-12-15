/**
 * Generic touch pull-to-refresh hook.
 *
 * The scroll container keeps native momentum scrolling; this hook adds a
 * resistance-scaled pull at the top and invokes `onRefresh` once the pull
 * passes the threshold. The touchmove listener is non-passive only while a pull
 * is tracked at scrollTop === 0 so the native rubber-band does not fight the
 * indicator; ordinary scrolling is untouched.
 *
 * Framework-agnostic of product copy: callers own the indicator labels and the
 * refresh action. Used by Moments and any future mobile scroll surface.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export const PULL_TO_REFRESH_THRESHOLD = 56;
export const PULL_TO_REFRESH_SETTLED_HEIGHT = 44;
export const PULL_TO_REFRESH_MAX_DISTANCE = 76;
export const PULL_TO_REFRESH_RESISTANCE = 0.45;

/** Resistance-scaled pull distance in px; never negative or above the cap. */
export function resistPullDistance(rawDeltaY: number): number {
  if (!Number.isFinite(rawDeltaY) || rawDeltaY <= 0) return 0;
  return Math.min(
    PULL_TO_REFRESH_MAX_DISTANCE,
    rawDeltaY * PULL_TO_REFRESH_RESISTANCE,
  );
}

export interface PullToRefreshApi {
  readonly distance: number;
  readonly dragging: boolean;
  readonly refreshing: boolean;
  readonly armed: boolean;
  readonly triggerRefresh: () => void;
}

export function usePullToRefresh(
  scrollElement: HTMLElement | null,
  onRefresh: () => Promise<boolean | void> | boolean | void,
): PullToRefreshApi {
  const [distance, setDistance] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const distanceRef = useRef(0);
  const refreshingRef = useRef(false);
  const trackingRef = useRef(false);
  const startYRef = useRef(0);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;

  const applyDistance = useCallback((next: number) => {
    distanceRef.current = next;
    setDistance(next);
  }, []);

  const triggerRefresh = useCallback(() => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    applyDistance(PULL_TO_REFRESH_SETTLED_HEIGHT);
    void Promise.resolve()
      .then(() => refreshRef.current())
      .catch(() => false)
      .finally(() => {
        refreshingRef.current = false;
        setRefreshing(false);
        applyDistance(0);
      });
  }, [applyDistance]);

  useEffect(() => {
    const element = scrollElement;
    if (!element) return undefined;

    const onTouchStart = (event: TouchEvent) => {
      if (refreshingRef.current) return;
      const touch = event.touches[0];
      if (!touch) return;
      startYRef.current = touch.clientY;
      trackingRef.current = element.scrollTop <= 0;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!trackingRef.current || refreshingRef.current) return;
      const touch = event.touches[0];
      if (!touch) return;
      const rawDelta = touch.clientY - startYRef.current;
      if (element.scrollTop > 0) {
        trackingRef.current = false;
        applyDistance(0);
        return;
      }
      if (rawDelta <= 0) {
        applyDistance(0);
        return;
      }
      event.preventDefault();
      setDragging(true);
      applyDistance(resistPullDistance(rawDelta));
    };

    const finishPull = () => {
      if (!trackingRef.current) return;
      trackingRef.current = false;
      setDragging(false);
      if (distanceRef.current >= PULL_TO_REFRESH_THRESHOLD) {
        triggerRefresh();
      } else {
        applyDistance(0);
      }
    };

    const onTouchCancel = () => {
      trackingRef.current = false;
      setDragging(false);
      if (!refreshingRef.current) applyDistance(0);
    };

    element.addEventListener('touchstart', onTouchStart, { passive: true });
    element.addEventListener('touchmove', onTouchMove, { passive: false });
    element.addEventListener('touchend', finishPull, { passive: true });
    element.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', finishPull);
      element.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [scrollElement, applyDistance, triggerRefresh]);

  return {
    distance,
    dragging,
    refreshing,
    armed: distance >= PULL_TO_REFRESH_THRESHOLD,
    triggerRefresh,
  };
}
