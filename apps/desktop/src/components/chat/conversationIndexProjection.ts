
import type { ConversationIndexItem } from '@peers-touch/ui-composite';
import type { ChatMessage } from '../../store/chat';

/** Only submitted user messages define destinations; tool events never add tasks. */
export function projectConversationIndex(
  messages: readonly ChatMessage[], attachmentLabel: string,
): ConversationIndexItem[] {
  const entries: ConversationIndexItem[] = [];
  const byTurn = new Map<string, ConversationIndexItem>();
  let preceding: ConversationIndexItem | undefined;
  for (const message of messages) {
    if (message.role === 'user') {
      const label = message.content.slice(0, 600).trim()
        || message.attachments?.map(attachment => attachment.filename).join(', ')
        || attachmentLabel;
      preceding = { id: message.id, label: label.slice(0, 600) };
      entries.push(preceding);
      if (message.turnId) byTurn.set(message.turnId, preceding);
    } else if (message.role === 'assistant') {
      const entry = message.turnId ? byTurn.get(message.turnId) : preceding;
      const text = message.content.slice(0, 300).trim();
      if (entry && text) entry.description = text;
    }
  }
  return entries;
}
