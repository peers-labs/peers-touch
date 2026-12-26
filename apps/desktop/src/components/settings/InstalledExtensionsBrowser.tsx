import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronLeft,
  ChevronRight,
  Search,
} from 'lucide-react';

import { Button, IconButton, Tag, TextField } from '@peers-touch/ui';

import type { InstalledRecord } from '../../extensibility/api';
import { InstalledList } from './ExtensionsInstalledPanel';
import {
  EXTENSION_TYPE_ICONS,
  groupInstalledRecords,
  INSTALLED_PAGE_SIZE,
  pageCount,
  paginateRecords,
  type InstalledGroupKey,
} from './installedGroups';

type InstalledListProps = ComponentProps<typeof InstalledList>;
type BrowserActionProps = Omit<InstalledListProps, 'records'>;

/**
 * Responsive section search: a field on wide headings, an icon tile on narrow
 * ones (click expands in place). Uses the shared search TextField — no bespoke
 * input chrome. Width is measured from the real section heading.
 */
export function InstalledSearchField({
  query,
  onQueryChange,
}: {
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
}) {
  const { t } = useTranslation('settings');
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [compact, setCompact] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const host = rootRef.current?.closest('.sc-settings-section__head')
      ?? rootRef.current?.parentElement;
    if (!host) return;
    const compute = () => setCompact(host.clientWidth < 560);
    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const expanded = !compact || open || query.length > 0;

  if (!expanded) {
    return (
      <div ref={rootRef} data-pt-installed-search-collapsed="true">
        <IconButton
          actionId="settings.extensions.installed-search-expand"
          data-pt-installed-search-expand
          iconId="search"
          label={t('settings.extensions.installedSearchExpand')}
          emphasis="secondary"
          density="compact"
          onClick={() => setOpen(true)}
        />
      </div>
    );
  }

  return (
    <div ref={rootRef} style={{ width: compact ? 168 : 196 }} data-pt-installed-search="true">
      <TextField
        ref={inputRef}
        appearance="search"
        density="compact"
        leading={<Search size={14} />}
        value={query}
        aria-label={t('settings.extensions.installedSearchLabel')}
        placeholder={t('settings.extensions.installedSearchPlaceholder')}
        clearable
        onClear={() => onQueryChange('')}
        onValueChange={onQueryChange}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            onQueryChange('');
            setOpen(false);
          }
        }}
        onBlur={() => {
          if (!query) setOpen(false);
        }}
      />
    </div>
  );
}

/**
 * One typed group: heading with counts + pager, then the unchanged
 * InstalledList actions. The rows stage reserves a full page height on paged
 * groups so turning pages never shifts sibling groups.
 */
function InstalledGroup({
  groupKey,
  records,
  ...actionProps
}: {
  readonly groupKey: InstalledGroupKey;
  readonly records: readonly InstalledRecord[];
} & BrowserActionProps) {
  const { t } = useTranslation('settings');
  const [page, setPage] = useState(1);
  const rowsRef = useRef<HTMLDivElement>(null);
  // Stable reserved page height: the largest natural content height observed
  // on any page. It only grows, never shrinks, so turning to a short last page
  // cannot collapse the group/card (the repeated "pagination shifts height"
  // defect). Measured from the inner list so the wrapper's own min-height is
  // not fed back into the measurement.
  const [stablePageHeight, setStablePageHeight] = useState(0);

  const totalPages = pageCount(records.length);
  const safePage = Math.min(page, totalPages);
  const pageRecords = useMemo(
    () => paginateRecords(records, safePage),
    [records, safePage],
  );
  const hasPaging = records.length > INSTALLED_PAGE_SIZE;

  useLayoutEffect(() => {
    const node = rowsRef.current;
    if (!node || !hasPaging) return;
    const measure = () => {
      const list = node.querySelector<HTMLElement>('[data-pt-installed-list]');
      const height = list?.getBoundingClientRect().height ?? 0;
      if (height > 0) setStablePageHeight((previous) => Math.max(previous, height));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasPaging, safePage]);

  const stableMinHeight = hasPaging && stablePageHeight > 0
    ? Math.round(stablePageHeight)
    : undefined;
  const Icon = EXTENSION_TYPE_ICONS[groupKey];

  return (
    <div data-pt-installed-group={groupKey}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '10px 0 4px',
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <Icon size={15} strokeWidth={1.9} style={{ color: 'var(--pt-muted)' }} />
          <span style={{ fontSize: 13.5, fontWeight: 650 }}>
            {t(`settings.extensions.group.${groupKey}`)}
          </span>
          <Tag tone="neutral">{records.length}</Tag>
          <Tag tone="success">{enabledOf(records)} {t('settings.extensions.groupEnabled')}</Tag>
        </div>
        {hasPaging ? (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Button
              actionId={`settings.extensions.group-prev.${groupKey}`}
              data-pt-group-prev={groupKey}
              emphasis="quiet"
              density="compact"
              leading={<ChevronLeft size={15} />}
              aria-label={t('settings.extensions.installedPagerPrev')}
              availability={safePage <= 1 ? { kind: 'disabled', reason: t('settings.extensions.installedPagerPrev') } : undefined}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            />
            <span
              aria-live="polite"
              style={{ minWidth: 34, textAlign: 'center', fontSize: 11.5, color: 'var(--pt-muted)', fontVariantNumeric: 'tabular-nums' }}
            >
              {safePage}/{totalPages}
            </span>
            <Button
              actionId={`settings.extensions.group-next.${groupKey}`}
              data-pt-group-next={groupKey}
              emphasis="quiet"
              density="compact"
              leading={<ChevronRight size={15} />}
              aria-label={t('settings.extensions.installedPagerNext')}
              availability={safePage >= totalPages ? { kind: 'disabled', reason: t('settings.extensions.installedPagerNext') } : undefined}
              onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
            />
          </div>
        ) : null}
      </div>
      <div ref={rowsRef} style={stableMinHeight ? { minHeight: stableMinHeight } : undefined}>
        <InstalledList records={pageRecords} {...actionProps} />
      </div>
    </div>
  );
}

function enabledOf(records: readonly InstalledRecord[]): number {
  return records.filter((record) => record.state === 'enabled').length;
}

/**
 * Grouped, searchable installed-extensions browser. All native lifecycle and
 * registration actions are forwarded unchanged to InstalledList.
 */
export function InstalledExtensionsBrowser({
  records,
  query,
  ...actionProps
}: {
  readonly records: InstalledRecord[];
  readonly query: string;
} & BrowserActionProps) {
  const { t } = useTranslation('settings');
  const groups = useMemo(() => groupInstalledRecords(records, query), [records, query]);

  if (records.length === 0) {
    return (
      <p data-pt-installed-empty style={{ margin: '4px 8px 12px', opacity: 0.65, fontSize: 13 }}>
        {t('settings.extensions.installedEmpty')}
      </p>
    );
  }

  if (groups.length === 0) {
    return (
      <p data-pt-installed-no-results style={{ margin: '4px 8px 12px', opacity: 0.65, fontSize: 13 }}>
        {t('settings.extensions.installedNoResults')}
      </p>
    );
  }

  return (
    <div data-pt-installed-browser style={{ display: 'flex', flexDirection: 'column' }}>
      {groups.map((group) => (
        <InstalledGroup
          key={`${group.key}::${query}`}
          groupKey={group.key}
          records={group.records}
          {...actionProps}
        />
      ))}
    </div>
  );
}
