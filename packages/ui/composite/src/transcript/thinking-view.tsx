import { Icon } from '@peers-touch/ui';
import { useState, type ReactNode } from 'react';

import './thinking-view.css';

export interface ThinkingViewProps {
  /** Raw reasoning text. While live only its last non-empty line is shown. */
  thinking?: string | null;
  /**
   * False while reasoning is streaming: quiet two-line live status (spinner +
   * latest line). True once the turn settles: a single collapsed disclosure.
   */
  done: boolean;
  /** Visible label for the live state (host owns i18n). */
  liveLabel: string;
  /** Visible label for the completed disclosure (host owns i18n). */
  thinkingLabel: string;
  /** Optional trailing status node (e.g. elapsed/reconnect state). */
  trailing?: ReactNode;
  className?: string;
}

function lastReasoningLine(text: string): string {
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  return lines[lines.length - 1] ?? text.trim();
}

/**
 * Promotion of the prototype ThinkingView: reasoning is a quiet, borderless
 * projection that never competes with the reading column. The live state shows
 * one spinning label plus the latest line; the completed state collapses to a
 * single lightweight disclosure and reveals the full trace on demand.
 *
 * Pure presentation: the host owns the reasoning text, lifecycle and i18n.
 */
export function ThinkingView({
  thinking, done, liveLabel, thinkingLabel, trailing, className = '',
}: ThinkingViewProps) {
  const [open, setOpen] = useState(false);
  const latest = thinking ? lastReasoningLine(thinking) : '';
  const rootClass = `pt-thinking${className ? ` ${className}` : ''}`;

  if (!done) {
    return (
      <div className={rootClass} data-pt-thinking="live">
        <div className="pt-thinking__label">
          <Icon iconId="loading" size={13} className="pt-thinking__spin" />
          <span className="pt-thinking__label-text">{liveLabel}</span>
          {trailing}
        </div>
        {latest && (
          <div className="pt-thinking__latest" title={latest} data-pt-thinking-latest>
            {latest}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={rootClass} data-pt-thinking={open ? 'open' : 'closed'}>
      <button
        type="button"
        className="pt-thinking__toggle"
        aria-expanded={open}
        data-pt-thinking-toggle
        onClick={() => setOpen(value => !value)}
      >
        <Icon
          iconId="chevron-right"
          size={13}
          className="pt-thinking__chevron"
          {...(open ? { 'data-open': true } : {})}
        />
        <span className="pt-thinking__label-text">{thinkingLabel}</span>
      </button>
      {open && thinking && (
        <div className="pt-thinking__full" data-pt-thinking-full>{thinking}</div>
      )}
    </div>
  );
}
