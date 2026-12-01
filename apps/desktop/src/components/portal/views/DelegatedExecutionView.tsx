import { useMemo } from 'react';
import { Alert, Button, CodeBlock } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import { usePortalStore } from '../../../store/portal';
import { cachedMessageToChatMessage, foldToolMessages } from '../../../store/chat';
import { toCachedMessage } from '../../../storage/desktopAgentChatCache';
import { ToolDetailView } from './ToolDetailView';

/** Read-only child history. The parent Topic, drafts and execution stay selected. */
export function DelegatedExecutionView() {
  const { t } = useTranslation('chat');
  const execution = usePortalStore((state) => state.delegatedExecution);
  const view = usePortalStore((state) => state.activeView);
  const messages = useMemo(() => foldToolMessages((execution?.messages ?? [])
    .filter((message) => message.role !== 'system'
      && (!execution?.result.childTurnId || message.turn_id === execution.result.childTurnId))
    .map((message) => cachedMessageToChatMessage(toCachedMessage(message)))), [execution]);
  if (view?.type !== 'delegatedExecution') return null;
  const turnIds = [...new Set((execution?.messages ?? []).map((message) => message.turn_id).filter(Boolean))];
  return <div className="sc-tool-stack" data-pt-agent-delegated-execution={execution?.result.childConversationId}>
    <Button actionId="delegation.return" label={t('chat.message.delegation.return')} density="compact"
      onActivate={() => usePortalStore.getState().goBack()} />
    <strong>{execution?.result.taskDescription}</strong>
    {execution?.error && <Alert tone="danger" title={t(execution.error)} />}
    {execution?.loading && <span role="status">{t('chat.message.delegation.loading')}</span>}
    {!execution?.loading && <Button actionId="delegation.refresh" label={t('chat.message.turnDetails.retry')}
      density="compact" onActivate={() => void usePortalStore.getState().loadDelegatedExecution()} />}
    {messages.map((message) => <div className="sc-tool-stack" key={message.id} data-pt-agent-child-message={message.id}
      data-pt-agent-child-content-message={message.content ? message.contentMessageId ?? message.id : undefined}>
      <strong>{t(message.role === 'user' ? 'chat.message.delegation.input' : 'chat.message.delegation.output')}</strong>
      {message.content && <CodeBlock code={message.content} />}
      {message.toolCalls?.map((tool) => <ToolDetailView key={tool.id} toolCall={tool} />)}
    </div>)}
    {!execution?.loading && messages.length === 0 && <span>{t('chat.message.delegation.empty')}</span>}
    {turnIds.map((turnId) => <Button key={turnId} actionId={`delegation.details.${turnId}`}
      label={t('chat.message.delegation.details')} density="compact"
      data-pt-agent-child-turn-details={turnId}
      onActivate={() => usePortalStore.getState().openTurnDetails(view.messageId, turnId!)} />)}
    {execution?.hasMore && <Button actionId="delegation.more" label={t('chat.message.delegation.more')}
      density="compact" availability={execution.loading ? { kind: 'disabled', reason: t('chat.message.delegation.loading') } : undefined}
      onActivate={() => void usePortalStore.getState().loadDelegatedExecution(true)} />}
  </div>;
}
