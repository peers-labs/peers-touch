import { ChatLeafSurface, type ChatLeafSurfaceProps } from '@peers-touch/ui-composite/chat';

export function ChatLeafFrame({
  width, offset, visible, interactive, docked, kind, elementRef, content,
}: ChatLeafSurfaceProps) {
  return <ChatLeafSurface width={width} offset={offset} visible={visible}
    interactive={interactive} docked={docked} kind={kind} elementRef={elementRef} content={content} />;
}
