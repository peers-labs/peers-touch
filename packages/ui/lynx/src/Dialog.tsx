/**
 * Lynx Dialog — the shared Peers modal surface.
 *
 * Self-contained overlay built on native Lynx elements so the package keeps
 * no dependency on a specific headless component library. Token-driven panel,
 * fixed header/footer and a scrolling body. Controlled via `open`; backdrop
 * tap and the close button call `onClose`.
 */
import type { ReactNode } from '@lynx-js/react';

import { Button } from './Button.tsx';
import { color, radius, space, typography } from './tokens.ts';

export interface LynxDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  /**
   * Fixed slot between the header and the scrolling body (for example a tab
   * bar). It stays visible while the body scrolls; use together with `height`
   * for tabbed dialogs.
   */
  headerExtra?: ReactNode;
  /** Optional footer actions; the built-in close button stays in the header. */
  footer?: ReactNode;
  width?: string;
  /**
   * Fixed panel height. Required for tabbed dialogs so switching tabs never
   * changes the outer frame; the body scrolls internally. The panel is still
   * capped by maxHeight 90vh on short viewports.
   */
  height?: string;
  id?: string;
}

export function Dialog({
  open,
  onClose,
  title,
  subtitle,
  children,
  headerExtra,
  footer,
  width = '560px',
  height,
  id,
}: LynxDialogProps) {
  if (!open) return null;
  return (
    <view
      id={id}
      style={{
        position: 'fixed',
        left: '0px',
        top: '0px',
        right: '0px',
        bottom: '0px',
        zIndex: 1000,
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        padding: space.xl,
      }}
    >
      <view
        bindtap={onClose}
        style={{
          position: 'absolute',
          left: '0px',
          top: '0px',
          right: '0px',
          bottom: '0px',
          backgroundColor: 'rgba(17,20,18,0.42)',
        }}
      />
      <view
        style={{
          width,
          ...(height ? { height } : {}),
          maxWidth: '100%',
          maxHeight: '90vh',
          backgroundColor: color.surface,
          borderRadius: radius.xl,
          boxShadow: '0 18px 44px rgba(22,26,24,0.22)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <view
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'flex-start',
            paddingLeft: space.xl,
            paddingRight: space.lg,
            paddingTop: space.lg,
            paddingBottom: space.md,
          }}
        >
          <view style={{ display: 'flex', flexGrow: 1, flexShrink: 1, flexDirection: 'column' }}>
            <text
              style={{
                fontSize: typography.heading,
                fontWeight: typography.weightStrong,
                color: color.text,
              }}
            >
              {title}
            </text>
            {subtitle ? (
              <text
                style={{
                  marginTop: space.xxs,
                  fontSize: typography.small,
                  color: color.muted,
                }}
              >
                {subtitle}
              </text>
            ) : null}
          </view>
          <Button emphasis="quiet" size="compact" onClick={onClose}>
            ✕
          </Button>
        </view>

        {headerExtra ? (
          <view
            style={{
              paddingLeft: space.xl,
              paddingRight: space.xl,
              paddingBottom: space.sm,
              borderBottomWidth: '1px',
              borderColor: color.border,
            }}
          >
            {headerExtra}
          </view>
        ) : null}

        <scroll-view
          scroll-orientation="vertical"
          style={{ flex: 1, minHeight: '0px' }}
        >
          <view
            style={{
              display: 'flex',
              flexDirection: 'column',
              paddingLeft: space.xl,
              paddingRight: space.xl,
              paddingBottom: space.lg,
            }}
          >
            {children}
          </view>
        </scroll-view>

        {footer ? (
          <view
            style={{
              display: 'flex',
              flexDirection: 'row',
              justifyContent: 'flex-end',
              gap: space.sm,
              paddingLeft: space.xl,
              paddingRight: space.xl,
              paddingTop: space.md,
              paddingBottom: space.lg,
              borderTopWidth: '1px',
              borderColor: color.border,
            }}
          >
            {footer}
          </view>
        ) : null}
      </view>
    </view>
  );
}
