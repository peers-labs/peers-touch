import { describe, expect, it, vi } from 'vitest';
import { geometry } from '@peers-touch/ui-tokens';

import { TextArea } from './TextArea';
import { color, radius, space } from './tokens';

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

function renderArea(props: Parameters<typeof TextArea>[0]) {
  const frame = TextArea(props) as unknown as {
    props: { children: unknown };
    ref?: unknown;
  };
  const area = frame.props.children as { props: Record<string, unknown>; ref?: unknown };
  return {
    frameProps: frame.props as Record<string, unknown>,
    areaProps: area.props,
    frameRef: frame.ref as (node: FakeNode | null) => void,
    areaRef: area.ref as (node: FakeNode | null) => void,
  };
}

describe('lynx TextArea', () => {
  it('renders a tall token frame around a borderless textarea dock', () => {
    const rendered = renderArea({ placeholder: 'PEM', minHeight: 120 });
    const frameStyle = rendered.frameProps.style as Record<string, string>;
    expect(frameStyle.minHeight).toBe('120px');
    expect(frameStyle.padding).toBe(space.sm);
    expect(frameStyle.borderRadius).toBe(radius.md);
    expect(frameStyle.borderColor).toBe(color.borderStrong);

    const areaStyle = rendered.areaProps.style as Record<string, string>;
    expect(areaStyle.borderWidth).toBe('0px');
    expect(areaStyle.backgroundColor).toBe('transparent');
    expect(areaStyle.minHeight).toBe(`${120 - geometry.space.sm * 2}px`);
    expect(rendered.areaProps.placeholder).toBe('PEM');
  });

  it('maps bindinput detail.value to onInput and syncs prefill via setValue', () => {
    const onInput = vi.fn();
    const rendered = renderArea({ value: '', onInput });
    const node = createNode();
    rendered.areaRef(node);
    (rendered.areaProps.bindinput as (event: { detail: { value: string } }) => void)({ detail: { value: 'abc' } });
    expect(onInput).toHaveBeenCalledWith('abc');

    const prefilled = renderArea({ value: 'cert' });
    const node2 = createNode();
    prefilled.areaRef(node2);
    expect(node2.invokes).toEqual([{ method: 'setValue', value: 'cert' }]);
  });

  it('drives the focus ring on the frame', () => {
    const frameNode = createNode();
    const rendered = renderArea({ value: '' });
    rendered.frameRef(frameNode);
    rendered.areaRef(createNode());
    (rendered.areaProps.bindfocus as () => void)();
    expect(frameNode.nativeProps[0].borderColor).toBe(color.focus);
  });
});
