/**
 * Flat Lynx token surface for style modules.
 *
 * This is a representation adapter over the shared `@peers-touch/ui-tokens`
 * package (the same source the React-DOM `@peers-touch/ui` Provider injects as
 * `--pt-*`). It exposes the flat `color/space/radius/control/typography`
 * shape Lynx style objects consume, with px/string normalization. It defines no
 * palette or scale values of its own.
 */
import { geometry, getUITokens } from '@peers-touch/ui-tokens';

const px = (value: number): string => `${value}px`;

const lightColor = getUITokens('light').color;

export const color = lightColor;

export const space = {
  xxs: px(geometry.space.xxs),
  xs: px(geometry.space.xs),
  sm: px(geometry.space.sm),
  md: px(geometry.space.md),
  lg: px(geometry.space.lg),
  xl: px(geometry.space.xl),
  xxl: px(geometry.space.xxl),
} as const;

export const radius = {
  xs: px(geometry.radius.xs),
  sm: px(geometry.radius.sm),
  md: px(geometry.radius.md),
  lg: px(geometry.radius.lg),
  xl: px(geometry.radius.xl),
  '2xl': px(geometry.radius['2xl']),
  full: px(geometry.radius.full),
} as const;

export const control = {
  compact: px(geometry.control.compact),
  searchCompact: px(geometry.control.searchCompact),
  row: px(geometry.control.row),
  menu: px(geometry.control.menu),
  normal: px(geometry.control.normal),
  comfortable: px(geometry.control.comfortable),
} as const;

const fontWeight = (value: number): '400' | '500' | '600' | '700' =>
  String(value) as '400' | '500' | '600' | '700';

export const typography = {
  fontFamily: geometry.font.sans,
  monoFamily: geometry.font.mono,
  caption: px(geometry.typography.caption),
  small: px(geometry.typography.small),
  body: px(geometry.typography.body),
  title: px(geometry.typography.title),
  heading: px(geometry.typography.heading4),
  weightRegular: fontWeight(geometry.typography.regular),
  weightMedium: '500' as const,
  weightStrong: fontWeight(geometry.typography.strong),
  lineHeight: geometry.typography.lineHeight,
} as const;

/** Semantic status tone pairs; colors stay independent from brand pine. */
export const statusTone = {
  active: { bg: color.successSubtle, text: color.success },
  warn: { bg: color.warningSubtle, text: color.warning },
  danger: { bg: color.dangerSubtle, text: color.danger },
  neutral: { bg: color.subtle, text: color.secondary },
} as const;
