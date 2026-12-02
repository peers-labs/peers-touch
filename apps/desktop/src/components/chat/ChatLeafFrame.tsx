import { ChatLeafSurface, type ChatLeafSurfaceProps } from '@peers-touch/ui-composite/chat';

export function ChatLeafFrame({
  width, offset, visible, interactive, kind, elementRef, content,
}: ChatLeafSurfaceProps) {
  return <ChatLeafSurface width={width} offset={offset} visible={visible}
    interactive={interactive} kind={kind} elementRef={elementRef} content={content} />;
}
