import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useReelFollow } from './use-reel-follow';
import type { ContentReelLabels, ContentReelProps, ContentReelBlock } from './content-reel.types';
import './content-reel.css';

const DEFAULT_LABELS: Required<ContentReelLabels> = {
  headerLive: '处理中',
  headerDone: '过程记录',
  narration: '思考',
  step: '执行',
  followLatest: '回到最新',
  newContent: '有新内容',
  collapse: '收起',
  expand: '展开',
};

function Spinner({ pine = false, small = false }: { pine?: boolean; small?: boolean }) {
  return <span className={`pt-reel-spinner${pine ? ' pt-reel-spinner--pine' : ''}${small ? ' pt-reel-spinner--sm' : ''}`} aria-hidden="true" />;
}

function DoneIcon() {
  return (
    <svg className="pt-reel-ic pt-reel-ic--ok" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.2 8.2l1.9 1.9 3.7-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DefaultBlock({ block, labels }: { block: ContentReelBlock; labels: Required<ContentReelLabels> }) {
  const [open, setOpen] = useState(block.defaultOpen ?? (block.status === 'running' || block.status === 'pending'));
  if (block.kind === 'step') {
    const expandable = Boolean(block.detail || (block.body && block.body.length > 90));
    return (
      <div className={`pt-reel-step pt-reel-step--${block.status ?? 'done'}`}>
        <div className="pt-reel-step__rail">
          <span className="pt-reel-step__node">
            {block.status === 'running' || block.status === 'pending'
              ? <Spinner small />
              : block.status === 'error'
                ? <span className="pt-reel-step__err">!</span>
                : <DoneIcon />}
          </span>
        </div>
        <div className="pt-reel-step__body">
          <button type="button" className="pt-reel-step__head" disabled={!expandable}
            aria-expanded={expandable ? open : undefined}
            onClick={() => expandable && setOpen(v => !v)}>
            <span className="pt-reel-step__title">{block.title || labels.step}</span>
            {block.meta && <span className="pt-reel-step__meta">{block.meta}</span>}
            {expandable && <svg className={`pt-reel-chevron ${open ? 'is-open' : ''}`} viewBox="0 0 16 16" width="13" height="13"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
          </button>
          {block.body && <p className="pt-reel-step__summary">{block.body}</p>}
          {open && block.detail && <pre className="pt-reel-step__detail">{block.detail}</pre>}
        </div>
      </div>
    );
  }
  if (block.kind === 'status') {
    return <div className="pt-reel-status">{block.status === 'running' && <Spinner small />}<span>{block.body || block.title}</span></div>;
  }
  if (block.kind === 'artifact') {
    return (
      <div className="pt-reel-artifact">
        <span className="pt-reel-artifact__title">{block.title}</span>
        {block.meta && <span className="pt-reel-artifact__meta">{block.meta}</span>}
      </div>
    );
  }
  return (
    <div className="pt-reel-narration">
      <span className="pt-reel-narration__tag">{labels.narration}</span>
      <p className={`pt-reel-narration__text${block.streaming ? ' is-streaming' : ''}`}>
        {block.body}
        {block.streaming && <span className="pt-reel-caret" aria-hidden="true" />}
      </p>
    </div>
  );
}

/**
 * ContentReel — a single card presenting a generic streaming block sequence.
 * For hosts that already own rich row cards, prefer ReelViewport + renderBlock.
 */
export function ContentReel({
  blocks,
  live = false,
  title,
  trailing,
  labels: labelOverrides,
  maxHeight = 320,
  defaultCollapsed = false,
  collapseOnDone = false,
  summary,
  renderBlock,
  footer,
  onFollowChange,
  className = '',
  theme,
}: ContentReelProps) {
  const labels = useMemo(() => ({ ...DEFAULT_LABELS, ...labelOverrides }), [labelOverrides]);
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const follow = useReelFollow([blocks], live);
  follow.setFollowChangeHandler(onFollowChange);

  // DeepSeek/Doubao behaviour: collapse to one summary line once the stream settles.
  useEffect(() => {
    if (collapseOnDone && !live) setCollapsed(true);
  }, [collapseOnDone, live]);

  const headerTitle = title ?? (live ? labels.headerLive : labels.headerDone);
  const themeClass = theme ? `pt-reel--${theme}` : '';
  const collapsedSummary: ReactNode = collapsed && summary ? summary : null;

  return (
    <section className={`pt-reel ${themeClass} ${className}`.trim()} data-pt-content-reel aria-label={headerTitle}>
      <header className="pt-reel__header">
        <span className="pt-reel__status" aria-hidden="true">{live ? <Spinner pine /> : <DoneIcon />}</span>
        <h3 className="pt-reel__title">{headerTitle}</h3>
        {collapsedSummary ?? trailing}
        {!collapsed && <span className="pt-reel__spacer" />}
        {!collapsed && !follow.following && (
          <button type="button" className="pt-reel__follow" onClick={follow.jumpToLatest} data-pt-reel-follow>
            <span className="pt-reel__follow-dot" />{labels.followLatest}
          </button>
        )}
        <button type="button" className="pt-reel__collapse" aria-expanded={!collapsed}
          onClick={() => setCollapsed(v => !v)} data-pt-reel-collapse>
          {collapsed ? labels.expand : labels.collapse}
          <svg className={`pt-reel-chevron ${collapsed ? '' : 'is-open'}`} viewBox="0 0 16 16" width="13" height="13"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </header>

      <div
        className={`pt-reel__expand${collapsed ? ' is-collapsed' : ''}`}
        data-pt-reel-expand
        // Keep the body mounted so the grid track can animate 1fr -> 0fr;
        // while collapsed it is removed from the a11y tree and tab order.
        inert={collapsed}
        aria-hidden={collapsed || undefined}
      >
        <div className="pt-reel__expand-inner">
          <div
            ref={follow.scrollRef}
            className="pt-reel__body"
            style={{ maxHeight: typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight }}
            onScroll={follow.handleScroll}
            role="log"
            aria-live="off"
            data-pt-reel-body
          >
            <div className="pt-reel__list">
              {blocks.length === 0 && <div className="pt-reel__empty">· · ·</div>}
              {blocks.map(block => (
                <div key={block.id} data-pt-reel-block={block.kind}>
                  {renderBlock ? renderBlock(block) : <DefaultBlock block={block} labels={labels} />}
                </div>
              ))}
              {footer}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
