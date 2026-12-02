import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useChatStore } from '../../../store/chat';
import { MessageBubble } from '../../MessageBubble';
import { api, type AgentMessage } from '../../../services/desktop_api';
import { log } from '../../../utils/logger';
import type { ChatMessage } from '../../../store/chat';
import { ThreadPresentation } from './ThreadPresentation';

interface ThreadViewProps {
  sessionKey: string;
  sourceMessageId: string;
}

// Maps a Station-durable AgentMessage into the local ChatMessage render shape.
function toChatMessage(m: AgentMessage): ChatMessage {
  return {
    id: m.message_id,
    role: m.role as ChatMessage['role'],
    content: m.content,
    timestamp: new Date(m.created_at).getTime(),
    model: m.model_name,
  };
}

export function ThreadView({ sessionKey, sourceMessageId }: ThreadViewProps) {
  const { t, i18n } = useTranslation(['chat', 'agent']);
  const messages = useChatStore((s) => s.messages);
  const sourceKey = `${sessionKey}:${sourceMessageId}`;
  const [threadMessages, setThreadMessages] = useState<{ sourceKey: string; messages: ChatMessage[] } | null>(null);

  // Resolve the durable Station Thread for this source message: reuse an
  // existing thread forked from it, else create one. Then load its messages.
  useEffect(() => {
    let cancelled = false;
    const conversationId = sessionKey;
    if (!conversationId || !sourceMessageId) return;
    (async () => {
      try {
        const threads = await api.listAgentThreads(conversationId);
        let thread = threads.find((th) => th.source_message_id === sourceMessageId);
        if (!thread) {
          thread = await api.createAgentThread({
            conversation_id: conversationId,
            source_message_id: sourceMessageId,
          });
        }
        const durable = await api.listAgentThreadMessages({ thread_id: thread.thread_id });
        if (!cancelled) setThreadMessages({ sourceKey, messages: durable.map(toChatMessage) });
      } catch (error) {
        // Durable thread unavailable (e.g. draft conversation not yet persisted).
        // Fall back to the local slice projection below.
        log.warn('chat', 'thread durable load failed, using local projection', { error });
        if (!cancelled) setThreadMessages(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionKey, sourceMessageId, sourceKey]);

  // Local slice projection — used until/unless durable thread messages load.
  const localSlice = useMemo(() => {
    const sourceIndex = messages.findIndex((m) => m.id === sourceMessageId);
    if (sourceIndex === -1) return messages;
    return messages.slice(sourceIndex);
  }, [messages, sourceMessageId]);

  const rendered = threadMessages?.sourceKey === sourceKey ? threadMessages.messages : localSlice;
  return <ThreadPresentation key={sourceKey} label={t('chat.thread.title')}
    navigationLabel={t('agent.chat.navigation.label')} attachmentLabel={t('agent.chat.navigation.attachment')}
    emptyLabel={t('chat.thread.empty')} locale={i18n.language || 'en'}
    messages={rendered.map(message => ({
      id: message.id, role: message.role, content: message.content, timestamp: message.timestamp,
      body: <MessageBubble message={message} />,
    }))} />;
}
