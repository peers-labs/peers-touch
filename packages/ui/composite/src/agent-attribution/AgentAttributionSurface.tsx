import { useState } from 'react';
import { Button, Icon } from '@peers-touch/ui';
import type { AgentAttributionSurfaceProps } from './types';
import './agent-attribution.css';

/**
 * Shared turn-context attribution surface promoted from the ui-system
 * TurnAttributionView and the production TurnAttribution contract. Hosts map
 * their proto/projection to neutral chips/details and own i18n; this surface
 * owns the chip row, expandable detail and the stable data-attribution-* hooks.
 */
export function AgentAttributionSurface({
  turnId, attemptId, chips, details, labels, className = '',
}: AgentAttributionSurfaceProps) {
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen(value => !value);

  return (
    <div
      className={`ptc-attr${className ? ` ${className}` : ''}`}
      data-turn-attribution
      data-turn-attribution-turn-id={turnId}
      data-turn-attribution-attempt-id={attemptId}
    >
      <div className="ptc-attr__chips" aria-label={labels.sources}>
        {chips.map(chip => (
          <Button
            key={chip.key}
            actionId={chip.actionId}
            emphasis="quiet"
            density="compact"
            className={`ptc-attr__chip${chip.warning ? ' is-warning' : ''}`}
            aria-expanded={open}
            aria-label={chip.ariaLabel}
            data-attribution-kind={chip.kindKey}
            data-attribution-count={chip.count}
            data-attribution-outcome={chip.outcome}
            leading={<Icon iconId={chip.iconId} size={12} />}
            onActivate={toggle}
          >
            <span className="ptc-attr__chip-label">{chip.label}</span>
          </Button>
        ))}
        <Button
          actionId="attribution.sources-toggle"
          emphasis="quiet"
          density="compact"
          className="ptc-attr__toggle"
          aria-expanded={open}
          leading={<Icon iconId="file-text" size={12} />}
          onActivate={toggle}
        >
          {labels.sources}
          <Icon
            iconId="chevron-down"
            size={12}
            className="ptc-attr__chevron"
            style={{ transform: open ? 'rotate(180deg)' : 'none' }}
          />
        </Button>
      </div>

      {open && (
        <section className="ptc-attr__detail" aria-label={labels.details}>
          <div className="ptc-attr__detail-head">
            <strong>{labels.sources}</strong>
            <span>{labels.pinned}</span>
          </div>
          <div className="ptc-attr__detail-list">
            {details.map(detail => (
              <div
                key={detail.key}
                className="ptc-attr__row"
                data-attribution-detail-kind={detail.kindKey}
                data-attribution-detail-outcome={detail.outcomeKey}
              >
                <span className="ptc-attr__row-icon">
                  <Icon iconId={detail.iconId} size={13} />
                </span>
                <span className="ptc-attr__row-body">
                  <span className="ptc-attr__row-title">
                    <span className="ptc-attr__row-name">{detail.name}</span>
                    {detail.version && (
                      <span className="ptc-attr__row-version">v{detail.version}</span>
                    )}
                  </span>
                  <span className="ptc-attr__row-reason">{detail.reasonLabel}</span>
                </span>
                <span className={`ptc-attr__outcome is-${detail.tone}`}>
                  {detail.outcomeLabel}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** Quiet unavailable marker used when the projection reports UNAVAILABLE. */
export function AgentAttributionUnavailable({ label, className = '' }: { label: string; className?: string }) {
  return (
    <span className={`ptc-attr-unavailable${className ? ` ${className}` : ''}`} data-turn-attribution-state="unavailable">
      <Icon iconId="file-text" size={12} />
      {label}
    </span>
  );
}
