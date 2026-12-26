import { useId, useLayoutEffect, useState, type HTMLAttributes, type ReactNode } from 'react';
import { Icon } from '@peers-touch/ui';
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
  /**
   * While live (streaming) the process stays expanded so reasoning/tools are
   * visible in the record; once live ends the folded state returns, matching
   * the prototype's `live` + `collapseOnDone` reel. The prop is optional and
   * defaults to false for non-streaming callers.
   */
  live?: boolean;
}

/**
 * The turn header is one disclosure: working duration and chevron share the
 * same semantic action, so no separate visible "record" label is rendered.
 * The record and answer share one reading edge; disclosure never changes data.
 *
 * The process stays mounted so the grid track can animate 1fr <-> 0fr; while
 * folded it is `inert` (removed from the a11y tree and tab order), matching
 * the native <details> behaviour this replaced.
 */
export function TurnTranscript({
  recordLabel, duration, leading, process, status, intervention, revealProcessKey, live = false,
  children, className = '', ...props
}: TurnTranscriptProps) {
  const [recordOpen, setRecordOpen] = useState(false);
  const regionId = useId();
  useLayoutEffect(() => {
    if (revealProcessKey) setRecordOpen(true);
  }, [revealProcessKey]);
  // Streaming owns the expanded state via CSS; once live ends the user's
  // manual disclosure state applies (default folded).
  const expanded = recordOpen || live;
  return <div {...props} className={`pt-turn-transcript ${className}`}>
    {process && <div className={`pt-turn-transcript__record${expanded ? ' is-open' : ' is-collapsed'}${live ? ' is-live' : ''}`}
      data-turn-record data-open={expanded || undefined}>
      <button type="button" id={`${regionId}-trigger`}
        className={`pt-turn-transcript__trigger${leading ? ' pt-turn-transcript__trigger--with-leading' : ''}`}
        aria-label={recordLabel} aria-expanded={expanded} aria-controls={regionId}
        onClick={() => setRecordOpen(open => !open)}>
        {leading && <span className="pt-turn-transcript__leading">{leading}</span>}
        {duration && <span className="pt-turn-transcript__duration">{duration}</span>}
        <Icon iconId="chevron-right" size={14} className="pt-turn-transcript__chevron" />
        {status && <span className="pt-turn-transcript__status">{status}</span>}
      </button>
      <div className="pt-turn-transcript__expand" data-turn-expand>
        <div className="pt-turn-transcript__expand-inner">
          <div className="pt-turn-transcript__process" id={regionId} role="region" aria-labelledby={`${regionId}-trigger`}
            data-turn-process inert={!expanded || undefined}>{process}</div>
        </div>
      </div>
    </div>}
    {intervention}
    <div className="pt-turn-transcript__answer" data-turn-answer>{children}</div>
  </div>;
}

/** Reserve the existing action row so hover/focus does not move the conversation. */
export function MessageActions({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={`pt-message-actions ${className}`} />;
}
