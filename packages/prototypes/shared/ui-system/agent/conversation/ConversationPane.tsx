import { Alert, Button, Empty, Flex, ScrollArea } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import type { AiCatalog } from '../../ai-catalog';
import type { ExtensionRecord } from '../profile/types';
import { Composer } from './Composer';
import { ComposerQueue } from './ComposerQueue';
import { MessageBubble } from './MessageBubble';
import type { AttachmentView } from './types';
import type { ConversationController } from './useConversations';
import { requestForResult } from './result-state';

/** Conversation projection: session lifetime and serial execution belong to AgentFeature. */
export function ConversationPane({ topicId, topicTitle, controller, extensions, onOpenLocation, catalog }: {
  topicId: string | null;
  topicTitle: string;
  controller: ConversationController;
  extensions: readonly ExtensionRecord[];
  catalog: AiCatalog;
  onOpenLocation?: (path: string) => void;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const session = controller.session;
  if (!topicId || !session) return (
    <Flex className="pa-conversation-pane" direction="column">
      {controller.storageUnavailable && <Alert tone="warning" title={t('agent.wb.branches.storageUnavailable')} />}
      <Flex direction="row" align="center" gap={8}>
        <Button actionId="agent.outputs.examples" emphasis="quiet" density="compact"
          label="查看执行与产出示例" onActivate={controller.openOutputExamples} />
      </Flex>
      <Empty className="pa-conversation__empty" description={t('agent.conversation.empty')} />
    </Flex>
  );
  const artifacts: AttachmentView[] = session.messages.flatMap(message =>
    (message.parts ? message.parts.flatMap(part => part.kind === 'tool' ? [part.tool] : []) : message.tools ?? [])
      .filter(tool => tool.kind === 'file-write' && tool.status === 'completed' && tool.path)
      .map(tool => ({
        id: `artifact:${message.id}:${tool.id}`, name: tool.path!.split('/').pop()!,
        kind: 'file', sizeLabel: t('agent.context.reference'), source: 'artifact', path: tool.path,
      })));
  return (
    <Flex className="pa-conversation-pane" direction="column">
      {controller.storageUnavailable && <Alert tone="warning" title={t('agent.wb.branches.storageUnavailable')} />}
      <Flex direction="row" align="center" gap={8}>
        <Button actionId="agent.outputs.examples" emphasis="quiet" density="compact"
          label="查看执行与产出示例" onActivate={controller.openOutputExamples} />
        {topicId.startsWith('topic-output-examples-') && <span>原型模拟</span>}
      </Flex>
      <ScrollArea className="pa-message-list">
        <div className="pa-message-list__inner" aria-label={topicTitle}>
          {session.messages.map(message => (
            <MessageBubble key={message.id} message={message}
              onFork={() => message.role === 'assistant' ? controller.forkResult(message.id) : controller.fork(message.id)}
              onRetry={requestForResult(session.messages, message.id) ? () => controller.retryResult(message.id) : undefined}
              onFeedback={value => controller.feedback(message.id, value)}
              onFollowUp={controller.followUp}
              onOpenLocation={onOpenLocation}
              onSourceFeedback={controller.stageSourceFeedback}
              onClarificationAnswered={(toolId, answer) =>
                controller.answerClarification(message.id, toolId, answer)} />
          ))}
        </div>
      </ScrollArea>
      <div className="pa-composer-area">
        {session.paused && !session.queue.length && <Button actionId="agent.conversation.resume"
          emphasis="quiet" density="compact" label={t('agent.wb.branches.resume')}
          onActivate={() => controller.setPaused(false)} />}
        <ComposerQueue key={`queue:${topicId}`} queue={session.queue} paused={session.paused}
          editingId={session.queueEdit?.id} editingEmpty={!controller.draft?.text.trim()} onPauseChange={controller.setPaused}
          onEdit={controller.editQueued} onDelete={controller.deleteQueued}
          onRunNow={controller.runQueuedNow} onReorder={controller.reorderQueued} />
        <Composer key={topicId} draft={controller.draft!} streaming={!!session.running} paused={session.paused}
          catalog={catalog}
          editingPosition={session.queueEdit ? session.queue.findIndex(item => item.id === session.queueEdit!.id) + 1 : undefined}
          onCancelEdit={controller.cancelQueueEdit}
          composerRef={controller.composerRef}
          extensions={extensions} artifacts={artifacts} onDraftChange={controller.changeDraft}
          onSend={controller.send} onStop={controller.stop} />
      </div>
    </Flex>
  );
}
