/**
 * MomentsPullToRefresh.tsx — Lightweight touch pull-to-refresh for the
 * Moments scroll surface.
 *
 * No third-party gesture library: the scroll container owns native momentum
 * scrolling, and this hook adds a small resistance-scaled pull indicator at
 * the top. Once released past the threshold it runs the same runtime retry as
 * the blocking error panel's "Try again" action.
 *
 * The gesture listener is registered non-passive so an active pull can
 * suppress the native rubber-band; ordinary scrolling is untouched.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Icon } from '@peers-touch/ui';

import { useMobileI18n } from '../../app/mobileI18n';

export const PULL_REFRESH_THRESHOLD = 56;
export const PULL_REFRESH_SETTLED_HEIGHT = 44;
const PULL_MAX_DISTANCE = 76;
const PULL_RESISTANCE = 0.45;

/** Resistance-scaled pull distance in px; never negative or beyond the cap. */
export function resistPullDistance(rawDeltaY: number): number {
  if (!Number.isFinite(rawDeltaY) || rawDeltaY <= 0) return 0;
  return Math.min(PULL_MAX_DISTANCE, rawDeltaY * PULL_RESISTANCE);
}

export interface MomentsPullToRefreshApi {
  readonly distance: number;
  readonly dragging: boolean;
  readonly refreshing: boolean;
  readonly armed: boolean;
  readonly triggerRefresh: () => void;
}

export function useMomentsPullToRefresh(
  scrollElement: HTMLElement | null,
  refresh: () => Promise<boolean> | boolean,
): MomentsPullToRefreshApi {
  const [distance, setDistance] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const distanceRef = useRef(0);
  const refreshingRef = useRef(false);
  const trackingRef = useRef(false);
  const startYRef = useRef(0);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  const applyDistance = useCallback((next: number) => {
    distanceRef.current = next;
    setDistance(next);
  }, []);

  const triggerRefresh = useCallback(() => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    applyDistance(PULL_REFRESH_SETTLED_HEIGHT);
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
      // The pull is at the scroll boundary: own the gesture to avoid the
      // native rubber-band fighting the indicator.
      event.preventDefault();
      setDragging(true);
      applyDistance(resistPullDistance(rawDelta));
    };

    const finishPull = () => {
      if (!trackingRef.current) return;
      trackingRef.current = false;
      setDragging(false);
      if (distanceRef.current >= PULL_REFRESH_THRESHOLD) {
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
    armed: distance >= PULL_REFRESH_THRESHOLD,
    triggerRefresh,
  };
}

interface MomentsPullIndicatorProps {
  readonly distance: number;
  readonly dragging: boolean;
  readonly refreshing: boolean;
  readonly armed: boolean;
}

export function MomentsPullIndicator({
  distance,
  dragging,
  refreshing,
  armed,
}: MomentsPullIndicatorProps) {
  const { t } = useMobileI18n();
  const label = refreshing
    ? t('mobile.moments.feed.refreshing')
    : t('mobile.moments.feed.refresh');

  return (
    <div
      className="moments-pull"
      data-refreshing={refreshing || undefined}
      style={{
        height: `${distance}px`,
        transition: dragging ? 'none' : 'height 220ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      aria-hidden={distance === 0 && !refreshing}
    >
      <span
        className={[
          'moments-pull__chip',
          refreshing ? 'moments-pull__chip--refreshing' : '',
          armed ? 'moments-pull__chip--armed' : '',
        ].filter(Boolean).join(' ')}
        role="status"
        aria-label={label}
      >
        {refreshing ? (
          <Icon iconId="refresh-cw" size={18} className="moments-pull__spinner" />
        ) : (
          <Icon
            iconId="chevron-down"
            size={18}
            className={`moments-pull__arrow${armed ? ' moments-pull__arrow--armed' : ''}`}
          />
        )}
      </span>
    </div>
  );
}
