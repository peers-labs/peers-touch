import { describe, expect, it, vi } from 'vitest';

import { Checkbox } from './Checkbox';
import { color } from './tokens';

describe('lynx Checkbox', () => {
  it('renders the check glyph when checked and toggles on tap', () => {
    const onChange = vi.fn();
    const element = Checkbox({ checked: true, onChange });

    expect(element.props.style.backgroundColor).toBe(color.primary);
    expect(element.props.children.props.children).toBe('✓');
    element.props.bindtap();
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('renders empty when unchecked and toggles to checked', () => {
    const onChange = vi.fn();
    const element = Checkbox({ checked: false, onChange });

    expect(element.props.style.backgroundColor).toBe(color.surface);
    expect(element.props.children).toBeNull();
    element.props.bindtap();
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('does not bind tap when disabled', () => {
    const onChange = vi.fn();
    const element = Checkbox({ checked: false, disabled: true, onChange });
    expect(element.props.bindtap).toBeUndefined();
  });
});
