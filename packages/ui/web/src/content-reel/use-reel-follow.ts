import { useCallback, useLayoutEffect, useRef, useState } from 'react';

const FOLLOW_THRESHOLD = 48;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Stick-to-bottom behavior for a streaming reel. While pinned, new content is
 * revealed; scrolling up unpins and the host can offer "jump to latest".
 */
export function useReelFollow(deps: unknown[], active = true) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  const onFollowChangeRef = useRef<((following: boolean) => void) | undefined>(undefined);

  const setFollowChangeHandler = useCallback((fn?: (following: boolean) => void) => {
    onFollowChangeRef.current = fn;
  }, []);

  const apply = useCallback((next: boolean) => {
    if (followingRef.current === next) return;
    followingRef.current = next;
    setFollowing(next);
    onFollowChangeRef.current?.(next);
  }, []);

  const scrollToLatest = useCallback((smooth: boolean) => {
    const el = scrollRef.current;
    if (!el) return;
    const behavior = smooth && !prefersReducedMotion() ? 'smooth' : 'auto';
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior });
    } else {
      // jsdom / older runtimes without scrollTo options support.
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    apply(distance <= FOLLOW_THRESHOLD);
  }, [apply]);

  const jumpToLatest = useCallback(() => {
    apply(true);
    requestAnimationFrame(() => scrollToLatest(true));
  }, [apply, scrollToLatest]);

  // Follow content updates. `deps` are the host's block/children identities.
  useLayoutEffect(() => {
    if (!active) return;
    if (followingRef.current) scrollToLatest(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return {
    scrollRef,
    following,
    handleScroll,
    jumpToLatest,
    setFollowChangeHandler,
    scrollToLatest,
  };
}
