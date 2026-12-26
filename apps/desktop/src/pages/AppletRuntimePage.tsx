import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Blocks } from 'lucide-react';
import { Empty, Flex, Spin, type Tone } from '@peers-touch/ui';
import { confirmRequest, feedbackChannel } from '../ui/feedback';
import { PageHeader } from '../components/PageHeader';
import { AppletContainerShell } from '../applet/AppletContainerShell';
import LynxContainer from '../applet/LynxContainer';
import { LynxDebugPanel, createLynxDebugEvent, type LynxDebugEvent } from '../applet/LynxDebugPanel';
import { getAppletProductWindowLaunchContext } from '../applet/productWindowE2E';
import { useAppletsStore } from '../store/applets';
import { useAppletReturn } from '../store/appletReturn';
import { useAppletImmersive } from '../store/appletImmersive';
import { requestPageRuntimeRelease } from '../kernel/pageRuntimeLease';
import { markRouteVisible } from '../kernel/frontendRuntimeProfiler';
import { usePageContext } from '../kernel/usePageContext';
import { api } from '../services/desktop_api';
import { log } from '../utils/logger';
import type { AppletHostDeviceRequest, AppletHostNavigationRequest, AppletHostUiRequest } from '../applet/lynx-host-element';
import type { Page } from '../types/navigation';

interface Props {
  appletId: string;
}

const MESSAGE_TONE_MAP: Record<string, Tone> = {
  success: 'success',
  info: 'info',
  warning: 'warning',
  error: 'danger',
  loading: 'info',
};

export function AppletRuntimePage({ appletId }: Props) {
  const { t } = useTranslation('applet');
  const { navigation } = usePageContext();
  const pageId = `applet:${appletId}`;
  // Applets are launched from Settings → Extensions or the intrinsic plugin
  // module; exitToOwner returns to the recorded source surface.
  const exitToOwner = useCallback(() => {
    const target = useAppletReturn.getState().consume(appletId);
    useAppletImmersive.getState().exit();
    if (target?.kind === 'plugins') {
      navigation.navigateTo('plugins');
    } else {
      navigation.navigateToSettings('extensions');
    }
  }, [appletId, navigation]);
  const [navigationTitle, setNavigationTitle] = useState<string | null>(null);
  const [debugEvents, setDebugEvents] = useState<LynxDebugEvent[]>([]);
  // Inner fullscreen keeps the outer navigation rail; the shell store only
  // tracks the outer fullscreen tier that collapses the rail.
  const railCollapsed = useAppletImmersive((state) => state.active);
  const [immersive, setImmersive] = useState(() => isStandaloneAppletShell());
  const [controlsVisible, setControlsVisible] = useState(true);
  const productWindowCloseAfterRenderRef = useRef(false);
  const loadingDismissRef = useRef(new Map<string, () => void>());
  const loading = useAppletsStore((state) => state.loading);
  const applets = useAppletsStore((state) => state.applets);
  const catalogApplets = useAppletsStore((state) => state.catalogApplets);
  const runtimeErrorDetail = useAppletsStore((state) => state.runtimeErrorDetailById[appletId]);
  const runtimeErrorKey = useAppletsStore((state) => state.runtimeErrorKeyById[appletId]);
  const runtimeApplet = useMemo(
    () => [...applets, ...catalogApplets].find((item) => item.manifest.id === appletId),
    [applets, catalogApplets, appletId],
  );
  const applet = runtimeApplet?.manifest;
  const appletStatus = runtimeApplet?.status;
  const allDiagnostics = useAppletsStore((state) => state.diagnostics);
  const diagnostics = useMemo(
    () => allDiagnostics
      .filter((diag) => diag.source === appletId)
      .flatMap((diag) => diag.issues),
    [allDiagnostics, appletId],
  );

  const handleClose = useCallback(() => {
    if (isStandaloneAppletShell()) {
      void closeStandaloneAppletWindow().then((closed) => {
        if (!closed) {
          exitToOwner();
          requestPageRuntimeRelease(pageId, 'explicit-close');
        }
      });
      return;
    }
    exitToOwner();
    requestPageRuntimeRelease(pageId, 'explicit-close');
  }, [exitToOwner, pageId]);

  const handleOpenStandalone = useCallback(() => {
    void openStandaloneAppletWindow(appletId, navigationTitle || applet?.name || appletId).catch((error) => {
      log.warn('applets', 'Failed to open standalone applet window', {
        appletId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, [applet?.name, appletId, navigationTitle]);

  // Inner fullscreen: hide the applet SubBar and fill the stage while the
  // outer navigation rail stays. The store is intentionally not entered.
  const handleEnterImmersive = useCallback(() => {
    setImmersive(true);
    setControlsVisible(true);
  }, []);

  const handleExitImmersive = useCallback(() => {
    useAppletImmersive.getState().exit();
    setImmersive(false);
    setControlsVisible(true);
  }, []);

  // Outer fullscreen: collapse the rail too; native fullscreen is driven by
  // the shell's system-fullscreen controller.
  const handleEnterOuter = useCallback(() => {
    useAppletImmersive.getState().enter(appletId);
    setImmersive(true);
    setControlsVisible(true);
  }, [appletId]);

  const appendDebugEvent = useCallback((event: LynxDebugEvent) => {
    if (!import.meta.env.DEV) return;
    setDebugEvents((current) => [...current.slice(-119), event]);
  }, []);

  const recordDebugStage = useCallback((
    stage: string,
    options?: {
      data?: Record<string, unknown>;
      level?: LynxDebugEvent['level'];
      sessionId?: string;
    },
  ) => {
    appendDebugEvent(createLynxDebugEvent(appletId, stage, options));
  }, [appletId, appendDebugEvent]);

  useEffect(() => {
    setDebugEvents([createLynxDebugEvent(appletId, 'runtime.page.open', {
      data: { pageId },
    })]);
  }, [appletId, pageId]);

  useEffect(() => {
    recordDebugStage('runtime.status', {
      data: {
        loading,
        runtimeErrorDetail,
        runtimeErrorKey,
        status: appletStatus ?? 'missing',
        diagnostics,
      },
      level: runtimeErrorKey ? 'error' : showStatusWarning(appletStatus, loading) ? 'warn' : 'info',
    });
  }, [appletStatus, diagnostics, loading, recordDebugStage, runtimeErrorDetail, runtimeErrorKey]);

  const handleNavigationRequest = useCallback((request: AppletHostNavigationRequest) => {
    const { action, params } = request;
    recordDebugStage('host.navigation.request', { data: { action }, level: 'debug' });
    if (action === 'openApplet') {
      const targetAppletId = stringParam(params, 'appletId') || stringParam(params, 'id');
      if (targetAppletId) navigation.navigateTo(`applet:${targetAppletId}`);
      return;
    }
    if (action === 'closeApplet') {
      handleClose();
      return;
    }
    if (action === 'navigateTo' || action === 'navigate_to' || action === 'redirectTo' || action === 'redirect_to') {
      const page = normalizeAppletNavigationPage(stringParam(params, 'page') || stringParam(params, 'target'));
      if (page) navigation.navigateTo(page);
      return;
    }
    if (action === 'back') {
      // Return to the recorded owner surface (plugin apps/market view or
      // Settings → Extensions); history.back() would remount the plugin module
      // at its default apps home and lose the catalog view.
      exitToOwner();
    }
  }, [exitToOwner, handleClose, navigation, recordDebugStage]);

  const handleUiRequest = useCallback((request: AppletHostUiRequest): unknown | Promise<unknown> => {
    const { action, params } = request;
    recordDebugStage('host.ui.request', { data: { action }, level: 'debug' });
    const loadingKey = `applet:${appletId}:loading`;
    if (action === 'setNavigationBar' || action === 'set_navigation_bar') {
      const title = stringParam(params, 'title');
      setNavigationTitle(title ?? null);
      return { ok: true };
    }
    if (action === 'showToast') {
      feedbackChannel.notify({
        tone: MESSAGE_TONE_MAP[messageTypeParam(params, 'type')] ?? 'info',
        message: displayTextParam(params) ?? t('applet.runtime.ui.defaultMessage'),
        duration: numberParam(params, 'durationMs', 2500) / 1000,
      });
      return { ok: true };
    }
    if (action === 'showLoading') {
      loadingDismissRef.current.get(loadingKey)?.();
      const dismiss = feedbackChannel.notify({
        id: loadingKey,
        tone: 'info',
        message: displayTextParam(params) ?? t('applet.runtime.ui.loading'),
        duration: 0,
      });
      loadingDismissRef.current.set(loadingKey, dismiss);
      return { ok: true };
    }
    if (action === 'hideLoading') {
      loadingDismissRef.current.get(loadingKey)?.();
      loadingDismissRef.current.delete(loadingKey);
      return { ok: true };
    }
    if (action === 'showModal') {
      return showAppletModal(params, t);
    }
    if (action === 'showActionSheet') {
      return showAppletActionSheet(params, t);
    }
    return { ok: false, reason: 'unsupported' };
  }, [appletId, recordDebugStage, t]);

  const handleDeviceRequest = useCallback((request: AppletHostDeviceRequest): unknown => {
    recordDebugStage('host.device.request', { data: { action: request.action }, level: 'debug' });
    if (request.action === 'getWindowInfo' || request.action === 'get_window_info') {
      return currentWindowInfo();
    }
    if (request.action === 'getSafeArea' || request.action === 'get_safe_area') {
      return currentSafeArea();
    }
    return { ok: false, reason: 'unsupported' };
  }, [recordDebugStage]);

  const handleAppletLoaded = useCallback((readySource: string) => {
    recordDebugStage('product.rendered.report', { data: { readySource } });
    markRouteVisible(pageId, { readySource, surface: 'applet-runtime' });
    api.appletsProductWindowReportRendered({ appletId, readySource }).catch((error) => {
      log.warn('applets', 'Failed to record product-window render evidence', {
        appletId,
        readySource,
        error: error instanceof Error ? error.message : String(error),
      });
    });
    const productWindowContext = getAppletProductWindowLaunchContext();
    if (
      productWindowContext?.enabled
      && productWindowContext.closeAfterRender
      && productWindowContext.appletId === appletId
      && !productWindowCloseAfterRenderRef.current
    ) {
      productWindowCloseAfterRenderRef.current = true;
      const delayMs = Number.isFinite(productWindowContext.closeAfterRenderDelayMs)
        ? Math.max(0, Number(productWindowContext.closeAfterRenderDelayMs))
        : 3000;
      window.setTimeout(() => {
        log.info('applets', 'product-window E2E closing applet after render', { appletId, delayMs });
        handleClose();
      }, delayMs);
    }
  }, [appletId, handleClose, pageId, recordDebugStage]);

  if (loading && !runtimeApplet) {
    return (
      <Flex align="center" justify="center" style={{ height: '100%' }}>
        <Spin size="large" />
      </Flex>
    );
  }

  if (!applet) {
    return (
      <Flex style={{ height: '100%', position: 'relative' }}>
        <PageHeader title={t('applet.runtime.title')} icon={<Blocks size={20} />} />
        <Flex align="center" justify="center" style={{ flex: 1, background: 'var(--pt-frame)' }}>
          <Empty
            description={[
              t('applet.runtime.notFound', { id: appletId }),
              ...diagnostics.map((issue, index) => t('applet.runtime.diagnostic', { index: index + 1, issue })),
            ].join('\n')}
          />
        </Flex>
        <LynxDebugPanel appletId={appletId} events={debugEvents} onClear={() => setDebugEvents([])} />
      </Flex>
    );
  }

  if (appletStatus === 'revoked') {
    return (
      <Flex style={{ height: '100%', position: 'relative' }}>
        <PageHeader title={t('applet.runtime.title')} icon={<Blocks size={20} />} />
        <Flex align="center" justify="center" style={{ flex: 1, background: 'var(--pt-frame)' }}>
          <Empty description={t('applet.runtime.loadFailed')} />
        </Flex>
        <LynxDebugPanel appletId={appletId} events={debugEvents} onClear={() => setDebugEvents([])} />
      </Flex>
    );
  }

  const showPreparing = Boolean(runtimeApplet && appletStatus !== 'active');

  const runtimeContent = runtimeErrorKey ? (
    <Flex align="center" justify="center" style={{ height: '100%' }}>
      <Empty description={t(runtimeErrorKey)} />
    </Flex>
  ) : showPreparing ? (
    <Flex align="center" gap={12} justify="center" style={{ height: '100%' }}>
      <Spin size="large" />
      <span style={{ color: 'var(--pt-secondary)' }}>{t('applet.runtime.preparing')}</span>
    </Flex>
  ) : (
    <LynxContainer
      appletId={appletId}
      height="100%"
      onLoad={handleAppletLoaded}
      onDebugEvent={appendDebugEvent}
      onBack={handleClose}
      onNavigationRequest={handleNavigationRequest}
      onUiRequest={handleUiRequest}
      onDeviceRequest={handleDeviceRequest}
    />
  );

  return (
    <AppletContainerShell
      appletId={appletId}
      appletName={navigationTitle || applet?.name || appletId}
      controlsVisible={controlsVisible}
      debugEvents={debugEvents}
      immersive={immersive}
      railCollapsed={railCollapsed}
      runtimeContent={runtimeContent}
      subtitle={applet?.description || t('applet.runtime.shellHint')}
      version={applet?.version}
      onClearDebugEvents={() => setDebugEvents([])}
      onClose={handleClose}
      onEnterImmersive={handleEnterImmersive}
      onExitImmersive={handleExitImmersive}
      onEnterOuterFullscreen={handleEnterOuter}
      onHideControls={() => setControlsVisible(false)}
      onOpenStandalone={handleOpenStandalone}
      onShowControls={() => setControlsVisible(true)}
    />
  );
}

function isStandaloneAppletShell(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('appletStandalone') === '1';
}

function standaloneAppletUrl(appletId: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set('appletStandalone', '1');
  url.hash = `#/applet:${appletId}`;
  return url.toString();
}

function standaloneAppletWindowLabel(appletId: string): string {
  return `applet_${appletId.replace(/[^a-zA-Z0-9-/:_]/g, '_')}`;
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function openStandaloneAppletWindow(appletId: string, title: string): Promise<void> {
  const url = standaloneAppletUrl(appletId);
  const label = standaloneAppletWindowLabel(appletId);

  if (isTauriRuntime()) {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    const existing = await WebviewWindow.getByLabel(label);
    if (existing) {
      await existing.setFocus();
      return;
    }
    new WebviewWindow(label, {
      center: true,
      focus: true,
      height: 820,
      minHeight: 640,
      minWidth: 360,
      resizable: true,
      title,
      url,
      width: 430,
    });
    return;
  }

  window.open(url, label, 'popup=yes,width=430,height=820,resizable=yes');
}

async function closeStandaloneAppletWindow(): Promise<boolean> {
  if (isTauriRuntime()) {
    const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    await getCurrentWebviewWindow().close();
    return true;
  }
  window.close();
  return window.closed;
}

function showStatusWarning(status: string | undefined, loading: boolean): boolean {
  return loading || status !== 'active';
}

function stringParam(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeAppletNavigationPage(page?: string): Page | undefined {
  if (!page) return undefined;
  if (page.startsWith('applet:')) return page as Page;
  if (['search', 'chat', 'agent', 'settings'].includes(page)) {
    return page as Page;
  }
  return undefined;
}

function displayTextParam(params: Record<string, unknown>): string | undefined {
  return stringParam(params, 'message')
    || stringParam(params, 'content')
    || stringParam(params, 'title');
}

function numberParam(params: Record<string, unknown>, key: string, fallback: number): number {
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function messageTypeParam(params: Record<string, unknown>, key: string): 'success' | 'info' | 'warning' | 'error' | 'loading' {
  const value = params[key];
  if (value === 'success' || value === 'warning' || value === 'error' || value === 'loading') return value;
  return 'info';
}

async function showAppletModal(
  params: Record<string, unknown>,
  t: (key: string) => string,
): Promise<{ confirmed: boolean; cancelled: boolean }> {
  const confirmed = await confirmRequest({
    title: stringParam(params, 'title') ?? t('applet.runtime.ui.modalTitle'),
    description: stringParam(params, 'content') ?? stringParam(params, 'message') ?? '',
    confirmLabel: stringParam(params, 'confirmText') ?? t('applet.runtime.ui.confirm'),
    cancelLabel: stringParam(params, 'cancelText') ?? t('applet.runtime.ui.cancel'),
  });
  return { confirmed, cancelled: !confirmed };
}

async function showAppletActionSheet(
  params: Record<string, unknown>,
  t: (key: string, options?: Record<string, unknown>) => string,
): Promise<{ selectedIndex: number; selectedItem: unknown; cancelled: boolean }> {
  const items = actionSheetItems(params);
  const selectedIndex = await feedbackChannel.requestChoice({
    title: stringParam(params, 'title') ?? t('applet.runtime.ui.actionSheetTitle'),
    cancelLabel: t('applet.runtime.ui.cancel'),
    choices: items.map((item, index) => ({
      label: actionSheetItemLabel(item, index, t),
    })),
  });
  if (selectedIndex === undefined) {
    return { selectedIndex: -1, selectedItem: null, cancelled: true };
  }
  return {
    selectedIndex,
    selectedItem: items[selectedIndex],
    cancelled: false,
  };
}

function actionSheetItems(params: Record<string, unknown>): unknown[] {
  const items = params.itemList ?? params.items;
  return Array.isArray(items) && items.length > 0 ? items : [];
}

function actionSheetItemLabel(
  item: unknown,
  index: number,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (typeof item === 'string' && item.trim().length > 0) return item.trim();
  if (item && typeof item === 'object') {
    const label = (item as Record<string, unknown>).label ?? (item as Record<string, unknown>).title;
    if (typeof label === 'string' && label.trim().length > 0) return label.trim();
  }
  return t('applet.runtime.ui.actionSheetItem', { index: index + 1 });
}

function currentWindowInfo(): { width: number; height: number; pixelRatio: number } {
  const viewport = window.visualViewport;
  return {
    width: Math.max(0, Math.round(viewport?.width ?? window.innerWidth ?? 0)),
    height: Math.max(0, Math.round(viewport?.height ?? window.innerHeight ?? 0)),
    pixelRatio: Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1,
  };
}

function currentSafeArea(): { top: number; right: number; bottom: number; left: number } {
  const probe = document.createElement('div');
  probe.style.position = 'fixed';
  probe.style.inset = '0';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.paddingTop = 'env(safe-area-inset-top, 0px)';
  probe.style.paddingRight = 'env(safe-area-inset-right, 0px)';
  probe.style.paddingBottom = 'env(safe-area-inset-bottom, 0px)';
  probe.style.paddingLeft = 'env(safe-area-inset-left, 0px)';
  document.body.appendChild(probe);
  const style = window.getComputedStyle(probe);
  const safeArea = {
    top: cssPixels(style.paddingTop),
    right: cssPixels(style.paddingRight),
    bottom: cssPixels(style.paddingBottom),
    left: cssPixels(style.paddingLeft),
  };
  probe.remove();
  return safeArea;
}

function cssPixels(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}
