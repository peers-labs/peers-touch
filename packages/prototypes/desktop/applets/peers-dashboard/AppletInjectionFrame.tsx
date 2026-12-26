import { useEffect, useRef } from 'react';

/**
 * Desktop-shell mount point for the standard applet injection surface.
 *
 * The actual Lynx runtime and mock bridge live in the portal-served
 * `applet-inject.html` route; this frame is the in-shell handle used when the
 * desktop host routes an applet surface. The portal gallery hides `kind:
 * 'applet'` manifests (desktop keeps a single visible shell entry), so the
 * standalone injection route is the direct preview target today.
 */
export default function AppletInjectionFrame({ appletId = 'peers.dashboard' }: { appletId?: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.src = `/applet-inject.html?id=${encodeURIComponent(appletId)}`;
  }, [appletId]);
  return (
    <iframe
      ref={ref}
      title={`${appletId} applet injection`}
      style={{ width: '100%', height: '100%', border: 0, background: '#f4f5f4' }}
    />
  );
}
