import { ThreadConversationSurface, type ThreadConversationSurfaceProps } from '@peers-touch/ui-composite';

export function ThreadPresentation({
  messages, label, navigationLabel, emptyLabel, attachmentLabel, locale,
}: ThreadConversationSurfaceProps) {
  return <ThreadConversationSurface messages={messages} label={label} navigationLabel={navigationLabel}
    emptyLabel={emptyLabel} attachmentLabel={attachmentLabel} locale={locale} />;
}
