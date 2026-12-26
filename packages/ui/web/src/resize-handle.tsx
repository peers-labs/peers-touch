import { useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes } from 'react';
import { bounded } from './drawer-assembly';

/**
 * The ONE shared resize interaction in the UI layer.
 *
 * Every draggable rail/panel — the chat DrawerAssembly rail, the agent work
 * tree rail and the self-contained {@link ResizablePanel} — renders this
 * handle. Geometry/animation stays owned by a {@link ResizeController}; the
 * handle only owns pointer capture, keyboard, focus and ARIA semantics.
 *
 * Positioning is the layout owner's job: use the library `.pt-resize-handle`
 * edge classes (via `className`) or pass explicit `style`. `trackValue` is a
 * convenience for owners whose handle must follow an animated width.
 */

export type ResizeAxis = 'horizontal' | 'vertical';
export type ResizeEdge = 'start' | 'end';

/** Geometry owner contract. `coord` is clientX (horizontal) or clientY. */
export interface ResizeController {
  value: number;
  min: number;
  max: number;
  interactive: boolean;
  dragging: boolean;
  begin(coord: number): void;
  move(coord: number): void;
  end(cancelled?: boolean): void;
  /** Keyboard/Home/End boundary commit with a settle direction (-1|0|1). */
  commitBoundary(next: number, direction?: -1 | 0 | 1): void;
  /** Double-click reset to the owner's preferred width. */
  reset(): void;
}

export interface ResizeHandleProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  controller: ResizeController;
  label: string;
  axis?: ResizeAxis;
  edge?: ResizeEdge;
  /** Keyboard step in px. */
  step?: number;
  className?: string;
  lineClassName?: string;
  style?: CSSProperties;
  /** When set, position the strip at this tracked size (animated guides). */
  trackValue?: number;
  trackContainerSize?: number;
  hitWidth?: number;
  'data-tauri-drag-region'?: string;
}

export function ResizeHandle({
  controller,
  label,
  axis = 'horizontal',
  edge = 'end',
  step = 16,
  className,
  lineClassName,
  style,
  trackValue,
  trackContainerSize,
  hitWidth = 8,
  ...attributes
}: ResizeHandleProps) {
  const pointer = useRef<number | null>(null);
  const handle = useRef<HTMLDivElement>(null);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const pointerFocused = useRef(false);
  const { value, min, max, interactive, dragging } = controller;
  const available = interactive && max > min;

  // Release capture once the geometry owner reports the gesture ended.
  useLayoutEffect(() => {
    if (dragging || pointer.current === null) return;
    const id = pointer.current;
    pointer.current = null;
    if (handle.current?.hasPointerCapture(id)) handle.current.releasePointerCapture(id);
  }, [dragging]);

  const coordOf = (event: React.PointerEvent<HTMLDivElement>) =>
    axis === 'horizontal' ? event.clientX : event.clientY;

  const release = (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    if (!cancelled) controller.move(coordOf(event));
    controller.end(cancelled);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  // Tracked placement (animated assembly guide): center the hit strip on value.
  const trackedStyle: CSSProperties | undefined = trackValue !== undefined
    ? (() => {
        const container = trackContainerSize ?? max;
        const pos = bounded(trackValue - hitWidth / 2, 0, Math.max(0, container - hitWidth));
        return axis === 'horizontal'
          ? { left: pos, width: hitWidth, marginLeft: 0, ...style }
          : { top: pos, height: hitWidth, marginTop: 0, ...style };
      })()
    : style;

  return (
    <div
      {...attributes}
      ref={handle}
      role="separator"
      tabIndex={available ? 0 : -1}
      aria-label={label}
      title={label}
      aria-orientation={axis === 'horizontal' ? 'vertical' : 'horizontal'}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(value)}
      aria-disabled={!available}
      data-resize-handle
      data-axis={axis}
      data-edge={edge}
      data-dragging={dragging}
      data-available={available}
      data-keyboard-focus={keyboardFocus}
      className={className}
      style={trackedStyle}
      onFocus={() => {
        setKeyboardFocus(!pointerFocused.current);
        pointerFocused.current = false;
      }}
      onBlur={() => setKeyboardFocus(false)}
      onPointerDown={event => {
        if (!available || event.button !== 0 || pointer.current !== null) return;
        event.preventDefault();
        pointerFocused.current = true;
        setKeyboardFocus(false);
        event.currentTarget.focus({ preventScroll: true });
        pointer.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        controller.begin(coordOf(event));
      }}
      onPointerMove={event => {
        if (pointer.current === event.pointerId) controller.move(coordOf(event));
      }}
      onPointerUp={event => release(event, false)}
      onPointerCancel={event => release(event, true)}
      onLostPointerCapture={event => release(event, true)}
      onDoubleClick={() => { if (available) controller.reset(); }}
      onKeyDown={event => {
        if (event.key === 'Escape' && dragging) {
          event.preventDefault();
          controller.end(true);
          return;
        }
        if (!available) return;
        setKeyboardFocus(true);
        const forwardKeys = axis === 'horizontal' ? ['ArrowRight'] : ['ArrowDown'];
        const backwardKeys = axis === 'horizontal' ? ['ArrowLeft'] : ['ArrowUp'];
        let next: number | null = null;
        let direction: -1 | 0 | 1 = 0;
        if (event.key === 'Home') { next = min; direction = -1; }
        else if (event.key === 'End') { next = max; direction = 1; }
        else if (forwardKeys.includes(event.key) || backwardKeys.includes(event.key)) {
          const forward = forwardKeys.includes(event.key);
          // start edge reverses the visual direction (handle on the start side).
          const sign = (forward ? 1 : -1) * (edge === 'start' ? -1 : 1);
          next = value + step * sign;
          direction = sign > 0 ? 1 : -1;
        }
        if (next === null) return;
        event.preventDefault();
        controller.commitBoundary(bounded(next, min, max), direction);
      }}
    >
      {lineClassName && (
        <span
          className={lineClassName}
          style={trackValue !== undefined && axis === 'horizontal'
            ? { left: Math.min(hitWidth - 1, trackValue - (trackedStyle?.left as number ?? 0)) }
            : undefined}
        />
      )}
    </div>
  );
}

export interface UseResizableOptions {
  /** Controlled size; when supplied the hook is controlled. */
  size?: number;
  defaultSize?: number;
  min?: number;
  max?: number;
  axis?: ResizeAxis;
  edge?: ResizeEdge;
  onSizeChange?: (size: number) => void;
  onCommit?: (size: number) => void;
}

export type ResizableController = ResizeController & { size: number; width: number };

/**
 * Minimal geometry controller for self-contained resizable panels/rails.
 * Owns the drag session math; the {@link ResizeHandle} owns interaction.
 * Supports controlled (`size`) and uncontrolled (`defaultSize`) usage.
 */
export function useResizable(options: UseResizableOptions = {}): ResizableController {
  const {
    size: supplied,
    defaultSize = 320,
    min = 180,
    max = 600,
    edge = 'end',
    onSizeChange,
    onCommit,
  } = options;
  const [inner, setInner] = useState(() => bounded(defaultSize, min, max));
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ coord: number; startSize: number } | null>(null);
  const size = supplied ?? inner;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const changeRef = useRef(onSizeChange);
  changeRef.current = onSizeChange;
  const clamp = (value: number) => bounded(value, min, max);

  const setSize = (next: number) => {
    const clamped = clamp(next);
    if (supplied === undefined) setInner(clamped);
    changeRef.current?.(clamped);
  };

  return {
    size,
    width: size,
    value: size,
    min,
    max,
    interactive: true,
    dragging,
    begin: (coord: number) => {
      drag.current = { coord, startSize: sizeRef.current };
      setDragging(true);
    },
    move: (coord: number) => {
      const state = drag.current;
      if (!state) return;
      const sign = edge === 'start' ? -1 : 1;
      setSize(state.startSize + (coord - state.coord) * sign);
    },
    end: (cancelled = false) => {
      const state = drag.current;
      if (!state) return;
      drag.current = null;
      setDragging(false);
      if (cancelled) setSize(state.startSize);
      else commitRef.current?.(sizeRef.current);
    },
    commitBoundary: (next: number) => {
      setSize(next);
      commitRef.current?.(clamp(next));
    },
    reset: () => {
      const next = clamp(defaultSize);
      setSize(next);
      commitRef.current?.(next);
    },
  };
}
