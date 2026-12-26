/**
 * Small presentational building blocks for PluginMarketSurface.
 *
 * All blocks are pure render + local UI state; no data or storage access.
 * Icons come from the built-in inline SVG set (no lucide-react import).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Segmented, TextField, Tooltip } from '@peers-touch/ui';
import { MarketIcon, resolveMarketIcon } from './market-icons';
import type { CompositeTranslate } from '../i18n';
import type { MarketIconName, MarketKind, MarketMark } from './plugin-market.types';

/** Solid gradient brand block with a deterministic short glyph. */
export function MarketBrandMark({ mark, size = 38 }: { mark: MarketMark; size?: number }) {
  return (
    <span
      aria-hidden
      className="pm-brand-mark"
      style={{
        width: size,
        height: size,
        borderRadius: size / 3.4,
        fontSize: size * 0.42,
        fontWeight: 700,
        color: '#fff',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: `linear-gradient(135deg, hsl(${mark.hue} 38% 44%), hsl(${mark.hue} 32% 31%))`,
        flex: '0 0 auto',
      }}
    >
      {mark.label}
    </span>
  );
}

/** Card-facing icon mark (the original IconMark contract). */
export function MarketIconMark({ mark, size = 44 }: { mark: MarketMark; size?: number }) {
  return (
    <div
      className="pm-icon"
      style={{
        width: size,
        height: size,
        flexBasis: size,
        borderRadius: size / 4,
        background: `linear-gradient(135deg, hsl(${mark.hue} 38% 42%), hsl(${mark.hue} 32% 30%))`,
      }}
    >
      {mark.label}
    </div>
  );
}

const KIND_OPTIONS: { id: MarketKind; labelKey: string; available: boolean }[] = [
  { id: 'applet', labelKey: 'market.kind.applet', available: true },
  { id: 'agent', labelKey: 'market.kind.agent', available: true },
];

/** Shared kind scope Segmented (North Star sub-bar and standalone bar). */
export function MarketKindTabs({
  value,
  onChange,
  className,
  t,
}: {
  value: MarketKind;
  onChange: (tab: MarketKind) => void;
  className?: string;
  t: CompositeTranslate;
}) {
  return (
    <Segmented<MarketKind>
      className={className ?? 'pm-type-segmented'}
      density="compact"
      aria-label={t('market.kind.tabsAria')}
      value={value}
      onValueChange={(v) => v && onChange(v)}
      options={KIND_OPTIONS.map((option) => ({
        value: option.id,
        label: (
          <span className="pm-seg-label">
            {t(option.labelKey)}
            {!option.available && <span className="soon">{t('market.kind.soon')}</span>}
          </span>
        ),
        availability: option.available ? undefined : { kind: 'disabled' as const, reason: '后续切片接入' },
      }))}
    />
  );
}

/**
 * Horizontally scrollable strip with edge fade masks. The strip never wraps;
 * fades appear only on edges that hide overflow content.
 */
export function KindScroller({
  children,
  className = 'pm-kind-scroll',
  ariaLabel,
}: {
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true, scrollable: false });

  const update = () => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdges({
      start: el.scrollLeft <= 2,
      end: el.scrollLeft >= max - 2,
      scrollable: max > 2,
    });
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [children]);

  const fade = 22;
  const mask = !edges.scrollable || (edges.start && edges.end)
    ? undefined
    : edges.start
      ? `linear-gradient(to right, #000 0, #000 calc(100% - ${fade}px), transparent 100%)`
      : edges.end
        ? `linear-gradient(to right, transparent 0, #000 ${fade}px, #000 100%)`
        : `linear-gradient(to right, transparent 0, #000 ${fade}px, #000 calc(100% - ${fade}px), transparent 100%)`;

  return (
    <div
      ref={ref}
      className={className}
      style={{ WebkitMaskImage: mask, maskImage: mask }}
      onScroll={update}
      aria-label={ariaLabel}
    >
      {children}
    </div>
  );
}

/** One-line launcher name with tail fade and a themed tooltip. */
export function LaunchName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [faded, setFaded] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setFaded(el.scrollWidth > el.clientWidth + 1);
    update();
    const frame = requestAnimationFrame(update);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    let cancelled = false;
    document.fonts?.ready.then(() => { if (!cancelled) update(); }).catch(() => undefined);
    return () => { cancelled = true; cancelAnimationFrame(frame); observer.disconnect(); };
  }, [name]);

  return (
    <Tooltip label={name} placement="bottom" className="pm-launch-name-tip">
      <span ref={ref} className={`pm-launch-name${faded ? ' is-faded' : ''}`}>{name}</span>
    </Tooltip>
  );
}

/**
 * Search slot that collapses to a 36px icon when the header is too narrow.
 * Clicking expands an in-place field; blur/Escape collapses it again.
 */
export function ResponsiveSearch({
  compact,
  query,
  onQueryChange,
  placeholder,
  t,
  icons,
}: {
  compact: boolean;
  query: string;
  onQueryChange: (q: string) => void;
  placeholder: string;
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, ReactNode>>;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const expanded = !compact || open || query.length > 0;

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  if (!expanded) {
    return (
      <Button
        actionId="market.search.expand"
        emphasis="secondary"
        className="pt-icon-button pm-tile-icon"
        aria-label={t('market.search.expand')}
        title={t('market.search.expand')}
        onActivate={() => setOpen(true)}
      >
        {resolveMarketIcon('search', icons, 17)}
      </Button>
    );
  }

  return (
    <label className="pm-search-wrap" data-compact={compact ? 'true' : 'false'}>
      <TextField
        ref={inputRef}
        className="pm-search-field"
        appearance="search"
        leading={<MarketIcon name="search" size={15} />}
        value={query}
        onValueChange={onQueryChange}
        placeholder={placeholder}
        aria-label={t('market.search.aria')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            onQueryChange('');
            setOpen(false);
          }
        }}
        onBlur={() => { if (!query) setOpen(false); }}
      />
    </label>
  );
}
