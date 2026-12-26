/**
 * Lynx Input — the shared Peers single-line text field.
 *
 * Structure mirrors the React-DOM `TextField`/`FieldFrame` contract: a token
 * frame `view` owns height, hairline border, md radius, padding and the focus
 * ring, while the native `<input>` is a borderless writing dock. On lynx-web
 * the native `x-input` host is `display:contents` and its `height:inherit`
 * collapses to UA height; the definite-height frame gives the field its box,
 * and the web-core shim restores a block host so percentage heights resolve.
 *
 * The native Lynx `<input>` element has no `value` property; controlled values
 * are synced through the ref `setValue` method. The value emitted by the latest
 * `bindinput` event is marked as user-originated so the round-trip does not
 * reset the caret, while external prop changes (prefill, reset) still sync.
 * On lynx-web the `value` attribute is additionally observed by `x-input`.
 */
import type { CSSProperties, InputProps as LynxInputElementProps, NodesRef } from '@lynx-js/types';

import { color, control, radius, space, typography } from './tokens.ts';

export type LynxInputType = 'text' | 'number' | 'digit' | 'password' | 'tel' | 'email';
export type LynxConfirmType = 'send' | 'search' | 'go' | 'done' | 'next';

export interface LynxInputProps {
  value?: string;
  placeholder?: string;
  type?: LynxInputType;
  confirmType?: LynxConfirmType;
  maxLength?: number;
  disabled?: boolean;
  readOnly?: boolean;
  /** Layout-only styles (flex, width, margin); the frame visuals are owned here. */
  style?: CSSProperties;
  id?: string;
  onInput?: (value: string) => void;
  onConfirm?: (value: string) => void;
  onFocus?: (value: string) => void;
  onBlur?: (value: string) => void;
}

/** Native element props extended with attributes omitted from @lynx-js/types. */
type InputElementProps = LynxInputElementProps & {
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
 * Render a token-driven Lynx text input.
 *
 * @param props controlled value, placeholder and interaction callbacks.
 * @returns a framed Lynx view containing the native input.
 */
export function Input({
  value,
  placeholder,
  type = 'text',
  confirmType,
  maxLength,
  disabled = false,
  readOnly = false,
  style,
  id,
  onInput,
  onConfirm,
  onFocus,
  onBlur,
}: LynxInputProps) {
  let frameNode: NodesRef | null = null;
  let inputNode: NodesRef | null = null;

  const frameStyle: CSSProperties = {
    width: '100%',
    height: control.normal,
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: space.sm,
    paddingRight: space.sm,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: disabled ? color.border : color.borderStrong,
    borderRadius: radius.md,
    backgroundColor: disabled ? color.subtle : color.surface,
    boxShadow: 'none',
    ...style,
  };

  const inputStyle: CSSProperties = {
    flex: 1,
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    paddingLeft: '0px',
    paddingRight: '0px',
    borderWidth: '0px',
    borderStyle: 'solid',
    backgroundColor: 'transparent',
    color: disabled ? color.secondary : color.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
  };

  const elementProps: InputElementProps = {
    id,
    value,
    placeholder,
    type,
    'confirm-type': confirmType,
    maxlength: maxLength,
    disabled,
    readonly: readOnly,
    'placeholder-color': color.muted,
    style: inputStyle,
  };

  return (
    <view
      ref={(attached) => {
        frameNode = attached;
      }}
      style={frameStyle}
    >
      <input
        {...elementProps}
        ref={(attached) => {
          inputNode = attached;
          if (attached && value !== undefined && lastSynced(attached) !== value) {
            syncValue(attached, value);
          }
        }}
        bindinput={(event) => {
          const next = event.detail.value;
          if (inputNode) remember(inputNode, next);
          onInput?.(next);
        }}
        bindconfirm={(event) => onConfirm?.(event.detail.value)}
        bindfocus={(event) => {
          if (!disabled) applyFocusState(frameNode, true);
          onFocus?.(event.detail.value);
        }}
        bindblur={(event) => {
          applyFocusState(frameNode, false);
          onBlur?.(event.detail.value);
        }}
      />
    </view>
  );
}
