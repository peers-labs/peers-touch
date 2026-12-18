import { useLayoutEffect, useState, type HTMLAttributes, type ReactNode } from 'react';
import { Icon } from './icon';
import './turn-transcript.css';

export interface TurnTranscriptProps extends HTMLAttributes<HTMLDivElement> {
  /** Accessible name for the folded record; it is never rendered as visible text. */
  recordLabel: string;
  /** Working time shown beside the chevron, e.g. "工作 5 分 2 秒". Omit when unknown. */
  duration?: ReactNode;
  /**
   * Optional leading header content (e.g. message icon/time/status) rendered on
   * the same disclosure line as the duration and chevron. Keeps the turn
   * summary to one row instead of a separate metadata line plus a lone chevron.
   */
  leading?: ReactNode;
  process?: ReactNode;
  status?: ReactNode;
  /** Decisions requiring an answer remain reachable while the record is folded. */
  intervention?: ReactNode;
  /** A new navigation key reveals process once; subsequent user toggles stay owned here. */
  revealProcessKey?: string;
}

/**
 * The turn header is one disclosure: working duration and chevron share the
 * same semantic action, so no separate visible "record" label is rendered.
 * The record and answer share one reading edge; disclosure never changes data.
 */
export function TurnTranscript({
  recordLabel, duration, leading, process, status, intervention, revealProcessKey, children, className = '', ...props
}: TurnTranscriptProps) {
  const [recordOpen, setRecordOpen] = useState(false);
  useLayoutEffect(() => {
    if (revealProcessKey) setRecordOpen(true);
  }, [revealProcessKey]);
  return <div {...props} className={`pt-turn-transcript ${className}`}>
    {process && <details className="pt-turn-transcript__record" data-turn-record
      open={recordOpen} onToggle={event => setRecordOpen(event.currentTarget.open)}>
      <summary className={`pt-turn-transcript__trigger${leading ? ' pt-turn-transcript__trigger--with-leading' : ''}`} aria-label={recordLabel}>
        {leading && <span className="pt-turn-transcript__leading">{leading}</span>}
        {duration && <span className="pt-turn-transcript__duration">{duration}</span>}
        <Icon iconId="chevron-right" size={14} className="pt-turn-transcript__chevron" />
        {status && <span className="pt-turn-transcript__status">{status}</span>}
      </summary>
      <div className="pt-turn-transcript__process" data-turn-process>{process}</div>
    </details>}
    {intervention}
    <div className="pt-turn-transcript__answer" data-turn-answer>{children}</div>
  </div>;
}

/** Reserve the existing action row so hover/focus does not move the conversation. */
export function MessageActions({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={`pt-message-actions ${className}`} />;
}
