import AppletManager from './AppletManager';
import { getDesktopAppletKernel } from './kernel/desktopKernel';

/** Read the original runtime owners without exposing capability sessions. */
export async function observeAppletLifecycle(appletId: string) {
  const instance = getDesktopAppletKernel().registry.get(`applet:${appletId}`);
  const manager = AppletManager.getInstance();
  const session = manager.getSessionId(appletId);
  const host = document.querySelector<HTMLElement>(`lynx-host[applet-id="${appletId}"]`);
  const fingerprint = session
    ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(session))))
      .map((byte) => byte.toString(16).padStart(2, '0')).join('')
    : null;
  return {
    appletId,
    state: instance?.state ?? null,
    loaded: manager.getLoadedApplets().includes(appletId),
    sessionFingerprint: fingerprint,
    hostPresent: Boolean(host?.isConnected),
    hostVisible: Boolean(host?.isConnected && host.getClientRects().length && getComputedStyle(host).display !== 'none'),
    rendered: Boolean(host?.querySelector('lynx-view')),
  };
}
