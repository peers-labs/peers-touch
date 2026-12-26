import { describe, expect, it } from 'vitest';

import { geometry, getUITokens } from '@peers-touch/ui-tokens';

import { createLynxTheme, darkTheme, lightTheme } from './theme';

describe('lynx theme token provenance', () => {
  it('derives colors from the shared token package rather than local values', () => {
    const shared = getUITokens('light');
    expect(lightTheme.color.canvas).toBe(shared.color.canvas);
    expect(lightTheme.color.accent).toBe(shared.color.accent);
    expect(lightTheme.color.danger).toBe(shared.color.danger);
  });

  it('exposes the same geometry scale as --pt-* variables in px', () => {
    expect(lightTheme.space.md).toBe(`${geometry.space.md}px`);
    expect(lightTheme.radius.md).toBe(`${geometry.radius.md}px`);
    expect(lightTheme.control.normal).toBe(`${geometry.control.normal}px`);
    expect(lightTheme.radius.full).toBe(`${geometry.radius.full}px`);
  });

  it('follows the shared dark palette', () => {
    const sharedDark = getUITokens('dark');
    expect(darkTheme.mode).toBe('dark');
    expect(darkTheme.color.canvas).toBe(sharedDark.color.canvas);
  });

  it('returns mode-scoped independent instances', () => {
    const light = createLynxTheme('light');
    const dark = createLynxTheme('dark');
    expect(light.color.canvas).not.toBe(dark.color.canvas);
    expect(light.type.weightStrong).toBe(String(geometry.typography.strong));
  });
});
