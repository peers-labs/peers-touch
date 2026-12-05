import { ThreadConversationSurface } from '@peers-touch/ui-composite';
import { makeTranslate, usePrefs } from '../../prefs';
import { MessageBubble } from './MessageBubble';
import type { ConversationMessage } from './types';

export function ThreadPreview({ messages, onOpenLocation, onOpenUrl }: {
  messages: readonly ConversationMessage[];
  onOpenLocation?: (path: string) => void;
  onOpenUrl?: (url: string) => void;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  return <ThreadConversationSurface label={t('agent.portal.thread')} navigationLabel={t('agent.request.navigation')}
    emptyLabel={t('agent.conversation.empty')} attachmentLabel={t('agent.context.reference')} locale={prefs.locale}
    messages={messages.map(message => ({
      id: message.id, role: message.role, content: message.content ?? '',
      timeLabel: message.timestamp,
      body: <MessageBubble message={message} onOpenLocation={onOpenLocation} onOpenUrl={onOpenUrl} />,
    }))} />;
}
