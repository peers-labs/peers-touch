import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BadgeCheck,
  Download,
  Check,
  ExternalLink,
  Trash2,
  ShieldCheck,
  X,
  RefreshCw,
  WifiOff,
  Wifi,
  Search,
  Info,
  MonitorSmartphone,
  ListChecks,
  Fingerprint,
  Sparkles,
  Plug,
  BookOpen,
  SlidersHorizontal,
  Package,
  Plus,
} from 'lucide-react';
import { Button, Dialog, Popover, Segmented } from '@peers-touch/ui';
import { KIND_TABS, type KindTabId } from './catalog';
import type { AgentComponentKind, MarketBridge, MarketPlugin } from './bridge';
import './market.css';

const COMPONENT_META: Record<AgentComponentKind, { label: string; Icon: typeof Sparkles }> = {
  skill: { label: '技能', Icon: Sparkles },
  mcp: { label: 'MCP', Icon: Plug },
  knowledge: { label: '知识', Icon: BookOpen },
  workspace: { label: '配置', Icon: SlidersHorizontal },
};

const COMPONENT_ORDER: AgentComponentKind[] = ['skill', 'mcp', 'knowledge', 'workspace'];

/** Counts of each component kind for a card's composition badges. */
function compositionCounts(plugin: MarketPlugin): Partial<Record<AgentComponentKind, number>> {
  const counts: Partial<Record<AgentComponentKind, number>> = {};
  plugin.composition?.components.forEach((c) => {
    counts[c.kind] = (counts[c.kind] ?? 0) + 1;
  });
  return counts;
}

export function IconMark({ plugin, size = 44 }: { plugin: MarketPlugin; size?: number }) {
  return (
    <div
      className="pm-icon"
      style={{
        width: size,
        height: size,
        flexBasis: size,
        borderRadius: size / 4,
        background: `linear-gradient(135deg, hsl(${plugin.mark.hue} 38% 42%), hsl(${plugin.mark.hue} 32% 30%))`,
      }}
    >
      {plugin.mark.label}
    </div>
  );
}

function InfoSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="pm-info-sec">
      <h4 className="pm-info-sec-title">{icon}<span>{title}</span></h4>
      {children}
    </section>
  );
}

/** Rich on-demand detail card: summary + technical/trust facts. */
function PluginInfoCard({ plugin }: { plugin: MarketPlugin }) {
  const d = plugin.details;
  return (
    <div className="pm-info-card">
      <div className="pm-info-head">
        <IconMark plugin={plugin} size={40} />
        <div className="pm-info-id">
          <div className="pm-info-name">
            <span className="pm-info-name-text">{plugin.name}</span>
            {plugin.official && (
              <span className="pm-official" title="官方源认证">
                <BadgeCheck size={15} />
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
        <InfoSection icon={<Package size={13} />} title="插件组成">
          <ul className="pm-comp-list">
            {plugin.composition.components.map((c) => {
              const meta = COMPONENT_META[c.kind];
              const Icon = meta.Icon;
              return (
                <li className="pm-comp-item" key={c.id}>
                  <span className={`pm-comp-ic pm-comp-ic-${c.kind}`}><Icon size={14} /></span>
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

      <InfoSection icon={<MonitorSmartphone size={13} />} title="系统要求">
        <ul className="pm-info-list">
          {d.requirements.map((r) => <li key={r}>{r}</li>)}
        </ul>
      </InfoSection>

      <InfoSection icon={<ListChecks size={13} />} title="安装过程">
        <ol className="pm-info-steps">
          {d.installSteps.map((step, i) => (
            <li key={step}>
              <span className="pm-step-no">{i + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </InfoSection>

      <InfoSection icon={d.network.required ? <Wifi size={13} /> : <WifiOff size={13} />} title="网络">
        <div className="pm-net-row">
          <span className={`pm-net-badge${d.network.required ? ' is-on' : ' is-off'}`}>
            {d.network.required ? '需要联网' : '可离线'}
          </span>
          <span className="pm-net-detail">{d.network.detail}</span>
        </div>
      </InfoSection>

      <InfoSection icon={<Fingerprint size={13} />} title="安全与权限">
        <div className="pm-info-perms">
          {plugin.permissions.map((p) => (
            <span className="pm-info-perm" key={p.id}>
              <ShieldCheck size={11} />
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

function PluginInfoButton({ plugin }: { plugin: MarketPlugin }) {
  return (
    <Popover
      placement="bottom"
      gap={8}
      className="pm-info-pop"
      label={`${plugin.name} 摘要与技术信息`}
      content={<PluginInfoCard plugin={plugin} />}
    >
      <Button
        actionId={`market.info.${plugin.id}`}
        emphasis="quiet"
        className="pm-info-btn"
        aria-label={`查看 ${plugin.name} 的摘要与技术信息`}
        title="摘要与技术信息"
      >
        <Info size={16} />
      </Button>
    </Popover>
  );
}

type Toast = { id: number; kind: 'ok' | 'err'; text: string };

export interface PluginMarketProps {
  bridge: MarketBridge;
  sourceId: string;
  /** Search is a Host fixed slot; the query is owned by the Host. */
  query?: string;
  onQueryChange?: (q: string) => void;
  /** Controlled kind tab (the North Star host renders the unified sub-bar). */
  tab?: KindTabId;
  onTabChange?: (tab: KindTabId) => void;
  /** Render the built-in tab row (standalone entry). Hidden when the host owns it. */
  showTabBar?: boolean;
}

/** Shared kind scope Segmented used by both the standalone and embedded hosts. */
export function KindTabs({ value, onChange, className }: {
  value: KindTabId;
  onChange: (tab: KindTabId) => void;
  className?: string;
}) {
  return (
    <Segmented<KindTabId>
      className={className ?? 'pm-type-segmented'}
      density="compact"
      aria-label="插件类型"
      value={value}
      onValueChange={(v) => v && onChange(v)}
      options={KIND_TABS.map((t) => ({
        value: t.id,
        label: (
          <span className="pm-seg-label">
            {t.label}
            {!t.available && <span className="soon">即将</span>}
          </span>
        ),
        availability: t.available ? undefined : { kind: 'disabled' as const, reason: '后续切片接入' },
      }))}
    />
  );
}

/**
 * Market CONTENT only: plugin list. The chrome (scope tabs, search, About,
 * source switching/add) is Host-owned and rendered with @peers-touch/ui.
 */
export function PluginMarket({ bridge, sourceId, query: queryProp, onQueryChange, tab: tabProp, onTabChange, showTabBar = true }: PluginMarketProps) {
  const [innerTab, setInnerTab] = useState<KindTabId>('applet');
  const tab = tabProp ?? innerTab;
  const setTab = onTabChange ?? setInnerTab;
  const [internalQuery, setInternalQuery] = useState('');
  const query = queryProp ?? internalQuery;
  const setQuery = (q: string) => {
    if (onQueryChange) onQueryChange(q);
    else setInternalQuery(q);
  };

  const [progress, setProgress] = useState<Record<string, number>>({});
  const [confirm, setConfirm] = useState<MarketPlugin | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const [catalog, setCatalog] = useState<MarketPlugin[] | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const [loadTick, setLoadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setCatalogError(false);
    setCatalog(null);
    bridge
      .fetchSourceCatalog(sourceId)
      .then((data) => {
        if (!cancelled) setCatalog(data);
      })
      .catch(() => {
        if (!cancelled) setCatalogError(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, loadTick]);

  const installed = bridge.installed;

  const pushToast = (text: string, kind: Toast['kind'] = 'ok') => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev, { id, text, kind }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 2600);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (catalog ?? []).filter((p) => p.category === tab).filter((p) => {
      if (!q) return true;
      const haystack = [
        p.name, p.tagline, p.author, p.group, p.id,
        ...(p.composition?.components.map((c) => `${c.title} ${c.detail}`) ?? []),
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [tab, query, catalog]);

  const runInstall = async (plugin: MarketPlugin) => {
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
    const verb = plugin.category === 'agent' ? '植入' : '安装';
    try {
      await bridge.install(plugin);
      setProgress((prev) => {
        const next = { ...prev };
        delete next[plugin.id];
        return next;
      });
      pushToast(`已${verb} ${plugin.name}`);
    } catch {
      setProgress((prev) => {
        const next = { ...prev };
        delete next[plugin.id];
        return next;
      });
      pushToast(`${verb}失败，请重试`, 'err');
    }
  };

  const onUninstall = (plugin: MarketPlugin) => {
    // The host owns the uninstall confirmation + data-retention choice; the
    // actual removal and any feedback happen after the user confirms there.
    bridge.uninstall(plugin.id);
  };

  return (
    <div className="pm-root">
      <main className="pm-body">
        {showTabBar && (
        <div className="pm-tabrow">
          <KindTabs value={tab} onChange={(t) => setTab(t)} />
          <div className="pm-count">
            {catalog
              ? tab === 'applet'
                ? `${filtered.length} 个应用${filtered.some((p) => installed[p.id]) ? ` · 已安装 ${filtered.filter((p) => installed[p.id]).length}` : ''}`
                : `${filtered.length} 个 Agent 插件${filtered.some((p) => installed[p.id]) ? ` · 已植入 ${filtered.filter((p) => installed[p.id]).length}` : ''}`
              : ''}
          </div>
        </div>
        )}

        {catalogError ? (
          <div className="pm-state">
            <div className="pm-state-icon">
              <WifiOff size={26} />
            </div>
            <div className="pm-state-title">无法通过代理加载插件源</div>
            <div className="pm-state-desc">
              Host Proxy 暂时不可达或源被拒绝。请检查网络与源授权后重试；市场不会直连源地址。
            </div>
            <Button actionId="market.retry" emphasis="primary" leading={<RefreshCw size={15} />}
              onActivate={() => setLoadTick((t) => t + 1)}>
              重试
            </Button>
          </div>
        ) : catalog === null ? (
          <div aria-label="正在通过代理加载目录">
            <div className="pm-grid">
              {Array.from({ length: 10 }).map((_, i) => (
                <div className="pm-skeleton" key={i} />
              ))}
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="pm-state">
            <div className="pm-state-icon">
              <Search size={26} />
            </div>
            <div className="pm-state-title">没有匹配的插件</div>
            <div className="pm-state-desc">{tab === 'applet' ? '换个关键词，或清空搜索查看全部应用。' : '换个关键词，或清空搜索查看全部 Agent 插件。'}</div>
            <Button actionId="market.clear-search" emphasis="secondary" onActivate={() => setQuery('')}>
              清空搜索
            </Button>
          </div>
        ) : (
          <div className="pm-grid">
            {filtered.map((plugin) => {
              const state = installed[plugin.id];
              const pct = progress[plugin.id];
              const isInstalling = typeof pct === 'number';
              const isAgent = plugin.category === 'agent';
              const counts = compositionCounts(plugin);
              return (
                <article className="pm-card" key={plugin.id}>
                  <div className="pm-card-head">
                    <IconMark plugin={plugin} />
                    <div className="pm-id-wrap">
                      <div className="pm-name-row">
                        <span className="pm-name">{plugin.name}</span>
                        {plugin.official && (
                          <span className="pm-official" title="官方源认证">
                            <BadgeCheck size={16} />
                          </span>
                        )}
                      </div>
                    </div>
                    <PluginInfoButton plugin={plugin} />
                  </div>

                  <p className="pm-tagline">{plugin.tagline}</p>

                  {isAgent && plugin.composition && (
                    <div className="pm-comp" aria-label="Agent 插件组成">
                      {COMPONENT_ORDER.map((kind) => {
                        const n = counts[kind];
                        if (!n) return null;
                        const meta = COMPONENT_META[kind];
                        const Icon = meta.Icon;
                        return (
                          <span className={`pm-comp-chip pm-comp-chip-${kind}`} key={kind}>
                            <Icon size={12} />
                            {meta.label}
                            <b>{n}</b>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {isInstalling && (
                    <div className="pm-progress" aria-label={isAgent ? '植入进度' : '安装进度'}>
                      <div className="pm-progress-bar" style={{ width: `${pct}%` }} />
                    </div>
                  )}

                  <div className="pm-card-foot">
                    {state ? (
                      <>
                        <Button
                          actionId={`market.uninstall.${plugin.id}`}
                          emphasis="quiet"
                          tone="danger"
                          density="compact"
                          className="pm-icon-action"
                          aria-label={`${isAgent ? '移除' : '卸载'} ${plugin.name}`}
                          title={isAgent ? '移除' : '卸载'}
                          leading={<Trash2 size={15} />}
                          onActivate={() => onUninstall(plugin)}
                        />
                        {isAgent ? (
                          <span className="pm-installed-tag">
                            <Check size={13} />
                            已植入
                          </span>
                        ) : (
                          <Button
                            actionId={`market.open.${plugin.id}`}
                            emphasis="primary"
                            density="compact"
                            leading={<ExternalLink size={14} />}
                            onActivate={() => bridge.open(plugin.id)}
                          >
                            打开
                          </Button>
                        )}
                      </>
                    ) : isInstalling ? (
                      <Button actionId={`market.installing.${plugin.id}`} emphasis="primary" density="compact"
                        availability={{ kind: 'disabled', reason: isAgent ? '正在植入' : '正在安装' }} leading={<RefreshCw size={14} className="pm-spin" />}>
                        {pct}%
                      </Button>
                    ) : (
                      <Button
                        actionId={`market.install.${plugin.id}`}
                        emphasis="primary"
                        density="compact"
                        leading={isAgent ? <Plus size={14} /> : <Download size={14} />}
                        onActivate={() => setConfirm(plugin)}
                      >
                        {isAgent ? '植入' : '安装'}
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      <Dialog
        open={confirm !== null}
        width={480}
        title={confirm ? `${confirm.category === 'agent' ? '植入' : '安装'} ${confirm.name}` : '安装'}
        onDismiss={() => setConfirm(null)}
        footer={
          <>
            <Button actionId="market.confirm.cancel" emphasis="secondary" onActivate={() => setConfirm(null)}>
              取消
            </Button>
            <Button
              actionId="market.confirm.accept"
              emphasis="primary"
              leading={<Check size={15} />}
              onActivate={() => confirm && void runInstall(confirm)}
            >
              {confirm?.category === 'agent' ? '确认植入' : '确认安装'}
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
                <div className="pm-perm-title">将注册以下组件：</div>
                {confirm.composition.components.map((c) => {
                  const meta = COMPONENT_META[c.kind];
                  const Icon = meta.Icon;
                  return (
                    <div className="pm-perm-item" key={c.id}>
                      <Icon size={16} />
                      <span><b>{meta.label}</b> · {c.title}</span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="pm-perm-list">
              <div className="pm-perm-title">
                {confirm.category === 'agent' ? '该 Agent 插件将获得以下能力：' : '该应用将获得以下能力：'}
              </div>
              {confirm.permissions.map((p) => (
                <div className="pm-perm-item" key={p.id}>
                  <ShieldCheck size={16} />
                  {p.label}
                </div>
              ))}
            </div>
            <p className="pm-modal-note">
              原型使用模拟数据与{confirm.category === 'agent' ? '植入注册' : '安装'}过程；落地后此处由 Host
              Gateway 按 manifest 实际授权，MCP / 网络 / 脚本等高风险组件会逐项确认。
            </p>
          </div>
        )}
      </Dialog>

      <div className="pm-toast-wrap">
        {toasts.map((t) => (
          <div key={t.id} className={`pm-toast${t.kind === 'err' ? ' err' : ''}`}>
            {t.kind === 'ok' ? <Check size={15} /> : <X size={15} />}
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

export default PluginMarket;
