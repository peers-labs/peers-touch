/**
 * Framework-level injected applet runtime for the prototype desktop shell.
 *
 * Mounts the official peers.dashboard Lynx bundle with the mock host bridge.
 * It paints edge-to-edge inside the canonical market AppRunView stage: no
 * border, card, or second header (the shell SubBar owns back/identity).
 */
import { useEffect, useRef, useState } from 'react';
import { createAppletHostBridge, type AppletHostBridge, type LynxViewLike } from './applet-host-bridge';
import { installLynxWebFlexShimWhenReady } from '../../../shared/lynx-web-flex-shim';

// The portal installs @lynx-js/web-core; keep the import dynamic so the
// standalone plugin-market feature build never resolves this package.
type LynxViewElement = HTMLElement & LynxViewLike;

export interface AppletRuntimeProps {
  appletId?: string;
}

export default function DashboardAppletRuntime({ appletId = 'peers.dashboard' }: AppletRuntimeProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const bridgeRef = useRef<AppletHostBridge | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let element: LynxViewElement | null = null;

    (async () => {
      try {
        await import('@lynx-js/web-core/client');
        await customElements.whenDefined('lynx-view');
        // Give the custom element upgrade a tick before assigning props.
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (cancelled || !hostRef.current) return;

        const bridge = await createAppletHostBridge(appletId);
        if (cancelled) {
          bridge.dispose();
          return;
        }
        bridgeRef.current = bridge;

        element = document.createElement('lynx-view') as LynxViewElement;
        element.style.width = '100%';
        element.style.height = '100%';
        element.style.display = 'block';
        hostRef.current.appendChild(element);
        installLynxWebFlexShimWhenReady(element);
        bridge.attach(element);
        window.setTimeout(() => installLynxWebFlexShimWhenReady(element), 500);
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      }
    })();

    return () => {
      cancelled = true;
      bridgeRef.current?.dispose();
      bridgeRef.current = null;
      if (element?.parentElement) element.parentElement.removeChild(element);
    };
  }, [appletId]);

  return (
    <div
      ref={hostRef}
      data-applet-runtime-mount={appletId}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: 0,
        background: 'var(--pt-catalog, #f4f5f4)',
        overflow: 'hidden',
      }}
    >
      {error ? (
        <div role="alert" style={{ padding: 24, color: '#b42318', font: '13px/1.6 sans-serif' }}>
          Applet runtime failed to load: {error}
        </div>
      ) : null}
    </div>
  );
}
