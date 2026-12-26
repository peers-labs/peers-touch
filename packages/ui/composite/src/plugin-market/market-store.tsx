/**
 * Catalog store content: status states, plugin grid, card actions, the
 * on-demand technical info popover, the install/implant confirmation dialog,
 * install progress animation and toasts.
 *
 * Ported from the prototype PluginMarket. Pure presentation plus UI-transient
 * install animation/toast state; every real side effect leaves via props.
 */
import { useMemo, useRef, useState } from 'react';
import { Button, Dialog, Popover } from '@peers-touch/ui';
import { MarketIcon, resolveMarketIcon } from './market-icons';
import { MarketIconMark, MarketKindTabs } from './market-parts';
import type { CompositeTranslate } from '../i18n';
import type {
  InstalledMap,
  MarketComponentKind,
  MarketIconName,
  MarketKind,
  MarketPluginRow,
} from './plugin-market.types';

const COMPONENT_ORDER: MarketComponentKind[] = ['skill', 'mcp', 'knowledge', 'workspace'];

const COMPONENT_META: Record<MarketComponentKind, { labelKey: string; icon: MarketIconName }> = {
  skill: { labelKey: 'market.comp.skill', icon: 'sparkles' },
  mcp: { labelKey: 'market.comp.mcp', icon: 'plug' },
  knowledge: { labelKey: 'market.comp.knowledge', icon: 'book' },
  workspace: { labelKey: 'market.comp.workspace', icon: 'sliders' },
};

/** Counts of each component kind for a card's composition badges. */
function compositionCounts(plugin: MarketPluginRow): Partial<Record<MarketComponentKind, number>> {
  const counts: Partial<Record<MarketComponentKind, number>> = {};
  plugin.composition?.components.forEach((c) => {
    counts[c.kind] = (counts[c.kind] ?? 0) + 1;
  });
  return counts;
}

function InfoSection({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="pm-info-sec">
      <h4 className="pm-info-sec-title">{icon}<span>{title}</span></h4>
      {children}
    </section>
  );
}

/** Rich on-demand detail card: summary + technical/trust facts. */
function PluginInfoCard({ plugin, t, icons }: {
  plugin: MarketPluginRow;
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, React.ReactNode>>;
}) {
  const d = plugin.details;
  return (
    <div className="pm-info-card">
      <div className="pm-info-head">
        <MarketIconMark mark={plugin.mark} size={40} />
        <div className="pm-info-id">
          <div className="pm-info-name">
            <span className="pm-info-name-text">{plugin.name}</span>
            {plugin.official && (
              <span className="pm-official" title={t('market.officialTitle')}>
                {resolveMarketIcon('badge-check', icons, 15)}
              </span>
            )}
          </div>
          <div className="pm-info-meta">
            {plugin.author} · v{plugin.version} · {plugin.group}
          </div>
        </div>
      </div>

      <p className="pm-info-summary">{d.summary}</p>

      {plugin.composition && plugin.composition.components.length > 0 && (
        <InfoSection icon={resolveMarketIcon('package', icons, 13)} title={t('market.detail.composition')}>
          <ul className="pm-comp-list">
            {plugin.composition.components.map((c) => {
              const meta = COMPONENT_META[c.kind];
              return (
                <li className="pm-comp-item" key={c.id}>
                  <span className={`pm-comp-ic pm-comp-ic-${c.kind}`}>
                    {resolveMarketIcon(meta.icon, icons, 14)}
                  </span>
                  <div className="pm-comp-body">
                    <div className="pm-comp-title">
                      <span>{c.title}</span>
                      {c.meta && <span className="pm-comp-meta">{c.meta}</span>}
                    </div>
                    <div className="pm-comp-detail">{c.detail}</div>
                  </div>
                </li>
              );
            })}
          </ul>
        </InfoSection>
      )}

      <InfoSection icon={resolveMarketIcon('device', icons, 13)} title={t('market.detail.requirements')}>
        <ul className="pm-info-list">
          {d.requirements.map((r) => <li key={r}>{r}</li>)}
        </ul>
      </InfoSection>

      <InfoSection icon={resolveMarketIcon('list', icons, 13)} title={t('market.detail.steps')}>
        <ol className="pm-info-steps">
          {d.installSteps.map((step, i) => (
            <li key={step}>
              <span className="pm-step-no">{i + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </InfoSection>

      <InfoSection
        icon={resolveMarketIcon(d.network.required ? 'wifi' : 'wifi-off', icons, 13)}
        title={t('market.detail.network')}
      >
        <div className="pm-net-row">
          <span className={`pm-net-badge${d.network.required ? ' is-on' : ' is-off'}`}>
            {d.network.required ? t('market.net.required') : t('market.net.offline')}
          </span>
          <span className="pm-net-detail">{d.network.detail}</span>
        </div>
      </InfoSection>

      <InfoSection icon={resolveMarketIcon('fingerprint', icons, 13)} title={t('market.detail.security')}>
        <div className="pm-info-perms">
          {plugin.permissions.map((p) => (
            <span className="pm-info-perm" key={p.id}>
              {resolveMarketIcon('shield', icons, 11)}
              {p.label}
            </span>
          ))}
        </div>
        <ul className="pm-info-list">
          {d.security.map((s) => <li key={s}>{s}</li>)}
        </ul>
      </InfoSection>
    </div>
  );
}

function PluginInfoButton({ plugin, t, icons }: {
  plugin: MarketPluginRow;
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, React.ReactNode>>;
}) {
  return (
    <Popover
      placement="bottom"
      gap={8}
      className="pm-info-pop"
      label={t('market.infoAria', { name: plugin.name })}
      content={<PluginInfoCard plugin={plugin} t={t} icons={icons} />}
    >
      <Button
        actionId={`market.info.${plugin.id}`}
        emphasis="quiet"
        className="pm-info-btn"
        aria-label={t('market.infoAria', { name: plugin.name })}
        title={t('market.infoTitle')}
      >
        {resolveMarketIcon('info', icons, 16)}
      </Button>
    </Popover>
  );
}

interface Toast { id: number; kind: 'ok' | 'err'; text: string }

export interface MarketStoreProps {
  status: 'loading' | 'ready' | 'error';
  plugins: MarketPluginRow[];
  query: string;
  kind: MarketKind;
  onKindChange: (kind: MarketKind) => void;
  onQueryChange: (query: string) => void;
  showCatalogBar?: boolean;
  installed: InstalledMap;
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, React.ReactNode>>;
  onRetry: () => void;
  onInstall: (plugin: MarketPluginRow) => Promise<void> | void;
  onRequestUninstall: (id: string) => void;
  onOpen: (id: string) => void;
}

/** Market content only: status, grid, cards, confirm and toasts. */
export function MarketStore({
  status,
  plugins,
  query,
  kind,
  onKindChange,
  onQueryChange,
  showCatalogBar = false,
  installed,
  t,
  icons,
  onRetry,
  onInstall,
  onRequestUninstall,
  onOpen,
}: MarketStoreProps) {
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [confirm, setConfirm] = useState<MarketPluginRow | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  const pushToast = (text: string, kind: Toast['kind'] = 'ok') => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev, { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 2600);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return plugins.filter((p) => p.category === kind).filter((p) => {
      if (!q) return true;
      const haystack = [
        p.name, p.tagline, p.author, p.group, p.id,
        ...(p.composition?.components.map((c) => `${c.title} ${c.detail}`) ?? []),
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [kind, query, plugins]);

  const installedCount = filtered.filter((p) => installed[p.id]).length;

  const runInstall = async (plugin: MarketPluginRow) => {
    setConfirm(null);
    setProgress((prev) => ({ ...prev, [plugin.id]: 8 }));
    await new Promise<void>((resolve) => {
      let value = 8;
      const timer = window.setInterval(() => {
        value = Math.min(92, value + Math.round(12 + Math.random() * 18));
        setProgress((prev) => ({ ...prev, [plugin.id]: value }));
      }, 150);
      window.setTimeout(() => {
        window.clearInterval(timer);
        resolve();
      }, 850);
    });
    const verb = plugin.category === 'agent' ? t('market.implant') : t('market.install');
    try {
      await onInstall(plugin);
      setProgress((prev) => {
        const next = { ...prev };
        delete next[plugin.id];
        return next;
      });
      pushToast(plugin.category === 'agent'
        ? t('market.toast.implanted', { name: plugin.name })
        : t('market.toast.installed', { name: plugin.name }));
    } catch {
      setProgress((prev) => {
        const next = { ...prev };
        delete next[plugin.id];
        return next;
      });
      pushToast(t('market.toast.installFailed', { verb }), 'err');
    }
  };

  return (
    <div className="pm-root">
      <main className="pm-body">
        {showCatalogBar && (
          <div className="pm-tabrow">
            <MarketKindTabs value={kind} onChange={onKindChange} t={t} />
            <div className="pm-count">
              {status === 'ready'
                ? kind === 'applet'
                  ? `${t('market.countApplet', { count: filtered.length })}${installedCount ? t('market.countInstalledApplet', { installed: installedCount }) : ''}`
                  : `${t('market.countAgent', { count: filtered.length })}${installedCount ? t('market.countInstalledAgent', { installed: installedCount }) : ''}`
                : ''}
            </div>
          </div>
        )}

        {status === 'error' ? (
          <div className="pm-state">
            <div className="pm-state-icon">{resolveMarketIcon('wifi-off', icons, 26)}</div>
            <div className="pm-state-title">{t('market.errorTitle')}</div>
            <div className="pm-state-desc">{t('market.errorDesc')}</div>
            <Button actionId="market.retry" emphasis="primary" leading={resolveMarketIcon('refresh', icons, 15)}
              onActivate={onRetry}>
              {t('market.retry')}
            </Button>
          </div>
        ) : status === 'loading' ? (
          <div aria-label={t('market.loadingAria')}>
            <div className="pm-grid">
              {Array.from({ length: 10 }).map((_, i) => (
                <div className="pm-skeleton" key={i} />
              ))}
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="pm-state">
            <div className="pm-state-icon">{resolveMarketIcon('search', icons, 26)}</div>
            <div className="pm-state-title">{t('market.emptyTitle')}</div>
            <div className="pm-state-desc">
              {kind === 'applet' ? t('market.emptyAppletDesc') : t('market.emptyAgentDesc')}
            </div>
            <Button actionId="market.clear-search" emphasis="secondary" onActivate={() => onQueryChange('')}>
              {t('market.clearSearch')}
            </Button>
          </div>
        ) : (
          <div className="pm-grid">
            {filtered.map((plugin) => {
              const state = installed[plugin.id];
              const pct = progress[plugin.id];
              const isInstalling = typeof pct === 'number';
              const canRemove = state?.removable !== false;
              const isAgent = plugin.category === 'agent';
              const counts = compositionCounts(plugin);
              return (
                <article className="pm-card" key={plugin.id}>
                  <div className="pm-card-head">
                    <MarketIconMark mark={plugin.mark} />
                    <div className="pm-id-wrap">
                      <div className="pm-name-row">
                        <span className="pm-name">{plugin.name}</span>
                        {plugin.official && (
                          <span className="pm-official" title={t('market.officialTitle')}>
                            {resolveMarketIcon('badge-check', icons, 16)}
                          </span>
                        )}
                      </div>
                    </div>
                    <PluginInfoButton plugin={plugin} t={t} icons={icons} />
                  </div>

                  <p className="pm-tagline">{plugin.tagline}</p>

                  {isAgent && plugin.composition && (
                    <div className="pm-comp" aria-label={t('market.compAria')}>
                      {COMPONENT_ORDER.map((componentKind) => {
                        const n = counts[componentKind];
                        if (!n) return null;
                        const meta = COMPONENT_META[componentKind];
                        return (
                          <span className={`pm-comp-chip pm-comp-chip-${componentKind}`} key={componentKind}>
                            <MarketIcon name={meta.icon} size={12} />
                            {t(meta.labelKey)}
                            <b>{n}</b>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  <div className="pm-card-foot">
                    {state ? (
                      <>
                        {canRemove && (
                          <Button
                            actionId={`market.uninstall.${plugin.id}`}
                            emphasis="quiet"
                            tone="danger"
                            density="compact"
                            className="pm-icon-action"
                            aria-label={isAgent ? t('market.removeAria', { name: plugin.name }) : t('market.uninstallAria', { name: plugin.name })}
                            title={isAgent ? t('market.removeAria', { name: plugin.name }) : t('market.uninstallAria', { name: plugin.name })}
                            leading={resolveMarketIcon('trash', icons, 15)}
                            onActivate={() => onRequestUninstall(plugin.id)}
                          />
                        )}
                        {isAgent ? (
                          <span className="pm-installed-tag">
                            {resolveMarketIcon('check', icons, 13)}
                            {t('market.installedAgent')}
                          </span>
                        ) : (
                          <Button
                            actionId={`market.open.${plugin.id}`}
                            emphasis="primary"
                            density="compact"
                            leading={resolveMarketIcon('external', icons, 14)}
                            onActivate={() => onOpen(plugin.id)}
                          >
                            {t('market.open')}
                          </Button>
                        )}
                      </>
                    ) : isInstalling ? (
                      <Button
                        actionId={`market.installing.${plugin.id}`}
                        emphasis="primary"
                        density="compact"
                        availability={{ kind: 'disabled', reason: isAgent ? t('market.implanting') : t('market.installing') }}
                        leading={<MarketIcon name="refresh" size={14} className="pm-spin" />}
                      >
                        {pct}%
                      </Button>
                    ) : (
                      <Button
                        actionId={`market.install.${plugin.id}`}
                        emphasis="primary"
                        density="compact"
                        leading={isAgent ? resolveMarketIcon('plus', icons, 14) : resolveMarketIcon('download', icons, 14)}
                        onActivate={() => setConfirm(plugin)}
                      >
                        {isAgent ? t('market.implant') : t('market.install')}
                      </Button>
                    )}
                  </div>
                  {isInstalling && (
                    <div
                      className="pm-progress-overlay"
                      role="progressbar"
                      aria-label={isAgent ? t('market.implanting') : t('market.installing')}
                      aria-valuenow={Math.round(pct)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div className="pm-progress-bar" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>

      <Dialog
        open={confirm !== null}
        width={480}
        title={confirm
          ? confirm.category === 'agent'
            ? t('market.confirm.implantTitle', { name: confirm.name })
            : t('market.confirm.installTitle', { name: confirm.name })
          : t('market.install')}
        onDismiss={() => setConfirm(null)}
        footer={
          <>
            <Button actionId="market.confirm.cancel" emphasis="secondary" onActivate={() => setConfirm(null)}>
              {t('market.confirm.cancel')}
            </Button>
            <Button
              actionId="market.confirm.accept"
              emphasis="primary"
              leading={resolveMarketIcon('check', icons, 15)}
              onActivate={() => confirm && void runInstall(confirm)}
            >
              {confirm?.category === 'agent' ? t('market.confirm.acceptImplant') : t('market.confirm.acceptInstall')}
            </Button>
          </>
        }
      >
        {confirm && (
          <div>
            <div className="pm-confirm-sub">
              {confirm.author} · v{confirm.version} · {confirm.group}
            </div>
            {confirm.category === 'agent' && confirm.composition && (
              <div className="pm-confirm-comp">
                <div className="pm-perm-title">{t('market.confirm.componentsTitle')}</div>
                {confirm.composition.components.map((c) => {
                  const meta = COMPONENT_META[c.kind];
                  return (
                    <div className="pm-perm-item" key={c.id}>
                      {resolveMarketIcon(meta.icon, icons, 16)}
                      <span><b>{t(meta.labelKey)}</b> · {c.title}</span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="pm-perm-list">
              <div className="pm-perm-title">
                {confirm.category === 'agent' ? t('market.confirm.permissionsAgent') : t('market.confirm.permissionsApp')}
              </div>
              {confirm.permissions.map((p) => (
                <div className="pm-perm-item" key={p.id}>
                  {resolveMarketIcon('shield', icons, 16)}
                  {p.label}
                </div>
              ))}
            </div>
            <p className="pm-modal-note">{t('market.confirm.note')}</p>
          </div>
        )}
      </Dialog>

      <div className="pm-toast-wrap">
        {toasts.map((toast) => (
          <div key={toast.id} className={`pm-toast${toast.kind === 'err' ? ' err' : ''}`}>
            {toast.kind === 'ok' ? resolveMarketIcon('check', icons, 15) : resolveMarketIcon('x', icons, 15)}
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}
