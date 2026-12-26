import {
  Children, Fragment, cloneElement, forwardRef, isValidElement, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type CSSProperties, type HTMLAttributes, type ReactElement, type ReactNode, type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import type { ActionTone, DismissReason, MenuAction, OverlayPlacement } from '@peers-touch/ui-contracts';
import { nextEnabledIndex, asActionTone } from '@peers-touch/ui-semantics';
import { useOverlayHost } from './provider';
import { useInputFocusPolicy } from './focus';
import { RetainedOverlayVisibility } from './retained-overlay-frame';

/** Re-exported so consumers can type menu action arrays from the package entry
 *  without taking a direct dependency on @peers-touch/ui-contracts. */
export type { MenuAction } from '@peers-touch/ui-contracts';
import { Button, IconButton } from './actions';
import { Icon } from './icon';

const focusable = 'button:not(:disabled),a[href],input:not(:disabled):not([type="file"]):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled),summary,[tabindex]:not([tabindex="-1"])';

// Convert probe keys (without the data- prefix) into React data-* attributes.
function toDataAttributes(data?: Record<string, string>): Record<string, string> | undefined {
  if (!data) return undefined;
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [`data-${key}`, value]));
}
/** Floating layers must stay inside the app surface that clips their anchor.
 * Viewport clamping alone lets a menu escape a rounded overflow:hidden app
 * frame and paint over the outer page; the nearest hidden/clip ancestor is
 * the real boundary (the prototype frame in specimens, the window in
 * production where the walk reaches <html> and yields no tighter rect). */
function nearestClipFrame(anchor: HTMLElement, win: Window): Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'> | null {
  let node: HTMLElement | null = anchor.parentElement;
  const { body, documentElement } = win.document;
  while (node && node !== body && node !== documentElement) {
    const style = win.getComputedStyle(node);
    if (style.overflowX === 'hidden' || style.overflowX === 'clip'
      || style.overflowY === 'hidden' || style.overflowY === 'clip') {
      const rect = node.getBoundingClientRect();
      const left = rect.left + node.clientLeft + parseFloat(style.paddingLeft);
      const top = rect.top + node.clientTop + parseFloat(style.paddingTop);
      return {
        left,
        right: left + node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        top,
        bottom: top + node.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      };
    }
    // A fixed modal is already in the portal's own containing block. Its
    // popovers share that plane; the page behind it is not their clip frame.
    if (style.position === 'fixed') return null;
    node = node.parentElement;
  }
  return null;
}

/** The box a `position: fixed` popup is laid out relative to. Normally that is
 *  the viewport, but ANY non-identity transform / filter / backdrop-filter /
 *  perspective / paint-containment on an ancestor makes that ancestor's
 *  padding box the containing block (the rounded phone frame in prototypes,
 *  an animated route in production). getBoundingClientRect still returns
 *  viewport coordinates, so anchoring math must be rebased onto this origin or
 *  the popup escapes the frame. Returns viewport-space {origin, size}. */
function fixedContainingBlock(el: HTMLElement, win: Window): { x: number; y: number; w: number; h: number } {
  let node: HTMLElement | null = el.parentElement;
  const { body, documentElement } = win.document;
  while (node && node !== body && node !== documentElement) {
    const s = win.getComputedStyle(node);
    const contained = s.transform !== 'none' || s.filter !== 'none'
      || (s.backdropFilter && s.backdropFilter !== 'none') || s.perspective !== 'none'
      || /(^|\s)(transform|filter|perspective)(\s|,|$)/.test(s.willChange)
      || s.contain.includes('paint') || s.contain === 'strict' || s.contain === 'content';
    if (contained) {
      const rect = node.getBoundingClientRect();
      return {
        x: rect.left + (parseFloat(s.borderLeftWidth) || 0),
        y: rect.top + (parseFloat(s.borderTopWidth) || 0),
        w: node.clientWidth,
        h: node.clientHeight,
      };
    }
    node = node.parentElement;
  }
  return { x: 0, y: 0, w: win.innerWidth, h: win.innerHeight };
}
interface OverlayLayerProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'inputMode'> {
  children: ReactNode;
  open: boolean;
  kind: 'tooltip' | 'popover' | 'menu' | 'dialog' | 'drawer' | 'sheet';
  anchor?: HTMLElement | null;
  positionAnchor?: HTMLElement | null;
  gap?: number;
  anchorPoint?: {x:number;y:number};
  placement?: OverlayPlacement;
  inputMode?: 'pointer' | 'keyboard';
  /** For side placements, align the popup's start edge with the anchor's
   *  start edge so the popup overlaps/covers its trigger instead of sitting
   *  beyond it (e.g. a flyout card covering a dot rail). */
  overlapAnchor?: boolean;
  /** For side placements, center the popup on the anchor's cross-axis center
   *  (so a tall card shares the horizontal centerline of a dot column). */
  centerAlong?: boolean;
  /** Side-placement cross-axis alignment. `start` top-aligns, `end`
   *  bottom-aligns; `auto` starts aligned and switches to end when the popup
   *  would overflow the clip frame's bottom edge (e.g. rail hover cards for
   *  rows near the window bottom). */
  crossAlign?: 'start' | 'end' | 'auto';
  /** Ignore the nearest overflow/clip ancestor and clamp against the viewport.
   *  Needed for pointer-only rail flyouts whose anchor sits inside a scroll
   *  container that would otherwise force the popup to overlap its anchor. */
  escapeClip?: boolean;
  onDismiss: (reason: DismissReason, preserveFocus?: boolean) => void;
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  className?: string;
  style?: CSSProperties;
  dismissOutside?: boolean;
  /** Render a small caret that points from the panel toward its owner. */
  arrow?: boolean;
  /**
   * Along-edge center offset (px from the panel's inner start edge) for the
   * caret. Omit to center it on the anchor. Needed when the panel is aligned
   * to a different edge than the specific owner row (master–detail companions).
   */
  arrowOffset?: number;
  /** Resolve after close when a task action replaces its source surface. */
  returnFocus?: () => HTMLElement | null;
}
function OverlayLayer({
  children, open, kind, anchor, positionAnchor, gap = 4, anchorPoint, placement = 'bottom', inputMode = 'keyboard', overlapAnchor = false, centerAlong = false, crossAlign = 'start', escapeClip = false, onDismiss,
  label, labelledBy, describedBy, className = '', style, dismissOutside = true, arrow = false, arrowOffset,
  returnFocus, id: providedId, ...rootAttributes
}: OverlayLayerProps) {
  const host = useOverlayHost();
  const inputFocus = useInputFocusPolicy();
  const ownerVisible = useContext(RetainedOverlayVisibility);
  const portalFrame = useRef<HTMLDivElement>(null);
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const root = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  const focusDestination = useRef(returnFocus);
  focusDestination.current = returnFocus;
  const modal = kind === 'dialog' || kind === 'drawer' || kind === 'sheet';
  const [position, setPosition] = useState<CSSProperties>({});
  // Along-edge center of the caret, relative to the panel's padding start edge.
  const [arrowAlong, setArrowAlong] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!open || !host.element) return;
    const frame = portalFrame.current;
    if (frame?.hidden || ownerVisible?.() === false) return;
    const hostEl = host.element;
    const doc = hostEl.ownerDocument;
    const win = doc.defaultView!;
    const previous = anchor ?? host.focusOrigin() ?? (doc.activeElement instanceof win.HTMLElement ? doc.activeElement : null);
    const unregister = kind === 'tooltip' ? () => {} : host.register({ id, modal });
    const geometryAnchor = positionAnchor ?? anchor;
    const positionPopup = () => {
      if (!geometryAnchor || !root.current || modal) return;
      if (!geometryAnchor.isConnected || !anchor?.isConnected) { dismiss.current('outside'); return; }
      // All math runs in the coordinate space the fixed popup is actually
      // painted in: the viewport normally, or a transformed/filtered ancestor
      // (phone frame, animated route) when one contains the portal host.
      const cb = fixedContainingBlock(hostEl, win);
      const va = anchorPoint ? {left:anchorPoint.x,right:anchorPoint.x,top:anchorPoint.y,bottom:anchorPoint.y} : geometryAnchor.getBoundingClientRect();
      const a = { left: va.left - cb.x, right: va.right - cb.x, top: va.top - cb.y, bottom: va.bottom - cb.y };
      // A hidden (display:none / Activity-suspended) anchor reports a zero
      // rect. Clamping its popup would strand it at the viewport origin, so
      // close it instead of painting at the top-left. Detect actual hiding via
      // computed style/hidden ancestry rather than the zero rect itself:
      // jsdom never lays out, so every rect is zero there. anchorPoint callers
      // legitimately supply a zero-size point; their geometry anchor is the
      // real element, so this guard only applies to element rects.
      if (!anchorPoint) {
        const anchorStyle = win.getComputedStyle(geometryAnchor);
        let anchorHidden = anchorStyle.visibility === 'hidden';
        // An ancestor hidden via display:none leaves the child's own computed
        // display as block, so walk the element chain.
        let node: HTMLElement | null = geometryAnchor;
        while (!anchorHidden && node) {
          if (node.hasAttribute('hidden') || win.getComputedStyle(node).display === 'none') {
            anchorHidden = true;
            break;
          }
          node = node.parentElement;
        }
        if (anchorHidden) {
          dismiss.current('outside');
          return;
        }
      }
      // Entrance transforms change painted bounds, not the layout footprint.
      const r = { width: root.current.offsetWidth, height: root.current.offsetHeight };
      let left = a.left, top = a.bottom + gap;
      const edgeBottom = placement.endsWith('-bottom');
      if (placement === 'top') top = a.top - r.height - gap;
      if (placement === 'left' || placement === 'left-bottom') {
        left = a.left - r.width - gap;
        top = edgeBottom ? a.bottom - r.height : a.top;
      }
      if (placement === 'right' || placement === 'right-bottom') {
        left = overlapAnchor ? a.left : a.right + gap;
        top = edgeBottom ? a.bottom - r.height : a.top;
      }
      // Center a side popup on the anchor's cross-axis center so a tall card
      // shares one horizontal centerline with a compact dot column.
      if (centerAlong && (placement === 'left' || placement === 'right')) {
        top = (a.top + a.bottom) / 2 - r.height / 2;
      }
      // Clamp inside the anchor's clip frame when one exists (also rebased to
      // the containing-block space); otherwise the containing block itself is
      // the bound. Pointer-only rail flyouts opt out via escapeClip so a scroll
      // container cannot pull the card back over its anchor.
      const vf = escapeClip ? null : nearestClipFrame(geometryAnchor, win);
      const clip = vf
        ? { left: Math.max(0, vf.left - cb.x), right: Math.min(cb.w, vf.right - cb.x),
            top: Math.max(0, vf.top - cb.y), bottom: Math.min(cb.h, vf.bottom - cb.y) }
        : { left: 0, right: cb.w, top: 0, bottom: cb.h };
      const minLeft = Math.max(gap, clip.left + gap);
      const maxLeft = Math.min(cb.w - r.width - gap, clip.right - r.width - gap);
      const maxTop = Math.min(cb.h - r.height - gap, clip.bottom - r.height - gap);
      // Flip above the trigger when opening below would leave the visible box.
      const minTop = Math.max(gap, clip.top + gap);
      const maxViewTop = Math.min(cb.h, clip.bottom) - r.height - gap;
      const sidePlacement = placement === 'left' || placement === 'left-bottom'
        || placement === 'right' || placement === 'right-bottom';
      if (!centerAlong && sidePlacement && crossAlign !== 'start') {
        // `end` always bottom-aligns; `auto` bottom-aligns only when the
        // start-aligned card would cross the clip frame's bottom edge.
        const startTop = edgeBottom ? a.bottom - r.height : a.top;
        const wantEnd = crossAlign === 'end'
          || (crossAlign === 'auto' && startTop + r.height + gap > clip.bottom);
        if (wantEnd) top = a.bottom - r.height;
      }
      if (top > maxViewTop) {
        const above = a.top - r.height - gap;
        if (!edgeBottom && above >= minTop) top = above;
        else top = Math.max(minTop, Math.min(maxTop, maxViewTop));
      }
      if (top < minTop) top = minTop;
      const finalTop = Math.max(minTop, Math.min(top, maxViewTop));
      const finalLeft = Math.max(minLeft, Math.min(left, maxLeft));
      const availableHeight = placement === 'top' && positionAnchor
        ? Math.min(clip.bottom, a.top) - gap - finalTop
        : clip.bottom - gap - finalTop;
      setPosition({
        left: finalLeft,
        top: finalTop,
        ...(kind === 'menu' ? { '--pt-menu-anchor-width': `${a.right - a.left}px` } : {}),
        maxWidth: Math.max(0, clip.right - gap - minLeft),
        maxHeight: Math.max(0, availableHeight),
      });
      if (arrow) {
        const side = placement === 'left' || placement === 'left-bottom'
          || placement === 'right' || placement === 'right-bottom';
        // The caret lives in the borderless wrapper whose origin is finalTop/
        // finalLeft, so the along offset is measured from that outer edge.
        if (arrowOffset != null) {
          setArrowAlong(arrowOffset);
        } else if (side) {
          setArrowAlong((a.top + a.bottom) / 2 - finalTop);
        } else {
          setArrowAlong((a.left + a.right) / 2 - finalLeft);
        }
      }
    };
    positionPopup();
    const observer = new ResizeObserver(positionPopup);
    if (anchor) observer.observe(anchor);
    if (positionAnchor && positionAnchor !== anchor) observer.observe(positionAnchor);
    if (root.current) observer.observe(root.current);
    // ResizeObserver cannot see a dialog's entrance transform. Follow only
    // active anchor/ancestor motion, then release the animation frame.
    let motionFrame = 0;
    const followMotion = () => {
      positionPopup();
      let node = geometryAnchor;
      while (node) {
        if (node.getAnimations?.().some(animation => animation.playState === 'running')) {
          motionFrame = win.requestAnimationFrame(followMotion);
          return;
        }
        node = node.parentElement;
      }
      motionFrame = 0;
    };
    const anchorMotion = (event: Event) => {
      if (positionAnchor && event.target instanceof win.HTMLElement && event.target.contains(positionAnchor)) {
        win.cancelAnimationFrame(motionFrame);
        motionFrame = win.requestAnimationFrame(followMotion);
      }
    };
    if (positionAnchor) motionFrame = win.requestAnimationFrame(followMotion);
    doc.addEventListener('animationstart', anchorMotion, true);
    doc.addEventListener('transitionrun', anchorMotion, true);
    win.addEventListener('resize', positionPopup);
    doc.addEventListener('scroll', positionPopup, true);
    if (kind !== 'tooltip' && (modal || inputMode === 'keyboard')) {
      // Prefer the first painted tab-focusable control (real layout skips
      // hidden/zero-size nodes). Headless/jsdom reports no rects, so fall back
      // to document order — the deterministic focus owner the input-ownership
      // contract pins for rail-driven popovers.
      const fallbackFocus = [...(root.current?.querySelectorAll<HTMLElement>(focusable) ?? [])]
        .filter(node => node.tabIndex >= 0)
        .find(node => node.getClientRects().length > 0)
        ?? [...(root.current?.querySelectorAll<HTMLElement>(focusable) ?? [])]
          .find(node => node.tabIndex >= 0)
        ?? root.current;
      (inputFocus === 'explicit' && modal ? root.current :
        root.current?.querySelector<HTMLElement>('[autofocus]') ??
        (kind === 'sheet' ? root.current : null) ??
        (modal ? root.current?.querySelector<HTMLElement>('input:not(:disabled):not([type="file"]):not([type="hidden"]),textarea:not(:disabled),select:not(:disabled)') : null) ??
        fallbackFocus)?.focus({ preventScroll: true });
    }
    const keydown = (event: KeyboardEvent) => {
      if (!host.isTop(id) || kind === 'tooltip') return;
      if (event.key === 'Escape') {
        const target = event.target as Node;
        // A pointer preview can coexist with an independently focused input.
        // Dismiss it without consuming that input's own Escape action.
        const independentInput = target instanceof win.HTMLElement
          && (target.matches('input,textarea,select') || target.isContentEditable)
          && !root.current?.contains(target) && !anchor?.contains(target)
          && !anchor?.closest('[data-focus-boundary]')?.contains(target);
        if (modal || inputMode === 'keyboard' || !independentInput) {
          event.preventDefault(); event.stopPropagation();
        }
        dismiss.current('escape', !modal && inputMode === 'pointer' && independentInput);
      }
      if (event.key === 'Tab' && modal && root.current) {
        const nodes = [...root.current.querySelectorAll<HTMLElement>(focusable)]
          .filter(node => {
            const visibility = win.getComputedStyle(node).visibility;
            return node.getClientRects().length && node.tabIndex >= 0
              && visibility !== 'hidden' && visibility !== 'collapse'
              && !node.closest('[inert]');
          });
        event.preventDefault();
        if (!nodes.length) { root.current.focus({ preventScroll: true }); return; }
        const current = nodes.findIndex(node => node === doc.activeElement);
        const next = event.shiftKey
          ? current <= 0 ? nodes.length - 1 : current - 1
          : (current + 1) % nodes.length;
        // Safari can otherwise skip native buttons when system keyboard
        // navigation is disabled, leaving a modal before reaching its end.
        nodes[next]?.focus({ preventScroll: true });
        // Browser Tab scrolling can move an overflow:hidden phone ancestor
        // while the sheet enters. Reveal the target only in the layer's
        // scrollable content; the surrounding frame stays fixed.
        for (let parent = nodes[next]?.parentElement; parent && parent !== root.current; parent = parent.parentElement) {
          if (!/^(auto|scroll)$/.test(win.getComputedStyle(parent).overflowY)) continue;
          const targetBox = nodes[next].getBoundingClientRect(), clip = parent.getBoundingClientRect();
          if (targetBox.bottom > clip.bottom) parent.scrollTop += targetBox.bottom - clip.bottom;
          else if (targetBox.top < clip.top) parent.scrollTop += targetBox.top - clip.top;
        }
      }
    };
    const pointerdown = (event: PointerEvent) => {
      if (!host.isTop(id) || !dismissOutside || modal || kind === 'tooltip') return;
      const target = event.target as Node;
      if (!root.current?.contains(target) && !anchor?.contains(target)) dismiss.current('outside');
    };
    doc.addEventListener('keydown', keydown, true);
    doc.addEventListener('pointerdown', pointerdown, true);
    return () => {
      unregister(); observer.disconnect();
      win.cancelAnimationFrame(motionFrame);
      doc.removeEventListener('animationstart', anchorMotion, true);
      doc.removeEventListener('transitionrun', anchorMotion, true);
      win.removeEventListener('resize', positionPopup);
      doc.removeEventListener('scroll', positionPopup, true);
      doc.removeEventListener('keydown', keydown, true);
      doc.removeEventListener('pointerdown', pointerdown, true);
      if (frame && ownerVisible?.() === false) {
        // Activity hides the page DOM, not the contents of the shared portal.
        // Remove the hit targets before painting, even if a controlled close is deferred.
        frame.hidden = true;
        dismiss.current('outside', true);
        return;
      }
      if (kind !== 'tooltip' && (modal || inputMode === 'keyboard')) {
        if (focusDestination.current) host.restoreFocus(() => {
          const destination = focusDestination.current?.();
          // A supplied task destination is deliberate editing focus. Resolve it
          // after the modal releases inert; null retains ordinary navigation policy.
          if (destination?.isConnected && !destination.closest('[hidden],[inert]'))
            destination.focus({ preventScroll: true });
          return destination ?? previous;
        });
        else if (previous?.isConnected) host.restoreFocus(() => {
          const active = doc.activeElement;
          // A navigation action may already have focused its destination.
          // Resolve on the scheduled frame, after virtual rows have mounted.
          if (!modal && active instanceof win.HTMLElement && active !== doc.body
              && active.isConnected && !root.current?.contains(active)) return active;
          return previous;
        });
      }
    };
  }, [open, host, id, modal, anchor, positionAnchor, gap, anchorPoint, placement, kind, inputMode, inputFocus, dismissOutside, arrow, arrowOffset, ownerVisible]);
  if (!open || !host.element) return null;
  const sidePlacement = placement === 'left' || placement === 'left-bottom'
    || placement === 'right' || placement === 'right-bottom';
  const arrowStyle: CSSProperties | undefined = arrow && arrowAlong != null
    ? (sidePlacement ? { top: arrowAlong } : { left: arrowAlong })
    : undefined;
  const arrowEl = arrow ? (
    <span className="pt-overlay-arrow" aria-hidden="true" data-placement={placement} style={arrowStyle} />
  ) : null;
  // In the arrow branch positioning lives on the wrapper, so drop left/top
  // from the surface (which becomes position:relative and must not re-offset).
  const surfacePosition: CSSProperties = arrow
    ? Object.fromEntries(Object.entries(position).filter(([key]) => key !== 'left' && key !== 'top'))
    : position;
  // Modals are centered by the `.pt-modal-layer` flex rules and never run the
  // anchor-position math above; they must not inherit the pre-position
  // `visibility:hidden` gate that applies to anchored popovers/menus.
  const positioned = modal || position.left !== undefined;
  const surface = (
    <div {...rootAttributes} ref={root} id={id} className={`pt-overlay pt-${kind} ${arrow ? 'pt-overlay--with-arrow' : ''} ${className}`}
      data-placement={placement}
      role={modal ? 'dialog' : kind === 'menu' ? 'menu' : kind === 'tooltip' ? 'tooltip' : undefined}
      aria-modal={modal || undefined} aria-label={label} aria-labelledby={labelledBy} aria-describedby={describedBy}
      tabIndex={kind === 'tooltip' ? undefined : -1} style={{ ...surfacePosition, ...style, visibility: positioned ? undefined : 'hidden' }}>{children}</div>
  );
  // With an arrow, wrap the surface in an unclipped positioned layer so the
  // caret can protrude outside the scroll-clipped panel without being cut.
  const { left, top, maxWidth } = position;
  const positionedSurface = arrow
    ? <div className="pt-overlay-anchor" style={{ left, top, maxWidth, visibility: positioned ? undefined : 'hidden' }}>{arrowEl}{surface}</div>
    : surface;
  const layer = modal ? <div className={`pt-modal-layer pt-${kind}-layer`}
    onPointerDown={event => {
      if (event.target === event.currentTarget && dismissOutside && host.isTop(id)) dismiss.current('outside');
    }}>{positionedSurface}</div> : positionedSurface;
  return createPortal(ownerVisible
    ? <div ref={portalFrame} className="pt-retained-overlay">{layer}</div>
    : layer, host.element);
}
interface TriggerEvents extends HTMLAttributes<HTMLElement> {
  ref?: Ref<HTMLElement>;
  onActivate?: React.MouseEventHandler<HTMLElement>;
}
function useTrigger(children: ReactNode, open: boolean, toggle: (value: boolean) => void, kind: 'menu' | 'popover') {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const mode = useRef<'pointer' | 'keyboard'>('pointer');
  const child = Children.only(children);
  if (!isValidElement<TriggerEvents>(child)) throw new Error('Overlay requires one semantic trigger.');
  const childRef = child.props.ref;
  const bindAnchor = useCallback((node: HTMLElement | null) => {
    setAnchor(node);
    if (typeof childRef === 'function') {
      const cleanup = childRef(node);
      if (typeof cleanup === 'function') return () => { cleanup(); setAnchor(null); };
    }
    else if (childRef) childRef.current = node;
  }, [childRef]);
  const activate: React.MouseEventHandler<HTMLElement> = event => {
      (child.props.onActivate ?? child.props.onClick)?.(event);
      if (event.defaultPrevented) return;
      mode.current = event.detail === 0 ? 'keyboard' : 'pointer';
      if (mode.current === 'pointer' && !['INPUT', 'TEXTAREA'].includes(event.currentTarget.tagName)) event.currentTarget.blur();
      toggle(!open);
  };
  const trigger = cloneElement(child as ReactElement<TriggerEvents>, {
    ref: bindAnchor, 'aria-expanded': open, 'aria-haspopup': child.props['aria-haspopup'] ?? (kind === 'menu' ? 'menu' : 'dialog'),
    onClick: activate, ...(child.props.onActivate ? {onActivate:activate} : {}),
    onKeyDown: event => {
      child.props.onKeyDown?.(event);
      if (!event.defaultPrevented && event.key === 'ArrowDown' && !['INPUT', 'TEXTAREA'].includes(event.currentTarget.tagName)) {
        event.preventDefault(); mode.current = 'keyboard'; toggle(true);
      }
    },
  });
  // A Tooltip/Badge wrapper anchors the layer; focus returns to its control.
  const focusTrigger = () => anchor?.matches(focusable) ? anchor
    : anchor?.querySelector<HTMLElement>(focusable) ?? anchor;
  return { trigger, anchor, focusTrigger, inputMode: mode.current };
}
export interface PopoverProps {
  children: ReactNode; content: ReactNode;
  open?: boolean; onOpenChange?: (open: boolean) => void; placement?: OverlayPlacement;
  label?: string; className?: string;
  /** Align to an owning surface while the trigger retains focus and dismissal. */
  positionAnchor?: HTMLElement | null;
  /** Compact content-sized surface, for short lists of choices. */
  density?: 'compact' | 'normal';
  /** Glass uses the shared frosted material without fading the content. */
  appearance?: 'raised' | 'glass';
  /** Overlap the trigger for side placements (flyout covers its anchor). */
  overlapAnchor?: boolean;
  /** Center the popup on the anchor cross-axis for side placements. */
  centerAlong?: boolean;
  /** Ignore overflow/clip ancestors and clamp against the viewport. Use for
   *  header dropdowns anchored inside an overflow-hidden gantry band so the
   *  popup drops below the band instead of being clamped over the trigger. */
  escapeClip?: boolean;
  gap?: number;
  /** Show a caret pointing at the owner. */
  arrow?: boolean;
  /** Explicit along-edge caret offset; defaults to the anchor center. */
  arrowOffset?: number;
  /** Controlled triggers may handle keys themselves while retaining Overlay focus ownership. */
  inputMode?: 'pointer' | 'keyboard';
  /** Resolve the host's intended focus destination through the existing Overlay owner. */
  returnFocus?: () => HTMLElement | null;
}
export function Popover({ children, content, open: controlled, onOpenChange, placement, positionAnchor, gap,
  label, className, density, appearance = 'raised', inputMode: controlledInputMode, returnFocus, overlapAnchor, centerAlong, escapeClip, arrow, arrowOffset }: PopoverProps) {
  const [local, setLocal] = useState(false), open = controlled ?? local;
  const toggle = (value: boolean) => { setLocal(value); onOpenChange?.(value); };
  const { trigger, anchor, focusTrigger, inputMode } = useTrigger(children, open, toggle, 'popover');
  const host = useOverlayHost();
  return <>{trigger}<OverlayLayer open={open} kind="popover" anchor={anchor} positionAnchor={positionAnchor} placement={placement}
    gap={gap} overlapAnchor={overlapAnchor} centerAlong={centerAlong} escapeClip={escapeClip}
    arrow={arrow} arrowOffset={arrowOffset}
    inputMode={controlledInputMode ?? inputMode}
    returnFocus={returnFocus}
    label={label} className={className} data-density={density} data-appearance={appearance}
    onDismiss={(reason, preserveFocus) => {
      toggle(false);
      if (reason !== 'outside' && !preserveFocus && anchor) {
        host.restoreFocus(returnFocus ? () => returnFocus() ?? focusTrigger() : focusTrigger);
      }
    }}>{content}</OverlayLayer></>;
}
export interface PopconfirmProps {
  children: ReactNode;
  /** Single-line confirmation question. */
  title: ReactNode;
  /** Optional supporting detail rendered below the title. */
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  /** Stable action-id prefix for the confirm/cancel buttons and probe selectors. */
  actionId: string;
  /** Semantic tone of the commitment button; delete confirmations default danger. */
  tone?: ActionTone;
  onConfirm: () => unknown | Promise<unknown>;
  onCancel?: () => void;
  placement?: OverlayPlacement;
  arrow?: boolean;
}
/** Inline confirmation popover for a scoped, reversible-row action such as
 *  delete. The panel reuses the shared Popover overlay, focus restoration and
 *  Button grammar; pages never hand-roll confirmation chrome. */
export function Popconfirm({ children, title, description, confirmLabel, cancelLabel, actionId,
  tone = 'danger', onConfirm, onCancel, placement = 'top', arrow = true }: PopconfirmProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const close = (canceled: boolean) => {
    if (pending) return;
    setOpen(false);
    setFailure('');
    if (canceled) onCancel?.();
  };
  return <Popover
    open={open}
    onOpenChange={next => { if (!next) close(true); else setOpen(true); }}
    placement={placement}
    arrow={arrow}
    label={typeof title === 'string' ? title : undefined}
    className="pt-popconfirm"
    content={
      <div className="pt-popconfirm-body" role="group" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="pt-popconfirm-title">{title}</div>
        {description ? <div className="pt-popconfirm-description">{description}</div> : null}
        {failure ? <div role="alert" className="pt-popconfirm-error">{failure}</div> : null}
        <div className="pt-popconfirm-actions">
          <Button actionId={`${actionId}.cancel`} label={cancelLabel} emphasis="secondary"
            availability={pending ? { kind: 'disabled', reason: 'Confirmation is running' } : undefined}
            onActivate={() => close(true)} />
          <Button actionId={actionId} label={confirmLabel} emphasis="primary" tone={tone}
            execution={pending ? 'pending' : 'idle'}
            onActivate={async () => {
              setPending(true);
              setFailure('');
              try {
                await onConfirm();
                setOpen(false);
              } catch (error) {
                setFailure(error instanceof Error ? error.message : String(error));
              } finally {
                setPending(false);
              }
            }} />
        </div>
      </div>
    }>
    {children}
  </Popover>;
}
export interface MenuEntry extends Omit<MenuAction,'label'|'onActivate'> {
  label: ReactNode; leading?: ReactNode; kind?: 'action'|'separator';
  onActivate?: (event: React.MouseEvent<HTMLElement>) => void; children?: readonly MenuEntry[];
  /** App-owned class merged onto the rendered menu item for surface layout. */
  className?: string;
}
export interface MenuProps extends Omit<PopoverProps, 'content' | 'density' | 'appearance' | 'positionAnchor' | 'gap'> {
  actions: readonly MenuEntry[]; anchorPoint?: {x:number;y:number};
  onAction?: (id:string,event:React.MouseEvent<HTMLElement>)=>void;
  contentFrame?:(content:ReactNode)=>ReactNode;
}
export function Menu({ actions, ...props }: MenuProps) {
  const flatten=(entries:readonly MenuEntry[]):MenuEntry[]=>entries.flatMap(entry=>entry.children ? [
    {...entry,kind:'separator' as const},...flatten(entry.children)
  ] : [entry]);
  const entries=flatten(actions), commands=entries.filter(entry=>entry.kind!=='separator');
  const [localOpen, setLocalOpen] = useState(false);
  const open = props.open ?? localOpen;
  const toggle = (value: boolean) => { setLocalOpen(value); props.onOpenChange?.(value); };
  const { trigger, anchor, focusTrigger, inputMode } = useTrigger(props.children, open, toggle, 'menu');
  const host = useOverlayHost();
  const close = (restore: boolean) => {
    toggle(false);
    if (restore && anchor) host.restoreFocus(focusTrigger);
  };
  const [active, setActive] = useState(0);
  const menu = useRef<HTMLDivElement>(null);
  const focus = (index: number) => { setActive(index); menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[index]?.focus(); };
  useEffect(() => { if (open) setActive(nextEnabledIndex(-1, 1, commands.length, i => commands[i].availability?.kind === 'disabled')); }, [open, actions]);
  return <>{trigger}<OverlayLayer open={open} kind="menu" anchor={anchor} inputMode={inputMode}
    data-menu-sizing={props.contentFrame ? 'custom' : 'content'}
    placement={props.placement} anchorPoint={props.anchorPoint} label={props.label} className={props.className}
    escapeClip={props.escapeClip}
    arrow={props.arrow} arrowOffset={props.arrowOffset}
    onDismiss={(reason, preserveFocus) => close(reason !== 'outside' && !preserveFocus)}>
    {(() => {const content=<div ref={menu} onKeyDown={event => {
      let index = active;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp')
        index = nextEnabledIndex(active, event.key === 'ArrowDown' ? 1 : -1, commands.length, i => commands[i].availability?.kind === 'disabled');
      else if (event.key === 'Home') index = nextEnabledIndex(-1, 1, commands.length, i => commands[i].availability?.kind === 'disabled');
      else if (event.key === 'End') index = nextEnabledIndex(0, -1, commands.length, i => commands[i].availability?.kind === 'disabled');
      else return;
      event.preventDefault(); focus(index);
    }}>
      {entries.map(action => action.kind==='separator' ? <div key={action.id} role="separator" className="pt-menu-separator">{action.label}</div> : <Button key={action.id} actionId={action.id}
        role="menuitem" tabIndex={commands.indexOf(action) === active ? 0 : -1} emphasis="quiet"
        tone={asActionTone(action.tone)}
        availability={action.availability} className={`pt-menu-item ${action.className ?? ''}`}
        leading={action.leading ?? (action.iconId ? <Icon iconId={action.iconId as never} /> : undefined)}
        {...toDataAttributes(action.data)}
        onActivate={event => { close(true); action.onActivate?.(event); props.onAction?.(action.id,event); }}>{action.label}</Button>)}
    </div>;return props.contentFrame?props.contentFrame(content):content;})()}
  </OverlayLayer></>;
}
export function ContextMenu({children,actions,label,onOpenChange}: {children:ReactNode;actions:readonly MenuAction[];label:string;onOpenChange?:(open:boolean)=>void}) {
  const [open,setOpen]=useState(false),[point,setPoint]=useState<{x:number;y:number}|undefined>();
  const show=(next:boolean)=>{ setOpen(next); if(!next) setPoint(undefined); onOpenChange?.(next); };
  return <div className="pt-context-menu" onContextMenu={event=>{event.preventDefault();setPoint({x:event.clientX,y:event.clientY});show(true);}}>
    {children}<Menu label={label} actions={actions} open={open} anchorPoint={point} onOpenChange={show}>
      <Button actionId="context-menu.open" label={label} emphasis="quiet" className="pt-sr-only"
        aria-hidden tabIndex={-1} onPointerDown={()=>setPoint(undefined)}/>
    </Menu></div>;
}
export interface TooltipProps extends HTMLAttributes<HTMLSpanElement> {
  label: ReactNode; placement?: OverlayPlacement;
  open?: boolean;
  anchorPoint?: { x: number; y: number };
  contentClassName?: string;
  /** Distance in px between the tooltip and its anchor (default 4). */
  gap?: number;
  /** Show a caret pointing at the owner. */
  arrow?: boolean;
  /** Explicit along-edge caret offset; defaults to the anchor center. */
  arrowOffset?: number;
  /** Side-placement cross-axis alignment (see OverlayLayer). */
  crossAlign?: 'start' | 'end' | 'auto';
  /** Allow the tooltip to escape an overflow/clip ancestor (see OverlayLayer). */
  escapeClip?: boolean;
}
// Popover/Menu inject an anchor ref and activation props onto their single
// trigger child. Tooltip must forward that contract to its anchor span —
// otherwise Popover > Tooltip > control compositions render a control whose
// only open path is silently dropped (the trigger child never receives the
// injected onClick and the panel has no anchor). Mirrors Badge's spread.
export const Tooltip = forwardRef<HTMLSpanElement, TooltipProps>(function Tooltip(
  { children, label, placement, className, onFocus, onBlur, onClick, onKeyDown,
    onPointerEnter, onPointerLeave, open: controlled, anchorPoint, contentClassName, gap, arrow, arrowOffset, crossAlign, escapeClip, ...props },
  forwardedRef,
) {
  const [localOpen, setOpen] = useState(false), [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const open = controlled ?? localOpen;
  const tooltipId = useId();
  const trigger = isValidElement<HTMLAttributes<HTMLElement>>(children) && children.type !== Fragment
    ? cloneElement(children, {
      'aria-describedby': [children.props['aria-describedby'], open ? tooltipId : undefined].filter(Boolean).join(' ') || undefined,
    })
    : children;
  return <span {...props}
    aria-describedby={[props['aria-describedby'], open ? tooltipId : undefined].filter(Boolean).join(' ') || undefined}
    ref={(node) => {
      setAnchor(node);
      if (typeof forwardedRef === 'function') forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    }}
    className={`pt-tooltip-trigger${className ? ` ${className}` : ''}`}
    onPointerEnter={event => { onPointerEnter?.(event); setOpen(true); }}
    onPointerLeave={event => { onPointerLeave?.(event); setOpen(false); }}
    onFocus={(event) => { onFocus?.(event); setOpen(true); }}
    onBlur={(event) => { onBlur?.(event); setOpen(false); }}
    onClick={onClick}
    onKeyDown={onKeyDown}>
    {trigger}<OverlayLayer id={tooltipId} open={open} kind="tooltip" anchor={anchor} anchorPoint={anchorPoint}
      placement={placement} gap={gap} className={contentClassName} arrow={arrow} arrowOffset={arrowOffset}
      crossAlign={crossAlign} escapeClip={escapeClip}
      onDismiss={() => setOpen(false)}>
      {label}
    </OverlayLayer>
  </span>;
});
export interface DialogProps {
  open: boolean; title: ReactNode; children?: ReactNode; description?: ReactNode;
  footer?: ReactNode; onDismiss: (reason: DismissReason) => void;
  width?: number | string; className?: string; style?: CSSProperties;
  closeLabel?: string; dismissOutside?: boolean; onOpenChange?: (open: boolean) => void;
  contentStyle?: CSSProperties;
  /** Auxiliary card shares this Dialog's top and bottom edges and focus scope. */
  companion?: ReactNode;
  companionWidth?: number;
  /** Task-owned destination after successful navigation; null restores the source. */
  returnFocus?: () => HTMLElement | null;
}
export function Dialog({ title, description, footer, children, width = 520, closeLabel = 'Close',
  onOpenChange, contentStyle, companion, companionWidth = 256, ...props }: DialogProps) {
  const titleId = useId(), descriptionId = useId();
  useEffect(() => { onOpenChange?.(props.open); }, [props.open, onOpenChange]);
  return <OverlayLayer {...props} kind="dialog" labelledBy={titleId} describedBy={description ? descriptionId : undefined}
    data-companion={companion ? 'true' : undefined}
    style={{ width, ...(companion ? { '--pt-dialog-companion-width': `${companionWidth}px` } as CSSProperties : {}), ...props.style }}>
    <header className="pt-dialog-header"><h2 id={titleId}>{title}</h2>
      <IconButton actionId="dialog.close" iconId="close" label={closeLabel} emphasis="quiet"
        onActivate={() => props.onDismiss('close')} /></header>
    {description && <div id={descriptionId} className="pt-dialog-description">{description}</div>}
    <div className="pt-dialog-body" style={contentStyle}>{children}</div>
    {footer !== undefined && footer !== null && <footer className="pt-dialog-footer">{footer}</footer>}
    {companion && <aside className="pt-dialog-companion">{companion}</aside>}
  </OverlayLayer>;
}
export interface DrawerProps extends Omit<DialogProps, 'title'> {
  side?: 'left' | 'right' | 'bottom';
  extra?: ReactNode;
  title?: ReactNode;
  /** Render the built-in close button. Set false when the drawer content owns
   *  its own header and close control (e.g. a product-specific header). */
  closable?: boolean;
}
export function Drawer({ title, description, footer, children, width = 420, side = 'right', extra,
  closable = true, closeLabel = 'Close', contentStyle, ...props }: DrawerProps) {
  const titleId = useId();
  const hasHeader = closable || title !== undefined || description !== undefined || extra !== undefined;
  return <OverlayLayer {...props} kind="drawer" labelledBy={titleId}
    className={`pt-drawer-${side} ${props.className ?? ''}`} style={{ width: side === 'bottom' ? '100%' : width, ...props.style }}>
    {hasHeader && (
      <header className="pt-dialog-header"><h2 id={titleId}>{title}</h2>{extra}
        {closable && (
          <IconButton actionId="drawer.close" iconId="close" label={closeLabel} emphasis="quiet"
            onActivate={() => props.onDismiss('close')} />
        )}
      </header>
    )}
    {description}<div className="pt-dialog-body" style={contentStyle}>{children}</div>
    {footer && <footer className="pt-dialog-footer">{footer}</footer>}
  </OverlayLayer>;
}

/* ── Mobile bottom sheet ──────────────────────────────────────────────────
 * The touch counterpart of Dialog: pinned to the bottom edge of the overlay
 * host (the phone screen in prototype frames, the window in production),
 * frosted north-star glass material, a drag grip instead of a close box, and
 * full-width stacked quiet/danger actions. Like every overlay it portals into
 * the nearest UIProvider host, so it never escapes a rounded app frame. */
export interface BottomSheetAction {
  id: string;
  label: ReactNode;
  leading?: ReactNode;
  tone?: 'neutral' | 'danger';
  availability?: import('@peers-touch/ui-contracts').Availability;
  onActivate: () => void;
}
export interface BottomSheetProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'inputMode'> {
  open: boolean;
  onDismiss: (reason: DismissReason) => void;
  title: ReactNode;
  children?: ReactNode;
  actions?: readonly BottomSheetAction[];
  /** Persistent task actions, outside the independently scrolling body. */
  footer?: ReactNode;
  /** Accessible name when the visual title is not enough. */
  label?: string;
  className?: string;
  /** Deliberate destination after a task navigates; null restores the source. */
  returnFocus?: () => HTMLElement | null;
}
export function BottomSheet({ open, onDismiss, title, children, actions, footer, label, className = '', ...rootAttributes }: BottomSheetProps) {
  const titleId = useId();
  return (
    <OverlayLayer {...rootAttributes} open={open} kind="sheet" labelledBy={titleId}
      className={`pt-bottom-sheet ${className}`} onDismiss={onDismiss} label={label}>
      <span className="pt-sheet-grip" aria-hidden="true" />
      <h2 id={titleId} className="pt-sheet-title">{title}</h2>
      {children && <div className="pt-sheet-body">{children}</div>}
      {footer && <footer className="pt-sheet-footer">{footer}</footer>}
      {actions && actions.length > 0 && (
        <div className="pt-sheet-actions">
          {actions.map(action => (
            <Button key={action.id} actionId={action.id} fullWidth emphasis="quiet"
              leading={action.leading} availability={action.availability}
              tone={action.tone === 'danger' ? 'danger' : 'neutral'}
              className="pt-sheet-action" onActivate={action.onActivate}>
              {action.label}
            </Button>
          ))}
        </div>
      )}
    </OverlayLayer>
  );
}
export interface ConfirmActionProps extends Omit<DialogProps, 'open' | 'onDismiss' | 'footer'> {
  children: ReactNode; confirmLabel: string; cancelLabel: string;
  actionId: string; onConfirm: () => unknown | Promise<unknown>; onCancel?: () => void;
}
export function ConfirmAction({ children, confirmLabel, cancelLabel, actionId, onConfirm, onCancel, ...props }: ConfirmActionProps) {
  const [open, setOpen] = useState(false), [pending, setPending] = useState(false), [failure, setFailure] = useState('');
  const { trigger } = useTrigger(children, open, setOpen, 'popover');
  return <>{trigger}<Dialog {...props} open={open} onDismiss={() => { if (!pending) { setOpen(false); setFailure(''); onCancel?.(); } }}
    footer={<><Button actionId={`${actionId}.cancel`} label={cancelLabel}
      availability={pending ? {kind:'disabled',reason:'Confirmation is running'} : undefined}
      onActivate={() => { setOpen(false); setFailure(''); onCancel?.(); }} />
      <Button actionId={actionId} label={confirmLabel} tone="danger" emphasis="primary"
        execution={pending?'pending':'idle'} onActivate={async () => {
          setPending(true); setFailure('');
          try { await onConfirm(); setOpen(false); }
          catch (error) { setFailure(error instanceof Error ? error.message : String(error)); }
          finally { setPending(false); }
        }} /></>}>
    {failure && <div role="alert">{failure}</div>}
  </Dialog></>;
}
export interface SplitButtonProps {
  actionId: string; label: string; onActivate: () => void;
  alternativesLabel: string; alternatives: readonly MenuAction[];
  emphasis?: 'primary' | 'secondary'; tone?: 'neutral' | 'danger';
  availability?: import('@peers-touch/ui-contracts').Availability;
  execution?: import('@peers-touch/ui-contracts').ActionExecution;
  leading?: ReactNode;
}
export function SplitButton({ actionId, label, onActivate, alternativesLabel, alternatives,
  emphasis = 'primary', tone = 'neutral', availability, execution, leading }: SplitButtonProps) {
  // B11: both trigger areas share one contour and one disabled/pending policy;
  // opening the alternative menu never fires the default action.
  return <div className="pt-split-button" data-tone={tone}>
    <span className="pt-split-main"><Button actionId={actionId} label={label} emphasis={emphasis} tone={tone}
      availability={availability} execution={execution} leading={leading} onActivate={onActivate} /></span>
    <span className="pt-split-trigger"><Menu actions={alternatives} placement="bottom">
      <IconButton actionId={`${actionId}.alternatives`} iconId="chevron-down" label={alternativesLabel}
        emphasis={emphasis} tone={tone} availability={availability} execution={execution} aria-haspopup="menu" />
    </Menu></span>
  </div>;
}
