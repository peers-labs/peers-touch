/**
 * Lynx Button — the Lynx face of the shared Peers button contract.
 *
 * Visual values come from the shared token theme (see theme.ts). Risk is the
 * only command tone: `danger` is semantic; every other emphasis is neutral or
 * ink, matching @peers-touch/ui-semantics `asActionTone`.
 */
import type { ReactNode } from '@lynx-js/react';

import { lightTheme, type LynxTheme } from './theme.ts';

export type LynxButtonEmphasis = 'primary' | 'secondary' | 'quiet';
export type LynxButtonTone = 'neutral' | 'danger';
export type LynxButtonSize = 'compact' | 'normal';

export interface LynxButtonProps {
  children: ReactNode;
  /** Tap handler; the Lynx renderer binds it to the native `bindtap` event. */
  onClick?: () => void;
  emphasis?: LynxButtonEmphasis;
  tone?: LynxButtonTone;
  size?: LynxButtonSize;
  disabled?: boolean;
  /** Stretch to the full width of the parent. */
  block?: boolean;
  theme?: LynxTheme;
  id?: string;
}

/**
 * Render a token-driven Lynx button.
 *
 * @param props label, emphasis/tone/size and interaction state.
 * @returns a Lynx view button.
 */
export function Button({
  children,
  onClick,
  emphasis = 'primary',
  tone = 'neutral',
  size = 'normal',
  disabled = false,
  block = false,
  theme = lightTheme,
  id,
}: LynxButtonProps) {
  const c = theme.color;
  const danger = tone === 'danger';

  let backgroundColor: string = c.primary;
  let textColor: string = c.onPrimary;
  let borderColor: string = 'transparent';

  if (danger && emphasis === 'primary') {
    backgroundColor = c.danger;
    textColor = c.white;
  } else if (emphasis === 'secondary') {
    backgroundColor = c.subtle;
    textColor = c.text;
  } else if (emphasis === 'quiet') {
    backgroundColor = 'transparent';
    textColor = danger ? c.danger : c.secondary;
  }

  if (disabled) {
    backgroundColor = c.subtle;
    textColor = c.muted;
    borderColor = 'transparent';
  }

  const height = size === 'compact' ? theme.control.compact : theme.control.normal;

  return (
    <view
      id={id}
      bindtap={disabled ? undefined : onClick}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        alignSelf: block ? 'stretch' : 'flex-start',
        // A button never yields width to sibling content; labels stay on one
        // line so compact cards cannot shrink it into a wrapped two-line pill.
        flexShrink: 0,
        height,
        paddingLeft: theme.space.md,
        paddingRight: theme.space.md,
        borderRadius: theme.radius.md,
        backgroundColor,
        borderWidth: emphasis === 'quiet' && !danger ? '0px' : '1px',
        borderColor: emphasis === 'secondary' ? c.borderStrong : borderColor,
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <text
        style={{
          color: textColor,
          fontSize: theme.type.small,
          fontWeight: theme.type.weightStrong,
          whiteSpace: 'nowrap',
        }}
      >
        {children}
      </text>
    </view>
  );
}
