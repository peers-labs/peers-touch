import { describe, expect, it, vi } from 'vitest';

import { Input } from './Input';
import { color, control, radius, space, typography } from './tokens';

interface FakeNode {
  invokes: Array<{ method: string; value?: string }>;
  nativeProps: Array<Record<string, unknown>>;
  invoke(options: { method: string; params?: Record<string, unknown> }): { exec: () => void };
  setNativeProps(props: Record<string, unknown>): { exec: () => void };
}

function createNode(): FakeNode {
  const node: FakeNode = {
    invokes: [],
    nativeProps: [],
    invoke(options) {
      node.invokes.push({ method: options.method, value: options.params?.value as string | undefined });
      return { exec: () => undefined };
    },
    setNativeProps(props) {
      node.nativeProps.push(props);
      return { exec: () => undefined };
    },
  };
  return node;
}

interface RenderedInput {
  frameProps: Record<string, unknown>;
  inputProps: Record<string, unknown>;
  frameRef: (node: FakeNode | null) => void;
  inputRef: (node: FakeNode | null) => void;
}

function renderInput(props: Parameters<typeof Input>[0]): RenderedInput {
  const frame = Input(props) as unknown as {
    props: { children: unknown };
    ref?: unknown;
  };
  const input = frame.props.children as {
    props: Record<string, unknown>;
    ref?: unknown;
  };
  return {
    frameProps: frame.props as Record<string, unknown>,
    inputProps: input.props,
    frameRef: frame.ref as (node: FakeNode | null) => void,
    inputRef: input.ref as (node: FakeNode | null) => void,
  };
}

describe('lynx Input', () => {
  it('renders a token frame view around a borderless input dock', () => {
    const rendered = renderInput({ placeholder: 'Name', style: { flex: 1 } });
    const frameStyle = rendered.frameProps.style as Record<string, string | number>;
    expect(frameStyle.height).toBe(control.normal);
    expect(frameStyle.paddingLeft).toBe(space.sm);
    expect(frameStyle.paddingRight).toBe(space.sm);
    expect(frameStyle.borderRadius).toBe(radius.md);
    expect(frameStyle.borderColor).toBe(color.borderStrong);
    expect(frameStyle.backgroundColor).toBe(color.surface);
    expect(frameStyle.flex).toBe(1);

    const inputStyle = rendered.inputProps.style as Record<string, string>;
    expect(inputStyle.borderWidth).toBe('0px');
    expect(inputStyle.backgroundColor).toBe('transparent');
    expect(inputStyle.height).toBe('100%');
    expect(rendered.inputProps.placeholder).toBe('Name');
    expect(rendered.inputProps['placeholder-color']).toBe(color.muted);
  });

  it('forwards type and confirm-type', () => {
    const rendered = renderInput({ type: 'password', confirmType: 'search' });
    expect(rendered.inputProps.type).toBe('password');
    expect(rendered.inputProps['confirm-type']).toBe('search');
  });

  it('maps bindinput detail.value to onInput', () => {
    const onInput = vi.fn();
    const rendered = renderInput({ value: '', onInput });
    const node = createNode();
    rendered.inputRef(node);
    (rendered.inputProps.bindinput as (event: { detail: { value: string } }) => void)({ detail: { value: 'abc' } });
    expect(onInput).toHaveBeenCalledWith('abc');
  });

  it('syncs the initial controlled value through setValue on attach', () => {
    const node = createNode();
    const rendered = renderInput({ value: 'prefill' });
    rendered.inputRef(node);
    expect(node.invokes).toEqual([{ method: 'setValue', value: 'prefill' }]);
  });

  it('does not echo user input back through setValue on re-render', () => {
    const node = createNode();
    const first = renderInput({ value: '', onInput: () => undefined });
    first.inputRef(node);
    (first.inputProps.bindinput as (event: { detail: { value: string } }) => void)({ detail: { value: 'abc' } });

    const second = renderInput({ value: 'abc', onInput: () => undefined });
    second.inputRef(node);
    expect(node.invokes.filter((call) => call.method === 'setValue')).toHaveLength(1);
  });

  it('syncs external value changes such as form resets', () => {
    const node = createNode();
    const first = renderInput({ value: 'typed' });
    first.inputRef(node);
    (first.inputProps.bindinput as (event: { detail: { value: string } }) => void)({ detail: { value: 'typed' } });

    const reset = renderInput({ value: '' });
    reset.inputRef(node);
    expect(node.invokes).toContainEqual({ method: 'setValue', value: '' });
  });

  it('drives the frame focus ring on focus and restores it on blur', () => {
    const frameNode = createNode();
    const inputNode = createNode();
    const onFocus = vi.fn();
    const onBlur = vi.fn();
    const rendered = renderInput({ value: '', onFocus, onBlur });
    rendered.frameRef(frameNode);
    rendered.inputRef(inputNode);

    (rendered.inputProps.bindfocus as (event: { detail: { value: string } }) => void)({ detail: { value: '' } });
    expect(frameNode.nativeProps[0].borderColor).toBe(color.focus);
    expect(frameNode.nativeProps[0].boxShadow).toContain(color.primarySubtle);
    expect(onFocus).toHaveBeenCalledWith('');

    (rendered.inputProps.bindblur as (event: { detail: { value: string } }) => void)({ detail: { value: '' } });
    expect(frameNode.nativeProps[1].borderColor).toBe(color.borderStrong);
    expect(onBlur).toHaveBeenCalledWith('');
  });

  it('renders the disabled frame without focus ring changes', () => {
    const frameNode = createNode();
    const rendered = renderInput({ value: '', disabled: true });
    expect(rendered.inputProps.disabled).toBe(true);
    const frameStyle = rendered.frameProps.style as Record<string, string>;
    expect(frameStyle.backgroundColor).toBe(color.subtle);
    rendered.frameRef(frameNode);
    rendered.inputRef(createNode());
    (rendered.inputProps.bindfocus as (event: { detail: { value: string } }) => void)({ detail: { value: '' } });
    expect(frameNode.nativeProps).toHaveLength(0);
  });

  it('forwards confirm events', () => {
    const onConfirm = vi.fn();
    const rendered = renderInput({ value: 'q', confirmType: 'search', onConfirm });
    (rendered.inputProps.bindconfirm as (event: { detail: { value: string } }) => void)({ detail: { value: 'q' } });
    expect(onConfirm).toHaveBeenCalledWith('q');
  });
});
