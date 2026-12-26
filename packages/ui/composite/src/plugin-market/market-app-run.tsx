/**
 * Opened applet runtime surface. Same container contract as the market and
 * launcher panes: canonical SubBar (back + app identity + fullscreen/pin) over
 * a scrollable token-themed body. The real build mounts the Lynx bundle here;
 * this placeholder preserves the install → open → interact → persist loop.
 * Count/pin facts are host data.
 *
 * Two fullscreen tiers are supported:
 * - in-app immersive (`innerFs`): the SubBar hides, the primary rail stays;
 * - system fullscreen (`sysFs`): the host window/DOM goes fullscreen via
 *   {@link AppRunViewProps.onSystemFullscreenChange}. The prototype demo drives
 *   the Browser Fullscreen API; Desktop drives the Tauri window. ESC exits the
 *   system tier natively and the `fullscreenchange` listener reconciles state.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Button, SubBar, Tooltip } from '@peers-touch/ui';
import { resolveMarketIcon } from './market-icons';
import { MarketIconMark } from './market-parts';
import type { CompositeTranslate } from '../i18n';
import type {
  MarketAppRuntimeState,
  MarketIconName,
  MarketLauncherCard,
  MarketPluginRow,
  MarketPinInput,
} from './plugin-market.types';

export type MarketAppMeta = Pick<MarketLauncherCard, 'id' | 'name' | 'version' | 'mark' | 'category'>;

interface AppRunViewProps {
  meta: MarketAppMeta;
  runtime?: MarketAppRuntimeState;
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, React.ReactNode>>;
  onBack: () => void;
  onIncrementCount: (id: string) => void;
  onTogglePin: (pin: MarketPinInput) => void;
  /**
   * Host seam for the system-fullscreen tier. The host performs the real
   * window/DOM fullscreen transition. When omitted the system tile still
   * toggles the local visual state for previews/tests.
   */
  onSystemFullscreenChange?: (active: boolean) => void;
  /**
   * Real applet runtime mounted below the SubBar. When provided it replaces
   * the built-in count placeholder and fills the content stage; the host
   * owns bundle loading and bridge lifecycle.
   */
  runtimeContent?: ReactNode;
}

export function AppRunView({
  meta,
  runtime,
  t,
  icons,
  onBack,
  onIncrementCount,
  onTogglePin,
  onSystemFullscreenChange,
  runtimeContent,
}: AppRunViewProps) {
  const [innerFs, setInnerFs] = useState(false);
  const [sysFs, setSysFs] = useState(false);
  const count = runtime?.count ?? 0;
  const pinned = runtime?.pinned ?? false;

  // A different app starts in normal layout.
  useEffect(() => {
    setInnerFs(false);
    setSysFs(false);
  }, [meta.id]);

  // Escape exits in-app immersive. In a browser system-fullscreen the native
  // ESC also fires fullscreenchange, which reconciles `sysFs` below.
  useEffect(() => {
    if (!innerFs) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !sysFs) setInnerFs(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [innerFs, sysFs]);

  // Reconcile the system tier when the host/browser exits fullscreen outside
  // the button (native ESC, window manager).
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setSysFs(false);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const enterSystemFs = () => {
    setSysFs(true);
    onSystemFullscreenChange?.(true);
  };

  const exitSystemFs = () => {
    setSysFs(false);
    onSystemFullscreenChange?.(false);
  };

  const close = () => {
    if (sysFs) onSystemFullscreenChange?.(false);
    onBack();
  };

  const shellClass = `pm-host-shell pm-apprun-shell${innerFs ? ' is-inner-fs' : ''}${sysFs ? ' is-sys-fs' : ''}`;

  return (
    <div className={shellClass}>
      <SubBar className="pm-subbar pm-apprun-bar"
        leading={
          <>
            <Button
              actionId="market.app.back"
              emphasis="secondary"
              className="pt-icon-button pm-tile-icon"
              aria-label={t('apprun.back')}
              title={t('apprun.back')}
              onActivate={onBack}
            >
              {resolveMarketIcon('arrow-left', icons, 18)}
            </Button>
            <MarketIconMark mark={meta.mark} size={32} />
            <div className="pm-apprun-id">
              <span className="pm-apprun-name">{meta.name}</span>
              <span className="pm-apprun-meta">v{meta.version}</span>
            </div>
          </>
        }
        trailing={
          <>
            <Tooltip label={innerFs ? t('apprun.fullscreenExit') : t('apprun.fullscreenEnter')} placement="bottom">
              <Button
                actionId="market.app.inner-fullscreen"
                emphasis="secondary"
                className="pt-icon-button pm-tile-icon"
                aria-label={t('apprun.fullscreenAria')}
                aria-pressed={innerFs}
                onActivate={() => setInnerFs((v) => !v)}
              >
                {resolveMarketIcon(innerFs ? 'minimize' : 'maximize', icons, 18)}
              </Button>
            </Tooltip>
            <Tooltip label={pinned ? t('apprun.unpin') : t('apprun.pin')} placement="bottom">
              <Button
                actionId="market.app.pin"
                emphasis={pinned ? 'primary' : 'secondary'}
                className="pt-icon-button pm-tile-icon"
                aria-label={pinned ? t('apprun.unpin') : t('apprun.pinAria')}
                aria-pressed={pinned}
                onActivate={() => onTogglePin({
                  id: meta.id,
                  name: meta.name,
                  label: meta.mark.label,
                  hue: meta.mark.hue,
                  category: meta.category,
                })}
              >
                {resolveMarketIcon(pinned ? 'pin-off' : 'pin', icons, 18)}
              </Button>
            </Tooltip>
          </>
        }
      />

      <div className="pm-host-content pm-apprun-content">
        {runtimeContent ? (
          <div className="pm-apprun-runtime-host" data-apprun-runtime={meta.id}>
            {runtimeContent}
          </div>
        ) : (
          <div className="pm-apprun-stage">
            <div className="pm-apprun-runtime">
              <div className="pm-apprun-runtime-mark">
                <MarketIconMark mark={meta.mark} size={56} />
              </div>
              <div className="pm-apprun-runtime-title">{t('apprun.title')}</div>
              <p className="pm-apprun-desc">{t('apprun.desc')}</p>
              <Button actionId="market.app.count" emphasis="primary" onActivate={() => onIncrementCount(meta.id)}>
                {t('apprun.count', { count })}
              </Button>
            </div>
            <div className="pm-apprun-foot">{t('apprun.foot', { id: meta.id })}</div>
          </div>
        )}
      </div>

      {(innerFs || sysFs) && (
        <div className="pm-apprun-fs-cluster" data-apprun-fs-cluster>
          {sysFs ? (
            <Tooltip label={t('apprun.systemFsExit')} placement="bottom">
              <Button
                actionId="market.app.system-fs-exit"
                emphasis="secondary"
                className="pt-icon-button pm-tile-icon pm-apprun-fs-tile"
                aria-label={t('apprun.systemFsExit')}
                onClick={exitSystemFs}
              >
                {resolveMarketIcon('minimize', icons, 18)}
              </Button>
            </Tooltip>
          ) : (
            <Tooltip label={t('apprun.systemFsEnter')} placement="bottom">
              <Button
                actionId="market.app.system-fs"
                emphasis="secondary"
                className="pt-icon-button pm-tile-icon pm-apprun-fs-tile"
                aria-label={t('apprun.systemFsEnter')}
                onClick={enterSystemFs}
              >
                {resolveMarketIcon('maximize', icons, 18)}
              </Button>
            </Tooltip>
          )}
          {!sysFs && (
            <Tooltip label={t('apprun.innerExitAria')} placement="bottom">
              <Button
                actionId="market.app.inner-fs-exit"
                emphasis="secondary"
                className="pt-icon-button pm-tile-icon pm-apprun-fs-tile"
                aria-label={t('apprun.innerExitAria')}
                onClick={() => setInnerFs(false)}
              >
                {resolveMarketIcon('minimize', icons, 18)}
              </Button>
            </Tooltip>
          )}
          <Tooltip label={t('apprun.close')} placement="bottom">
            <Button
              actionId="market.app.close"
              emphasis="secondary"
              className="pt-icon-button pm-tile-icon pm-apprun-fs-tile"
              aria-label={t('apprun.close')}
              onClick={close}
            >
              {resolveMarketIcon('x', icons, 18)}
            </Button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

/** Resolve the app-run meta from a catalog row or launcher card. */
export function resolveAppMeta(
  id: string,
  installedVersion: string | undefined,
  plugins: MarketPluginRow[],
  cards: MarketLauncherCard[],
): MarketAppMeta {
  const plugin = plugins.find((p) => p.id === id);
  if (plugin) {
    return {
      id: plugin.id,
      name: plugin.name,
      version: installedVersion ?? plugin.version,
      mark: plugin.mark,
      category: plugin.category,
    };
  }
  const card = cards.find((c) => c.id === id);
  if (card) {
    return {
      id: card.id,
      name: card.name,
      version: installedVersion ?? card.version,
      mark: card.mark,
      category: card.category,
    };
  }
  const name = id;
  return {
    id,
    name,
    version: installedVersion ?? '0.0.0',
    mark: { label: (name.trim().charAt(0) || 'A').toUpperCase(), hue: 152 },
    category: 'applet',
  };
}
