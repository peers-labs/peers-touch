import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { BrowserFrameView } from '../../../../store/browserSessions';
import { CdpBrowserViewport } from './CdpBrowserViewport';
import { observeNativeViewport } from './nativeViewportGeometry';
import { log } from '../../../../utils/logger';

interface BrowserViewportProps {
  sessionId: string;
  tabId: string;
  engine: string;
  frame: BrowserFrameView | null;
  onError: (message: string) => void;
}

/** The engine belongs to the worker session; geometry never creates a page. */
export function BrowserViewport(props: BrowserViewportProps) {
  return props.engine === 'webkit/embedded'
    ? <NativeViewport {...props} />
    : <CdpBrowserViewport sessionId={props.sessionId} tabId={props.tabId} frame={props.frame} />;
}

function NativeViewport({ sessionId, tabId, onError }: BrowserViewportProps) {
  const slot = useRef<HTMLDivElement>(null);
  const error = useRef(onError);
  error.current = onError;
  useEffect(() => {
    if (!slot.current) return;
    return observeNativeViewport(slot.current, { sessionId, tabId }, {
      bounds: input => invoke('embedded_browser_set_bounds', { input }),
      detach: input => invoke('embedded_browser_detach', { input }),
      error: message => error.current(message),
      cleanupError: (input, message) => log.warn('Browser', 'native viewport cleanup failed', { ...input, message }),
    });
  }, [sessionId, tabId]);
  return <div ref={slot} data-pt-browser-native-viewport style={{ width: '100%', height: '100%' }} />;
}
