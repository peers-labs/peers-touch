import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Spin } from '@peers-touch/ui';
import { RefreshCw } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import type { Webview as TauriWebview } from '@tauri-apps/api/webview';

import { isAllowedWebSpaUrl } from './webSpaUrl';
import { readSlotBounds } from './webRendererBounds';
import { getActiveNativeSurfaceId, registerNativeSurface } from './nativeSurfaceRegistry';
import { log } from '../utils/logger';

interface WebRendererProps {
  /** Absolute https URL or trusted intranet http(s) URL. */
  readonly url: string;
  /** Stable label seed; sanitized for the native webview label grammar. */
  readonly label?: string;
  /** Called once the native child webview reports creation. */
  readonly onLoad?: (source: string) => void;
  /**
   * Remove the host web app's redundant sidebar brand for self-framed admin
   * consoles (e.g. the Station dashboard) when the deployed build predates
   * the `embed=1` marker. Content-aware so it never hides the nav itself.
   */
  readonly dedupBrand?: boolean;
  /**
   * Canonical applet page id (`applet:<appletId>`) used to register the native
   * child webview with the active-page surface lifecycle. The bridge commands
   * show/hide; this component never infers visibility from DOM intersection.
   * Defaults to the label for standalone/test renderers.
   */
  readonly surfaceId?: string;
}

type RenderPhase = 'preparing' | 'ready' | 'error';

const LABEL_ALLOWED = /[^a-zA-Z0-9-/:_]/g;

/**
 * Desktop-host input defaults injected into every embedded web SPA. macOS
 * WKWebView applies sentence-style first-letter auto-capitalization to text
 * inputs unless the page opts out; remote plugins (e.g. the Station dashboard
 * login built before the fix) may not set `autocapitalize="off"`. The host
 * supplies the desktop default without overriding an explicit page value.
 * The script is idempotent per document and also covers inputs added later.
 */
const WEBVIEW_INPUT_DEFAULTS_SCRIPT = `(function () {
  if (window.__PT_INPUT_DEFAULTS__) return;
  window.__PT_INPUT_DEFAULTS__ = true;
  function apply(el) {
    if (!el || el.nodeType !== 1) return;
    var tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
    if (!el.hasAttribute('autocapitalize')) el.setAttribute('autocapitalize', 'off');
    var type = (el.getAttribute('type') || 'text').toLowerCase();
    var ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    var credential = type === 'password' || ac === 'username' || ac === 'email'
      || ac.indexOf('current-password') === 0 || ac.indexOf('new-password') === 0;
    if (credential) {
      if (!el.hasAttribute('autocorrect')) el.setAttribute('autocorrect', 'off');
      el.setAttribute('spellcheck', 'false');
    }
  }
  function scan(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('input,textarea').forEach(apply);
  }
  scan(document);
  document.addEventListener('focusin', function (event) { apply(event.target); }, true);
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        mutation.addedNodes.forEach(function (node) {
          if (node.nodeType !== 1) return;
          apply(node);
          scan(node);
        });
      });
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
})();`;

function injectHostScript(label: string, script: string, tag: string): void {
  // Re-inject across early navigation/document swaps; each script is guarded
  // per document so repeated injection within one document is a no-op.
  const delays = [0, 500, 1800];
  for (const delay of delays) {
    window.setTimeout(() => {
      invoke('webview_eval_script', { label, script }).catch((error: unknown) => {
        log.warn('web-renderer', `Failed to inject ${tag}`, {
          label,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }, delay);
  }
}

function injectInputDefaults(label: string): void {
  injectHostScript(label, WEBVIEW_INPUT_DEFAULTS_SCRIPT, 'input-defaults');
}

/**
 * Best-effort dedupe for deployed dashboard builds that ignore `embed=1`.
 * It hides only the sidebar brand node whose own text is "Station Dashboard";
 * the newer embedded build already omits that node, and the nav never matches
 * the text, so the positional fallback cannot hide navigation.
 */
const WEBVIEW_DEDUP_BRAND_SCRIPT = `(function () {
  if (window.__PT_DEDUP_BRAND__) return;
  window.__PT_DEDUP_BRAND__ = true;
  function hideBrand() {
    var sidebar = document.querySelector('.dashboard-sidebar');
    if (!sidebar) return;
    var candidates = sidebar.querySelectorAll('.dashboard-brand, :scope > div');
    candidates.forEach(function (node) {
      var text = (node.textContent || '').trim();
      if (text === 'Station Dashboard' || /^Station\\s+Dashboard$/.test(text)) {
        node.style.display = 'none';
      }
    });
  }
  hideBrand();
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(function () { hideBrand(); })
      .observe(document.documentElement, { childList: true, subtree: true });
  }
})();`;

function injectDedupBrand(label: string): void {
  injectHostScript(label, WEBVIEW_DEDUP_BRAND_SCRIPT, 'dedup-brand');
}


function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function sanitizeLabelSeed(seed: string): string {
  const cleaned = seed.replace(LABEL_ALLOWED, '_').slice(0, 80);
  return cleaned.length > 0 ? cleaned : 'web-spa';
}

function errorMessageFromEvent(event: unknown): string {
  if (event && typeof event === 'object') {
    const record = event as { payload?: unknown; message?: unknown };
    if (typeof record.payload === 'string') return record.payload;
    if (typeof record.message === 'string') return record.message;
  }
  if (event instanceof Error) return event.message;
  return 'webview creation failed';
}

/**
 * Embeds a trusted external web SPA as a Tauri 2 child webview aligned to the
 * React content slot. The child is positioned in logical pixels and follows
 * the slot via ResizeObserver; it is closed on unmount so no native webview
 * survives the page. Outside Tauri (browser dev / tests) it falls back to an
 * `<iframe>` of the same validated URL.
 */
export function WebRenderer({ url, label, onLoad, dedupBrand = false, surfaceId }: WebRendererProps) {
  const { t } = useTranslation('applet');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const webviewRef = useRef<TauriWebview | null>(null);
  const onLoadRef = useRef(onLoad);
  const tRef = useRef(t);
  const surfaceIdRef = useRef(surfaceId);
  onLoadRef.current = onLoad;
  tRef.current = t;
  surfaceIdRef.current = surfaceId;
  const [phase, setPhase] = useState<RenderPhase>('preparing');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const allowed = useMemo(() => isAllowedWebSpaUrl(url), [url]);
  const tauri = useMemo(isTauriRuntime, []);

  useEffect(() => {
    if (!allowed) {
      setPhase('error');
      setErrorText(tRef.current('applet.runtime.webSpa.invalidUrl'));
      return undefined;
    }
    if (!tauri) {
      setPhase('ready');
      return undefined;
    }

    let cancelled = false;
    let created: TauriWebview | null = null;
    let observer: ResizeObserver | null = null;
    let unregisterSurface: (() => void) | null = null;
    let unlistenWindowResized: (() => void) | undefined;
    let frame = 0;
    const settleTimers: number[] = [];

    const instanceLabel = `${sanitizeLabelSeed(label ?? 'web-spa')}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

    const scheduleBoundsSync = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        void applyBounds();
      });
      // macOS native fullscreen animates the window over ~0.5-0.7s and the last
      // ResizeObserver event can land before the child webview settles at the
      // final size. Re-apply on a couple of delayed passes so the manually
      // positioned native view cannot stay at its pre-fullscreen bounds.
      for (const timer of settleTimers) window.clearTimeout(timer);
      settleTimers.length = 0;
      for (const delay of [220, 620]) {
        settleTimers.push(window.setTimeout(() => { void applyBounds(); }, delay));
      }
    };

    const applyBounds = async (): Promise<void> => {
      const webview = webviewRef.current;
      const bounds = readSlotBounds(containerRef.current);
      if (!webview || !bounds || cancelled) return;
      try {
        const { LogicalPosition, LogicalSize } = await import('@tauri-apps/api/dpi');
        await webview.setPosition(new LogicalPosition(bounds.x, bounds.y));
        await webview.setSize(new LogicalSize(bounds.width, bounds.height));
      } catch (error) {
        log.warn('web-renderer', 'Failed to sync child webview bounds', {
          label: instanceLabel,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    };

    // Visibility is commanded exclusively by the active-page lifecycle bridge
    // through nativeSurfaceRegistry. This controller only performs the OS call
    // and re-aligns geometry on show; it never guesses from DOM intersection.
    const setSurfaceVisible = async (visible: boolean): Promise<void> => {
      const webview = webviewRef.current;
      if (!webview || cancelled) return;
      try {
        if (visible) {
          await webview.show();
          await applyBounds();
        } else {
          await webview.hide();
        }
      } catch (error) {
        log.warn('web-renderer', 'Failed to toggle child webview visibility', {
          label: instanceLabel,
          visible,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    };

    void (async () => {
      try {
        const [{ Webview }, { getCurrentWindow }] = await Promise.all([
          import('@tauri-apps/api/webview'),
          import('@tauri-apps/api/window'),
        ]);
        // The effect may have been cancelled while the dynamic imports were in
        // flight (React StrictMode mounts, cleans up and re-runs effects). Do
        // not allocate a native webview for a cancelled run: its cleanup runs
        // before `created` is assigned and could never close the orphaned view.
        if (cancelled) return;
        const initialBounds = readSlotBounds(containerRef.current) ?? { x: 0, y: 0, width: 1, height: 1 };
        const surfaceId = surfaceIdRef.current ?? instanceLabel;
        const initiallyActive = getActiveNativeSurfaceId() === surfaceId;
        const webview = new Webview(getCurrentWindow(), instanceLabel, {
          url,
          x: initialBounds.x,
          y: initialBounds.y,
          width: initialBounds.width,
          height: initialBounds.height,
          // A background keep-alive surface must not steal key focus; the
          // registry applies the authoritative visibility right after register.
          focus: initiallyActive,
        });
        created = webview;
        webviewRef.current = webview;

        await new Promise<void>((resolve, reject) => {
          void webview.once('tauri://created', () => resolve());
          void webview.once('tauri://error', (event) => reject(new Error(errorMessageFromEvent(event))));
        });

        if (cancelled) {
          await webview.close().catch((closeError: unknown) => {
            log.warn('web-renderer', 'Failed to close cancelled child webview', {
              label: instanceLabel,
              error: closeError instanceof Error ? closeError.message : String(closeError),
            });
          });
          created = null;
          webviewRef.current = null;
          return;
        }

        setPhase('ready');
        onLoadRef.current?.('web-spa.created');
        injectInputDefaults(instanceLabel);
        if (dedupBrand) injectDedupBrand(instanceLabel);
        await applyBounds();

        if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
          observer = new ResizeObserver(scheduleBoundsSync);
          observer.observe(containerRef.current);
        }
        window.addEventListener('resize', scheduleBoundsSync);
        // Native window resize is the authoritative signal for OS fullscreen
        // transitions; the DOM resize/RO paths can settle before the animation
        // ends, so also re-sync from the platform event.
        void getCurrentWindow()
          .onResized(() => scheduleBoundsSync())
          .then((unlisten) => {
            if (cancelled) unlisten();
            else unlistenWindowResized = unlisten;
          })
          .catch((error: unknown) => {
            log.warn('web-renderer', 'Failed to subscribe to window resize', {
              label: instanceLabel,
              error: error instanceof Error ? error.message : String(error),
            });
          });

        // Register with the active-page lifecycle authority. Registration applies
        // the current route state immediately, so a webview created for a
        // background keep-alive frame is hidden without an intersection guess.
        unregisterSurface = registerNativeSurface(surfaceId, {
          setVisible: setSurfaceVisible,
        });
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : String(error);
        log.warn('web-renderer', 'Failed to create child webview', { url, error: message });
        setPhase('error');
        setErrorText(message || tRef.current('applet.runtime.webSpa.createFailed'));
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      for (const timer of settleTimers) window.clearTimeout(timer);
      settleTimers.length = 0;
      unlistenWindowResized?.();
      observer?.disconnect();
      window.removeEventListener('resize', scheduleBoundsSync);
      unregisterSurface?.();
      unregisterSurface = null;
      webviewRef.current = null;
      if (created) {
        void created.close().catch((error: unknown) => {
          log.warn('web-renderer', 'Failed to close child webview', {
            label: instanceLabel,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }
    };
    // onLoad/t are read through refs so their identities never recreate the
    // native webview. retryKey forces a fresh instance after a creation failure.
  }, [allowed, label, retryKey, url, dedupBrand]);

  const retry = (): void => {
    setErrorText(null);
    setPhase('preparing');
    setRetryKey((value) => value + 1);
  };

  if (!allowed) {
    return (
      <div
        data-web-renderer="invalid"
        style={{
          width: '100%', height: '100%', minHeight: 240,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: 24, textAlign: 'center',
          color: 'var(--pt-danger)', background: 'var(--pt-dangerSubtle)',
          borderRadius: 12,
        }}
      >
        {errorText ?? t('applet.runtime.webSpa.invalidUrl')}
      </div>
    );
  }

  if (!tauri) {
    return (
      <div ref={containerRef} style={{ width: '100%', height: '100%', minHeight: 0, overflow: 'hidden' }}>
        <iframe
          data-web-renderer="iframe"
          src={url}
          title={label ?? 'web-spa'}
          style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-web-renderer={label ?? 'child'}
      style={{ width: '100%', height: '100%', minHeight: 0, position: 'relative', overflow: 'hidden' }}
    >
      {phase !== 'ready' && (
        <div
          style={{
            position: 'absolute', inset: 0, zIndex: 2,
            display: 'flex', flexDirection: 'column', gap: 12,
            alignItems: 'center', justifyContent: 'center',
            background: 'var(--pt-surface)',
          }}
        >
          {phase === 'error' ? (
            <>
              <span style={{ color: 'var(--pt-danger)', fontSize: 13 }}>
                {errorText ?? t('applet.runtime.webSpa.createFailed')}
              </span>
              <Button actionId="web-renderer.retry" density="compact" leading={<RefreshCw size={14} />} onActivate={retry}>
                {t('applet.runtime.retry')}
              </Button>
            </>
          ) : (
            <Spin size="large" />
          )}
        </div>
      )}
    </div>
  );
}

export default WebRenderer;
