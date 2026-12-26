import { describe, expect, it } from 'vitest';

import { Button } from './Button';

/**
 * ReactLynx only maps the native `bindtap` binding (exposed through the
 * `onTouchTap` alias in the runtime event table); a bare `onClick` prop is
 * forwarded to the web fallback as a DOM attribute and never fires. These
 * tests pin the component output to the binding that actually dispatches.
 */
describe('lynx Button tap binding', () => {
  it('binds the click handler to the native bindtap event', () => {
    const onClick = () => {};
    const element = Button({ children: 'Upload', onClick });

    expect(element.props.bindtap).toBe(onClick);
    expect(element.props.onClick).toBeUndefined();
  });

  it('omits the tap handler while disabled', () => {
    const element = Button({ children: 'Upload', onClick: () => {}, disabled: true });

    expect(element.props.bindtap).toBeUndefined();
  });

  it('never shrinks or wraps its label inside narrow card rows', () => {
    const element = Button({ children: 'Install adapter' });
    expect(element.props.style.flexShrink).toBe(0);

    const label = element.props.children;
    expect(label.props.style.whiteSpace).toBe('nowrap');
  });
});
