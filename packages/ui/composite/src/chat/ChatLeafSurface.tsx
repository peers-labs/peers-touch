import type { CSSProperties, ReactNode, Ref } from 'react';
import './chat-leaf.css';

/** The assembly owns allocation and motion; the host owns the current task. */
export interface ChatLeafSurfaceProps {
  width: number;
  offset: number;
  visible: boolean;
  interactive: boolean;
  docked?: boolean;
  kind?: 'detail' | 'thread';
  elementRef?: Ref<HTMLDivElement>;
  content: ReactNode;
}

/** One envelope for the admitted detail/thread content in either host. */
export function ChatLeafSurface({
  width, offset, visible, interactive, docked = false, kind, elementRef, content,
}: ChatLeafSurfaceProps) {
  return (
    <div ref={elementRef} className="ptc-chat-leaf" data-drawer-leaf
      data-visible={visible} data-leaf-kind={kind}
      data-docked={docked}
      inert={!interactive} aria-hidden={!interactive}
      style={{
        '--pt-chat-leaf-width': `${width}px`,
        '--pt-chat-leaf-offset': `${offset}px`,
      } as CSSProperties}>
      {content}
    </div>
  );
}
