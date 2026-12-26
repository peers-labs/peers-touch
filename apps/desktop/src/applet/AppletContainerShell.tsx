import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Blocks, Maximize2, Minimize2, MoreHorizontal, Pin, PinOff, X } from 'lucide-react';
import { Menu } from '@peers-touch/ui';
import type { HeaderAction } from '@peers-touch/applet-contract';

import { WindowDragRegion } from '../components/shell/WindowDragRegion';
import { LynxDebugPanel, type LynxDebugEvent } from './LynxDebugPanel';
import { useSystemFullscreen } from './useSystemFullscreen';
import { railPinHue, toggleRailPin, useIsRailPinned } from '../store/railPins';
import './AppletContainerShell.css';

interface AppletContainerShellProps {
  readonly appletId: string;
  readonly appletName: string;
  /** Identity mark rendered in the 32px rounded brand tile. */
  readonly icon?: ReactNode;
  readonly controlsVisible: boolean;
  readonly debugEvents: LynxDebugEvent[];
  readonly immersive: boolean;
  /** Whether the outer navigation rail is collapsed by outer fullscreen. */
  readonly railCollapsed: boolean;
  readonly runtimeContent: ReactNode;
  readonly subtitle?: string;
  readonly version?: string;
  /** Business actions injected by the applet through `ui.setHeader`. */
  readonly headerActions?: readonly HeaderAction[];
  readonly onClearDebugEvents: () => void;
  readonly onClose: () => void;
  readonly onEnterImmersive: () => void;
  readonly onExitImmersive: () => void;
  /** Outer fullscreen: collapse the rail (page callback) + native window FS. */
  readonly onEnterOuterFullscreen: () => void;
  readonly onHeaderAction?: (actionId: string) => void;
  readonly onHideControls: () => void;
  readonly onOpenStandalone: () => void;
  readonly onShowControls: () => void;
}

export function AppletContainerShell({
  appletId,
  appletName,
  icon,
  debugEvents,
  immersive,
  railCollapsed,
  runtimeContent,
  subtitle,
  version,
  headerActions,
  onClearDebugEvents,
  onClose,
  onEnterImmersive,
  onExitImmersive,
  onEnterOuterFullscreen,
  onHeaderAction,
}: AppletContainerShellProps) {
  const { t } = useTranslation('applet');
  const pinned = useIsRailPinned(appletId);
  const systemFs = useSystemFullscreen();
  const wasSystemFs = useRef(false);

  // macOS ESC / window-manager exit leaves native fullscreen without a click
  // on our control; reconcile the outer tier back to the contained runtime.
  useEffect(() => {
    if (systemFs.active) {
      wasSystemFs.current = true;
    } else if (wasSystemFs.current) {
      wasSystemFs.current = false;
      onExitImmersive();
    }
  }, [systemFs.active, onExitImmersive]);

  const handleTogglePin = () => {
    const label = (appletName.trim().charAt(0) || 'A').toUpperCase();
    toggleRailPin({ id: appletId, name: appletName, label, hue: railPinHue(appletId) });
  };

  // Outer fullscreen = native window FS plus collapsing the rail. Entering
  // both atomically keeps the store/UI state aligned with the native window.
  const handleEnterOuter = () => {
    onEnterOuterFullscreen();
    systemFs.enter();
  };

  const handleExitOuter = () => {
    systemFs.exit();
    // Return from the outer tier to the contained runtime (rail + SubBar).
    onExitImmersive();
  };

  const handleClusterClose = () => {
    if (systemFs.active) systemFs.exit();
    onClose();
  };

  // Fold the fullscreen tiers into one overflow menu so the floating cluster
  // keeps only a "more" tile plus close, reducing occlusion of the app content.
  const fullscreenActions = systemFs.active
    ? [{
        id: 'applet.exit-outer-fullscreen',
        label: (
          <span className="pt-applet-fs-menu-label">
            <Minimize2 size={15} />
            {t('applet.runtime.exitSystemFullscreen')}
          </span>
        ),
        onActivate: handleExitOuter,
      }]
    : [
        {
          id: 'applet.enter-outer-fullscreen',
          label: (
            <span className="pt-applet-fs-menu-label">
              <Maximize2 size={15} />
              {t('applet.runtime.systemFullscreen')}
            </span>
          ),
          onActivate: handleEnterOuter,
        },
        {
          id: 'applet.exit-inner-fullscreen',
          label: (
            <span className="pt-applet-fs-menu-label">
              <Minimize2 size={15} />
              {t('applet.runtime.exitFullscreen')}
            </span>
          ),
          onActivate: onExitImmersive,
        },
      ];

  const cssVars = {
    '--applet-ink': 'var(--pt-text)',
    '--applet-text-secondary': 'var(--pt-secondary)',
    '--applet-border': 'var(--pt-border)',
    '--applet-border-strong': 'var(--pt-borderStrong)',
    '--applet-surface': 'var(--pt-surface)',
    '--applet-surface-hover': 'var(--pt-subtle)',
    '--applet-primary': 'var(--pt-primary)',
  } as CSSProperties;

  const meta = version ? `v${version}` : subtitle;
  const backLabel = t('applet.runtime.backToHome');
  const fullscreenLabel = immersive
    ? t('applet.runtime.exitFullscreen')
    : t('applet.runtime.fullscreen');

  return (
    <div
      className="pt-applet-shell"
      data-applet-container-shell={appletId}
      data-applet-container-mode={immersive ? 'immersive' : 'contained'}
      data-applet-rail-collapsed={railCollapsed ? 'true' : 'false'}
      data-applet-system-fs={systemFs.active ? 'true' : 'false'}
      data-applet-runtime={appletId}
      data-applet-runtime-mode={immersive ? 'immersive' : 'contained'}
      style={cssVars}
    >
      {!immersive && (
        <WindowDragRegion>
          <header className="pt-applet-subbar">
            <div className="pt-applet-subbar-leading">
              <WindowDragRegion mode="none">
                <button
                  type="button"
                  className="pt-applet-tile"
                  data-applet-runtime-close={appletId}
                  aria-label={backLabel}
                  title={backLabel}
                  onClick={onClose}
                >
                  <ArrowLeft size={18} />
                </button>
              </WindowDragRegion>
              <span className="pt-applet-mark">{icon ?? <Blocks size={16} />}</span>
              <div className="pt-applet-id">
                <span className="pt-applet-name">{appletName}</span>
                {meta ? <span className="pt-applet-meta">{meta}</span> : null}
              </div>
            </div>
            <div className="pt-applet-subbar-trailing">
              <WindowDragRegion mode="none">
                <div className="pt-applet-trailing-actions">
                  {headerActions?.map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      className="pt-applet-header-action"
                      data-applet-header-action={appletId}
                      disabled={action.disabled}
                      onClick={() => onHeaderAction?.(action.id)}
                      style={{
                        height: 32,
                        padding: '0 12px',
                        borderRadius: 9,
                        border: '1px solid var(--pt-border)',
                        background: 'var(--pt-surface)',
                        color: action.tone === 'danger' ? 'var(--pt-danger)' : 'var(--pt-text)',
                        fontSize: 13,
                        fontWeight: 600,
                        cursor: action.disabled ? 'not-allowed' : 'pointer',
                        opacity: action.disabled ? 0.5 : 1,
                      }}
                    >
                      {action.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="pt-applet-tile"
                    aria-label={fullscreenLabel}
                    title={fullscreenLabel}
                    onClick={onEnterImmersive}
                  >
                    <Maximize2 size={18} />
                  </button>
                  <button
                    type="button"
                    className="pt-applet-tile"
                    aria-label={pinned ? t('applet.runtime.unpin') : t('applet.runtime.pin')}
                    title={pinned ? t('applet.runtime.unpin') : t('applet.runtime.pin')}
                    aria-pressed={pinned}
                    data-applet-pin={appletId}
                    onClick={handleTogglePin}
                  >
                    {pinned ? <PinOff size={18} /> : <Pin size={18} />}
                  </button>
                </div>
              </WindowDragRegion>
            </div>
          </header>
        </WindowDragRegion>
      )}

      <div className="pt-applet-body" style={{ background: immersive ? 'var(--pt-surface)' : 'var(--pt-frame)' }}>
        {runtimeContent}
      </div>

      {(immersive || systemFs.active) && (
        <div className="pt-applet-fs-cluster" data-applet-fs-cluster>
          <Menu label={t('applet.runtime.more')} placement="bottom" actions={fullscreenActions}>
            <button
              type="button"
              className="pt-applet-tile"
              aria-label={t('applet.runtime.more')}
              title={t('applet.runtime.more')}
            >
              <MoreHorizontal size={18} />
            </button>
          </Menu>
          <button
            type="button"
            className="pt-applet-tile"
            data-applet-runtime-close={appletId}
            aria-label={backLabel}
            title={backLabel}
            onClick={handleClusterClose}
          >
            <X size={18} />
          </button>
        </div>
      )}

      <LynxDebugPanel appletId={appletId} events={debugEvents} onClear={onClearDebugEvents} />
    </div>
  );
}
