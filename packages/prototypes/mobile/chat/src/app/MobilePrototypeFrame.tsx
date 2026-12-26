import { RetainedOverlayFrame } from '@peers-touch/ui';
import type { ReactNode } from 'react';

export function MobilePrototypeFrame({ visible, children }: { visible: boolean; children: ReactNode }) {
  return <RetainedOverlayFrame visible={visible} children={children} />;
}
