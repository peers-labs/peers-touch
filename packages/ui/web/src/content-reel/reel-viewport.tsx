import { useCallback } from 'react';
import { useReelFollow } from './use-reel-follow';
import type { ReelViewportProps } from './content-reel.types';
import './content-reel.css';

/**
 * ReelViewport — the site-agnostic auto-following scroll region. It owns only
 * the viewport and stick-to-bottom behavior; hosts render any rich content.
 * Use it inside an existing disclosure (e.g. TurnTranscript) or standalone.
 */
export function ReelViewport({
  children,
  live = true,
  maxHeight = 320,
  className = '',
  onFollowChange,
  viewportRef,
}: ReelViewportProps) {
  const follow = useReelFollow([children], live);
  follow.setFollowChangeHandler(onFollowChange);

  const mergedRef = useCallback((node: HTMLDivElement | null) => {
    follow.scrollRef.current = node;
    if (typeof viewportRef === 'function') viewportRef(node);
    else if (viewportRef) (viewportRef as { current: HTMLDivElement | null }).current = node;
  }, [follow.scrollRef, viewportRef]);

  return (
    <div
      ref={mergedRef}
      className={`pt-reel-viewport ${className}`.trim()}
      style={{ maxHeight: typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight }}
      onScroll={follow.handleScroll}
      data-pt-reel-viewport
    >
      {children}
    </div>
  );
}
