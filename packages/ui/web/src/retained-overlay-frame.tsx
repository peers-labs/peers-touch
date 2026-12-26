import { Activity, createContext, useContext, useRef, type ReactNode } from 'react';

type FrameVisibility = () => boolean;

export const RetainedOverlayVisibility = createContext<FrameVisibility | null>(null);

/** Suspends a retained page and gives portaled overlays its inherited visibility. */
export function RetainedOverlayFrame({ visible, children }: { visible: boolean; children: ReactNode }) {
  const parentVisible = useContext(RetainedOverlayVisibility);
  const visibility = useRef({ visible, parentVisible });
  visibility.current = { visible, parentVisible };
  const isVisible = useRef<FrameVisibility>(() => {
    const frame = visibility.current;
    return frame.visible && (frame.parentVisible?.() ?? true);
  }).current;
  return <RetainedOverlayVisibility.Provider value={isVisible}>
    <Activity mode={visible ? 'visible' : 'hidden'}>{children}</Activity>
  </RetainedOverlayVisibility.Provider>;
}
