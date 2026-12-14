import { Icon } from '@peers-touch/ui';

export interface PullToRefreshIndicatorProps {
  readonly distance: number;
  readonly dragging: boolean;
  readonly refreshing: boolean;
  readonly armed: boolean;
  /** Accessible/visible label for the current state (owned by the caller i18n). */
  readonly label: string;
  readonly refreshingLabel?: string;
}

/**
 * Zero-height-until-revealed pull indicator. It occupies no layout when idle
 * (the parent clips overflow). Visual grammar uses shared pt tokens.
 */
export function PullToRefreshIndicator({
  distance,
  dragging,
  refreshing,
  armed,
  label,
  refreshingLabel,
}: PullToRefreshIndicatorProps) {
  const accessibleLabel = refreshing && refreshingLabel ? refreshingLabel : label;
  return (
    <div
      className="ptr-indicator"
      data-refreshing={refreshing || undefined}
      style={{
        height: `${distance}px`,
        transition: dragging ? 'none' : 'height 220ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      aria-hidden={distance === 0 && !refreshing}
    >
      <span
        className={[
          'ptr-indicator__chip',
          refreshing ? 'ptr-indicator__chip--refreshing' : '',
          armed ? 'ptr-indicator__chip--armed' : '',
        ].filter(Boolean).join(' ')}
        role="status"
        aria-label={accessibleLabel}
      >
        {refreshing ? (
          <Icon iconId="refresh-cw" size={18} className="ptr-indicator__spinner" />
        ) : (
          <Icon
            iconId="chevron-down"
            size={18}
            className={`ptr-indicator__arrow${armed ? ' ptr-indicator__arrow--armed' : ''}`}
          />
        )}
      </span>
    </div>
  );
}
