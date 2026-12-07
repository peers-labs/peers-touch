import { useEffect, useRef, useState, type ReactNode } from 'react';
import './workbench-layout.css';

export interface WorkbenchGeometry {
  size: number;
  minimum: number;
  maximum: number;
  fullyCovering: boolean;
  split: boolean;
}

// Reading chrome (index, insets and floating tools) must leave room for content.
export const WORKBENCH_READING_MINIMUM = 520;

/** Both hosts use the same card insets, reading floor and resize budget. */
export function resolveWorkbenchGeometry(preferredWidth: number, availableWidth: number): WorkbenchGeometry {
  const inner = Math.max(0, availableWidth - 16);
  const split = inner >= WORKBENCH_READING_MINIMUM + 8 + 260;
  const maximum = split ? inner - WORKBENCH_READING_MINIMUM - 8 : inner;
  const minimum = split ? Math.min(260, maximum) : maximum;
  const size = split ? Math.min(maximum, Math.max(minimum, preferredWidth)) : maximum;
  return { size, minimum, maximum, split, fullyCovering: !split && maximum > 0 && size >= maximum };
}

export interface WorkbenchLayoutProps {
  children: ReactNode;
  panel?: (geometry: WorkbenchGeometry) => ReactNode;
  preferredWidth: number;
}

/** Presentation only; tools, drafts and selected files remain host-owned. */
export function WorkbenchLayout({ children, panel, preferredWidth }: WorkbenchLayoutProps) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    setWidth(element.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.borderBoxSize[0]?.inlineSize ?? element.clientWidth);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const geometry = resolveWorkbenchGeometry(preferredWidth, width);
  return <div ref={root} className="pt-workbench-layout" data-workbench-layout={panel ? geometry.split ? 'split' : 'overlay' : 'closed'}>
    <div className="pt-workbench-reading" inert={Boolean(panel && geometry.fullyCovering) || undefined}
      aria-hidden={Boolean(panel && geometry.fullyCovering) || undefined}>
      {children}
    </div>
    {panel && geometry.maximum > 0 && <div className="pt-workbench-frame" style={{ width: geometry.size }}>
      {panel(geometry)}
    </div>}
  </div>;
}
