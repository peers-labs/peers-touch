import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  ContentReelLabels,
  ContentReelProps,
  ReelBlock,
  ReelBlockKind,
  ReelBlockStatus,
} from './types';
import './content-reel.css';

const FOLLOW_THRESHOLD = 48;

const DEFAULT_LABELS: Required<ContentReelLabels> = {
  headerLive: '处理中',
  headerDone: '过程记录',
  narration: '思考',
  step: '执行',
  followLatest: '回到最新',
  newContent: '有新内容',
  collapse: '收起',
  expand: '展开',
  detail: '详情',
};

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function StatusIcon({ status }: { status?: ReelBlock['status'] }) {
  if (status === 'running' || status === 'pending') {
    return <span className="cr-spinner" aria-hidden="true" />;
  }
  if (status === 'error') {
    return (
      <svg className="cr-ic cr-ic--danger" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M8 4.6v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="8" cy="11.4" r="0.9" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg className="cr-ic cr-ic--ok" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.2 8.2l1.9 1.9 3.7-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function KindGlyph({ kind }: { kind: ReelBlock['kind'] }) {
  if (kind === 'narration') {
    return (
      <svg className="cr-ic cr-ic--pine" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
        <path d="M3 4.5h10M3 8h7M3 11.5h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'artifact') {
    return (
      <svg className="cr-ic" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
        <path d="M4 2.5h5l3 3V13.5H4z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        <path d="M9 2.5v3h3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg className="cr-ic" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <path d="M6.5 3.5L3 8l3.5 4.5M9.5 3.5L13 8l-3.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ReelStep({ block, labels }: { block: ReelBlock; labels: Required<ContentReelLabels> }) {
  const [open, setOpen] = useState<boolean>(
    block.defaultOpen ?? (block.status === 'running' || block.status === 'pending'),
  );
  const hasDetail = Boolean(block.detail && block.detail.trim());
  const expandable = hasDetail || Boolean(block.body && block.body.length > 90);

  return (
    <div className={`cr-step cr-step--${block.status ?? 'done'}`} data-cr-step={block.id}>
      <div className="cr-step__rail">
        <span className="cr-step__node"><StatusIcon status={block.status} /></span>
      </div>
      <div className="cr-step__body">
        <button
          type="button"
          className="cr-step__head"
          aria-expanded={expandable ? open : undefined}
          onClick={() => expandable && setOpen(v => !v)}
          disabled={!expandable}
        >
          <span className="cr-step__title">{block.title || labels.step}</span>
          {block.meta && <span className="cr-step__meta">{block.meta}</span>}
          {expandable && (
            <svg className={`cr-chevron ${open ? 'is-open' : ''}`} viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>
        {block.body && <p className="cr-step__summary">{block.body}</p>}
        {open && hasDetail && <pre className="cr-step__detail">{block.detail}</pre>}
      </div>
    </div>
  );
}

/**
 * ContentReel — a single auto-following playback region for a generic block
 * stream. It is a presentation primitive: the host produces blocks and owns
 * labels, lifecycle and data. Mobile and desktop reuse the same component;
 * only the surrounding frame / sizing changes.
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
  onFollowChange,
  className = '',
  theme,
}: ContentReelProps) {
  const labels = useMemo(() => ({ ...DEFAULT_LABELS, ...labelOverrides }), [labelOverrides]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [following, setFollowing] = useState(true);
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  useEffect(() => {
    if (collapseOnDone && !live) setCollapsed(true);
  }, [collapseOnDone, live]);
  const [hasNewWhileAway, setHasNewWhileAway] = useState(false);
  const lastCountRef = useRef(blocks.length);

  const applyFollow = useCallback((next: boolean) => {
    setFollowing(prev => {
      if (prev !== next) onFollowChange?.(next);
      return next;
    });
    if (next) setHasNewWhileAway(false);
  }, [onFollowChange]);

  const scrollToLatest = useCallback((smooth: boolean) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' });
  }, []);

  // Follow stream updates while pinned. Depends on the serialized blocks so
  // streaming text deltas (new array identity) also keep the latest in view.
  useLayoutEffect(() => {
    if (collapsed) return;
    if (following) {
      scrollToLatest(false);
    } else if (blocks.length !== lastCountRef.current) {
      setHasNewWhileAway(true);
    }
    lastCountRef.current = blocks.length;
  }, [blocks, following, collapsed, scrollToLatest]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    applyFollow(distance <= FOLLOW_THRESHOLD);
  }, [applyFollow]);

  const jumpToLatest = useCallback(() => {
    applyFollow(true);
    // Wait one frame so any pending content is laid out before smooth scroll.
    requestAnimationFrame(() => scrollToLatest(true));
  }, [applyFollow, scrollToLatest]);

  const themeClass = theme ? `cr--${theme}` : '';
  const rootClass = `cr ${themeClass} ${className}`.trim();
  const headerTitle = title ?? (live ? labels.headerLive : labels.headerDone);

  return (
    <section className={rootClass} data-cr-root aria-label={headerTitle}>
      <header className="cr__header">
        <span className="cr__status" aria-hidden="true">
          {live ? (
            <span className="cr-spinner cr-spinner--pine" />
          ) : (
            <svg className="cr-ic cr-ic--ok" viewBox="0 0 16 16" width="15" height="15">
              <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path d="M5.2 8.2l1.9 1.9 3.7-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </span>
        <h3 className="cr__title">{headerTitle}</h3>
        {collapsed && summary
          ? <span className="cr__trailing cr__summary">{summary}</span>
          : trailing && <span className="cr__trailing">{trailing}</span>}
        <span className="cr__spacer" />
        {!collapsed && !following && (
          <button type="button" className="cr__follow-pill" onClick={jumpToLatest} data-cr-follow>
            <span className="cr__follow-dot" />
            {hasNewWhileAway ? labels.newContent : labels.followLatest}
          </button>
        )}
        <button
          type="button"
          className="cr__collapse"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(v => !v)}
          data-cr-collapse
        >
          {collapsed ? labels.expand : labels.collapse}
          <svg className={`cr-chevron ${collapsed ? '' : 'is-open'}`} viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
            <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </header>

      <div className={`cr__expand${collapsed ? ' is-collapsed' : ''}`} data-cr-expand>
        <div className="cr__expand-inner">
        <div
          ref={scrollRef}
          className="cr__body"
          style={{ maxHeight: typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight }}
          onScroll={handleScroll}
          role="log"
          aria-live="off"
          data-cr-body
        >
          <div className="cr__list" data-cr-list>
            {blocks.length === 0 && <div className="cr__empty" data-cr-empty>· · ·</div>}
            {blocks.map(block => {
              if (block.kind === 'step') {
                return <ReelStep key={block.id} block={block} labels={labels} />;
              }
              if (block.kind === 'status') {
                return (
                  <div key={block.id} className="cr-status" data-cr-status={block.id}>
                    {block.status === 'running' && <span className="cr-spinner cr-spinner--sm" />}
                    <span>{block.body || block.title}</span>
                  </div>
                );
              }
              if (block.kind === 'artifact') {
                return (
                  <div key={block.id} className="cr-artifact" data-cr-artifact={block.id}>
                    <KindGlyph kind="artifact" />
                    <span className="cr-artifact__title">{block.title}</span>
                    {block.meta && <span className="cr-artifact__meta">{block.meta}</span>}
                  </div>
                );
              }
              return (
                <div key={block.id} className="cr-narration" data-cr-narration={block.id}>
                  <span className="cr-narration__tag">{labels.narration}</span>
                  <p className={`cr-narration__text${block.streaming ? ' is-streaming' : ''}`}>
                    {block.body}
                    {block.streaming && <span className="cr-caret" aria-hidden="true" />}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
        </div>
      </div>
    </section>
  );
}

export type { ReelBlock, ReelBlockKind, ReelBlockStatus, ContentReelProps };
