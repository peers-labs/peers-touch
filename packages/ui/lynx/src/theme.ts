/**
 * Lynx theme adapter for the shared Peers UI token system.
 *
 * This module contains NO palette values of its own. Colors, geometry,
 * typography and motion are derived from `@peers-touch/ui-tokens`, the same
 * single source the React-DOM `@peers-touch/ui` Provider injects as
 * `--pt-*` variables. The web and Lynx faces therefore cannot drift: updating
 * the token package changes both renderers.
 *
 * Lynx style objects consume concrete strings/numbers, so the numeric
 * geometry scale is converted to px here. This is a representation adapter, not
 * a second design source.
 */
import { geometry, getUITokens } from '@peers-touch/ui-tokens';

export type LynxThemeMode = 'light' | 'dark';

const px = (value: number): string => `${value}px`;

const toPxScale = <K extends string>(scale: Record<K, number>): Record<K, string> =>
  Object.fromEntries(Object.entries(scale).map(([key, value]) => [key, px(value as number)])) as Record<K, string>;

/** Map the numeric font-weight token to the Lynx fontWeight string union. */
const toFontWeight = (value: number): '400' | '500' | '600' | '700' =>
  String(value) as '400' | '500' | '600' | '700';

/**
 * Build the Lynx style theme for one mode.
 *
 * @param mode light or dark token palette.
 * @returns token values shaped for Lynx inline styles.
 */
export function createLynxTheme(mode: LynxThemeMode = 'light') {
  const tokens = getUITokens(mode);

  return {
    mode,
    color: tokens.color,
    space: toPxScale(geometry.space),
    radius: toPxScale(geometry.radius),
    control: toPxScale(geometry.control),
    font: {
      family: geometry.font.sans,
      mono: geometry.font.mono,
    },
    type: {
      body: px(geometry.typography.body),
      small: px(geometry.typography.small),
      heading: px(geometry.typography.heading4),
      title: px(16),
      weightRegular: toFontWeight(geometry.typography.regular),
      weightMedium: '500',
      weightStrong: toFontWeight(geometry.typography.strong),
      lineHeight: geometry.typography.lineHeight,
    },
    motion: {
      fast: `${geometry.motion.fast}ms`,
      normal: `${geometry.motion.normal}ms`,
      overlay: `${geometry.motion.overlay}ms`,
      emphasizedEase: geometry.motion.overlayEase,
    },
    shadow: tokens.shadow,
  } as const;
}

export type LynxTheme = ReturnType<typeof createLynxTheme>;

/** Default light theme for components that do not yet receive a theme. */
export const lightTheme: LynxTheme = createLynxTheme('light');

/** Dark theme mirroring the shared token dark palette. */
export const darkTheme: LynxTheme = createLynxTheme('dark');
