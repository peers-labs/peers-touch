import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type CSSProperties, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { getUITokens, tokenVariables, type UITokens } from '@peers-touch/ui-tokens';
import type { ThemeMode } from '@peers-touch/ui-contracts';
import { FeedbackHost, type FeedbackChannel } from './application-feedback';
import { InputFocusContext, restoreNavigationFocus, type InputFocusPolicy } from './focus';
import './styles.css';

interface OverlayRegistration { id: string; modal: boolean }
interface OverlayHostPort {
  element: HTMLDivElement | null;
  register: (entry: OverlayRegistration) => () => void;
  isTop: (id: string) => boolean;
  restoreFocus: (target: HTMLElement | (() => HTMLElement | null)) => void;
  focusOrigin: () => HTMLElement | null;
}
const ThemeContext = createContext<UITokens>(getUITokens('light'));
export const OverlayContext = createContext<OverlayHostPort | null>(null);

export interface UIProviderProps {
  children: ReactNode;
  theme?: ThemeMode;
  className?: string;
  style?: CSSProperties;
  feedback?: FeedbackChannel;
  /** Explicit input activation is required before a software keyboard may open. */
  inputFocus?: InputFocusPolicy;
  /**
   * Optional element that hosts overlay portals (menus/dialogs/tooltips).
   * Defaults to the inline `.pt-overlay-host` inside the provider. Supply
   * `document.body` for surfaces embedded inside a transformed/low-z stacking
   * context so overlays escape ancestor clipping and stacking traps. The host
   * receives the same theme custom properties, so portaled overlays keep the
   * provider's tokens.
   */
  overlayContainer?: HTMLElement | null;
}
export function UIProvider({ children, theme = 'system', className = '', style, feedback, inputFocus = 'automatic', overlayContainer }: UIProviderProps) {
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const change = () => setSystemDark(media.matches);
    media.addEventListener('change', change);
    change();
    return () => media.removeEventListener('change', change);
  }, []);
  const mode = theme === 'system' ? systemDark ? 'dark' : 'light' : theme;
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const entries = useRef<OverlayRegistration[]>([]);
  const lastTrigger = useRef<HTMLElement | null>(null);
  const focusFrames = useRef(new Map<number, Window>());
  const [hasModal, setHasModal] = useState(false);
  const register = useCallback((entry: OverlayRegistration) => {
    for (const [frame, win] of focusFrames.current) win.cancelAnimationFrame(frame);
    focusFrames.current.clear();
    entries.current = [...entries.current.filter(e => e.id !== entry.id), entry];
    setHasModal(entries.current.some(e => e.modal));
    return () => {
      entries.current = entries.current.filter(e => e.id !== entry.id);
      setHasModal(entries.current.some(e => e.modal));
    };
  }, []);
  const isTop = useCallback((id: string) => entries.current[entries.current.length-1]?.id === id, []);
  const focusOrigin = useCallback(() => lastTrigger.current?.isConnected ? lastTrigger.current : null, []);
  const restoreFocus = useCallback((target: HTMLElement | (() => HTMLElement | null)) => {
    const immediate = typeof target === 'function' ? null : target;
    const win = immediate?.ownerDocument.defaultView ?? element?.ownerDocument.defaultView;
    if (!win) return;
    // A successor overlay cancels the scheduled focus frame on registration.
    // Retain the source immediately so it inherits the surviving trigger,
    // rather than the menu item that is about to unmount.
    if (immediate?.isConnected) lastTrigger.current = immediate;
    const frame = win.requestAnimationFrame(() => {
      focusFrames.current.delete(frame);
      const destination = typeof target === 'function' ? target() : target;
      if (destination?.isConnected) lastTrigger.current = destination;
      restoreNavigationFocus(destination);
    });
    focusFrames.current.set(frame, win);
  }, [element]);
  useEffect(() => () => {
    for (const [frame, win] of focusFrames.current) win.cancelAnimationFrame(frame);
    focusFrames.current.clear();
  }, []);
  const host = useMemo(() => ({ element, register, isTop, restoreFocus, focusOrigin }), [element, register, isTop, restoreFocus, focusOrigin]);
  const tokens = useMemo(() => getUITokens(mode), [mode]);
  // Custom properties passed via `style` (e.g. scoped theme overrides) must
  // also reach a portaled host, which is no longer a DOM descendant of `.pt-ui`.
  const hostStyle = useMemo<CSSProperties>(() => {
    const customVars = Object.fromEntries(
      Object.entries(style ?? {}).filter(([key]) => key.startsWith('--')),
    );
    return { ...tokenVariables(mode), ...customVars } as CSSProperties;
  }, [mode, style]);
  const overlayHost = (
    <div className="pt-overlay-host" ref={setElement} style={hostStyle} />
  );
  return (
    <ThemeContext.Provider value={tokens}>
      <InputFocusContext.Provider value={inputFocus}>
      <OverlayContext.Provider value={host}>
        <div className={`pt-ui ${className}`} data-pt-theme={mode} data-pt-input-focus={inputFocus}
          onClickCapture={event => {
            const target = event.target as Element;
            const trigger = target.closest<HTMLElement>('button,a[href],input,textarea,select,[tabindex]');
            if (trigger) lastTrigger.current = trigger;
          }}
          style={{ ...tokenVariables(mode), colorScheme: mode, ...style } as CSSProperties}>
          <div className="pt-ui-content" inert={hasModal || undefined}>{children}</div>
          {overlayContainer ? createPortal(overlayHost, overlayContainer) : overlayHost}
          {feedback && <FeedbackHost channel={feedback}/>}
        </div>
      </OverlayContext.Provider>
      </InputFocusContext.Provider>
    </ThemeContext.Provider>
  );
}
export function useUITokens(): UITokens { return useContext(ThemeContext); }
export function useOverlayHost(): OverlayHostPort {
  const host = useContext(OverlayContext);
  if (!host) throw new Error('An overlay must be inside UIProvider.');
  return host;
}
