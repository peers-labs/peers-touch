import { describe, expect, it, vi } from 'vitest';

import { Switch } from './Switch';

describe('lynx Switch', () => {
  it('renders the checked knob offset and toggles on tap', () => {
    const onChange = vi.fn();
    const element = Switch({ checked: true, onChange });

    expect(element.props.children.props.style.marginLeft).toBe('16px');
    element.props.bindtap();
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('renders the unchecked knob at origin', () => {
    const element = Switch({ checked: false });
    expect(element.props.children.props.style.marginLeft).toBe('0px');
  });

  it('does not call onChange when disabled', () => {
    const onChange = vi.fn();
    const element = Switch({ checked: false, disabled: true, onChange });
    element.props.bindtap();
    expect(onChange).not.toHaveBeenCalled();
  });
});
