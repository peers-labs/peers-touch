/**
 * Lynx TextArea — the shared Peers multi-line text field.
 *
 * Same frame contract as Input: a token frame owns the border/radius/focus
 * ring while the native `<textarea>` is a borderless writing dock. The value
 * syncs through ref `setValue` because the native element has no `value`
 * property. Used for pasting PEM certificate material.
 */
import type { CSSProperties, TextAreaProps as LynxTextareaProps, NodesRef } from '@lynx-js/types';
import { geometry } from '@peers-touch/ui-tokens';

import { color, radius, space, typography } from './tokens.ts';

export interface LynxTextAreaProps {
  value?: string;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  readOnly?: boolean;
  /** Minimum frame height in px; the field grows with its content up to layout. */
  minHeight?: number;
  /** Layout-only styles (flex, width, margin); frame visuals are owned here. */
  style?: CSSProperties;
  id?: string;
  onInput?: (value: string) => void;
  onFocus?: (value: string) => void;
  onBlur?: (value: string) => void;
}

type TextAreaElementProps = LynxTextareaProps & {
  value?: string;
  'placeholder-color'?: string;
};

interface RuntimeNodesRef extends NodesRef {
  selector?: string;
}

const syncedByNode = new WeakMap<NodesRef, string>();
const syncedBySelector = new Map<string, string>();

function refKey(node: NodesRef): string | undefined {
  const selector = (node as RuntimeNodesRef).selector;
  return typeof selector === 'string' && selector.length > 0 ? selector : undefined;
}

function lastSynced(node: NodesRef): string | undefined {
  const key = refKey(node);
  return (key ? syncedBySelector.get(key) : undefined) ?? syncedByNode.get(node);
}

function remember(node: NodesRef, value: string): void {
  syncedByNode.set(node, value);
  const key = refKey(node);
  if (key) syncedBySelector.set(key, value);
}

function syncValue(node: NodesRef, value: string): void {
  node.invoke({ method: 'setValue', params: { value }, fail: () => undefined }).exec();
  remember(node, value);
}

function applyFocusState(frame: NodesRef | null, focused: boolean): void {
  if (!frame) return;
  frame
    .setNativeProps({
      borderColor: focused ? color.focus : color.borderStrong,
      boxShadow: focused ? `0 0 0 2px ${color.primarySubtle}` : 'none',
    })
    .exec();
}

/**
 * Render a token-driven Lynx multi-line text field.
 *
 * @param props controlled value, placeholder, min height and callbacks.
 * @returns a framed Lynx view containing the native textarea.
 */
export function TextArea({
  value,
  placeholder,
  maxLength,
  disabled = false,
  readOnly = false,
  minHeight = 96,
  style,
  id,
  onInput,
  onFocus,
  onBlur,
}: LynxTextAreaProps) {
  let frameNode: NodesRef | null = null;
  let areaNode: NodesRef | null = null;

  const frameStyle: CSSProperties = {
    width: '100%',
    minHeight: `${minHeight}px`,
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    padding: space.sm,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: disabled ? color.border : color.borderStrong,
    borderRadius: radius.md,
    backgroundColor: disabled ? color.subtle : color.surface,
    boxShadow: 'none',
    ...style,
  };

  const areaStyle: CSSProperties = {
    flex: 1,
    width: '100%',
    minHeight: `${minHeight - geometry.space.sm * 2}px`,
    boxSizing: 'border-box',
    borderWidth: '0px',
    borderStyle: 'solid',
    backgroundColor: 'transparent',
    color: disabled ? color.secondary : color.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
  };

  const elementProps: TextAreaElementProps = {
    id,
    value,
    placeholder,
    maxlength: maxLength,
    disabled,
    readonly: readOnly,
    'placeholder-color': color.muted,
    style: areaStyle,
  };

  return (
    <view
      ref={(attached) => {
        frameNode = attached;
      }}
      style={frameStyle}
    >
      <textarea
        {...elementProps}
        ref={(attached) => {
          areaNode = attached;
          if (attached && value !== undefined && lastSynced(attached) !== value) {
            syncValue(attached, value);
          }
        }}
        bindinput={(event) => {
          const next = event.detail.value;
          if (areaNode) remember(areaNode, next);
          onInput?.(next);
        }}
        bindfocus={() => {
          if (!disabled) applyFocusState(frameNode, true);
          onFocus?.(value ?? '');
        }}
        bindblur={() => {
          applyFocusState(frameNode, false);
          onBlur?.(value ?? '');
        }}
      />
    </view>
  );
}
