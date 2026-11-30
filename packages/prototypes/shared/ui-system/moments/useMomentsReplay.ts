/** One selected original window in the existing Feature's reading container. */
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { SocialNavigationRequest, SocialProjectionInput } from '../search/search-replay-social.types';

export function selectSocialWindow(input: SocialProjectionInput | undefined,
  request: SocialNavigationRequest | undefined, cancelledOpenId?: number | null) {
  if (!input || !request || request.nonce === cancelledOpenId
    || input.captureId !== request.captureId || input.generation !== request.generation
    || input.actorId !== request.actorId || input.activationId !== request.activationId) return undefined;
  const object = input.objects.find(object => object.objectKey === request.objectKey
    && object.actorId === input.actorId && object.activationId === input.activationId);
  const context = object?.openedBy[0];
  if (!object || !context || object.viewer.actorId !== input.actorId || !object.viewer.isSelf
    || object.post.id !== request.postId || context.originalRequestId !== request.originalRequestId
    || context.frameId !== request.frameId || context.readRequestId !== request.readRequestId
    || context.rowKey !== request.rowKey || context.destination.postId !== request.postId
    || context.destination.commentId !== request.commentId
    || request.commentId && !object.comments.some(comment => comment.id === request.commentId)) return undefined;
  return object;
}
export function useMomentsReplay({ input, request, active, cancelledOpenId, viewportRef, onAnchorReady }: {
  input?: SocialProjectionInput; request?: SocialNavigationRequest; active: boolean;
  cancelledOpenId?: number | null; viewportRef: RefObject<HTMLDivElement | null>;
  onAnchorReady?: (requestId: number, anchor: HTMLElement) => void;
}) {
  const object = selectSocialWindow(input, request, cancelledOpenId);
  const accepted = useRef<string | null>(null);
  const key = object && request && input
    ? JSON.stringify([input.captureId, input.generation, input.actorId, input.activationId,
      object.objectKey, request.originalRequestId, request.nonce]) : null;
  useLayoutEffect(() => {
    if (!key) { accepted.current = null; return; }
    if (!active || accepted.current === key || !request) return;
    const viewport = viewportRef.current;
    const anchor = request.commentId
      ? [...viewport?.querySelectorAll<HTMLElement>('[data-comment-id]') ?? []]
        .find(row => row.dataset.commentId === request.commentId)
      : viewport?.querySelector<HTMLElement>('[data-pt-reading-anchor]');
    if (!viewport || !anchor?.isConnected) return;
    // Only this viewport moves. Focus belongs to the host after Search exits.
    viewport.scrollTop += anchor.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    accepted.current = key;
    onAnchorReady?.(request.nonce, anchor);
  }, [key, active, request, viewportRef, onAnchorReady]);
  return object;
}
