import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { log } from '../../../../utils/logger';

/**
 * Slice-0 spike slot for D11.
 *
 * Measures the Browser viewport rectangle and drives the Rust macOS spike that
 * hosts a real WKWebView child over this slot. The native view renders and
 * handles interaction directly; this div only owns geometry reporting and
 * lifecycle. Removed/replaced by the real EmbeddedViewport + debug bridge.
 */
const SPIKE_URL = 'https://www.baidu.com';

export function EmbeddedSpikeSlot() {
  const slotRef = useRef<HTMLDivElement>(null);
  const openedRef = useRef(false);

  useEffect(() => {
    const element = slotRef.current;
    if (!element) return undefined;

    let raf = 0;
    const rect = () => element.getBoundingClientRect();

    const reportBounds = () => {
      const r = rect();
      void invoke('embedded_spike_set_bounds', {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
      }).catch((error: unknown) => {
        log.error('embedded-browser', 'spike bounds update failed', {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    };

    const open = () => {
      const r = rect();
      void invoke('embedded_spike_open', {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        url: SPIKE_URL,
      })
        .then(() => reportBounds())
        .catch((error: unknown) => {
          log.error('embedded-browser', 'spike open failed', {
            error: error instanceof Error ? error.message : String(error),
          });
        });
    };

    if (!openedRef.current) {
      openedRef.current = true;
      open();
    }

    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(reportBounds);
    });
    observer.observe(element);
    window.addEventListener('resize', reportBounds);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', reportBounds);
      cancelAnimationFrame(raf);
      void invoke('embedded_spike_close').catch(() => undefined);
    };
  }, []);

  return (
    <div
      ref={slotRef}
      data-pt-embedded-spike-slot="macos-wkwebview"
      style={{ flex: 1, minHeight: 0, position: 'relative', background: '#ffffff' }}
    />
  );
}
