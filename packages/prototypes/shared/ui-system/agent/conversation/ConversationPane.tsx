import { Alert, Button, Empty, Flex, IconButton, ScrollArea } from '@peers-touch/ui';
import enChat from '../../../../../locales/en/chat.json';
import zhChat from '../../../../../locales/zh-CN/chat.json';
import { makeTranslate, usePrefs } from '../../prefs';
import type { AiCatalog } from '../../ai-catalog';
import type { ExtensionRecord } from '../profile/types';
import { Composer } from './Composer';
import { ComposerQueue } from './ComposerQueue';
import { MessageBubble } from './MessageBubble';
import type { AttachmentView } from './types';
import type { ConversationController } from './useConversations';
import { requestForResult } from './result-state';
import { RequestIndex } from './RequestIndex';
import { PianoRequestIndex } from './PianoRequestIndex';
import { useState } from 'react';
import { ThreadPreview } from './ThreadPreview';
import { WorkbenchRail } from '../workbench/WorkbenchRail';
import { WORKBENCH_TOOLS } from '../workbench/workbench-data';
import type { WorkbenchState } from '../workbench/useWorkbench';

/** Conversation projection: session lifetime and serial execution belong to AgentFeature. */
export function ConversationPane({ topicId, topicTitle, controller, extensions, onExtensionsChange, onManageExtensions, onOpenLocation, onOpenUrl, catalog, workbench }: {
  topicId: string | null;
  topicTitle: string;
  controller: ConversationController;
  extensions: readonly ExtensionRecord[];
  onExtensionsChange: (items: ExtensionRecord[]) => void;
  onManageExtensions: () => void;
  catalog: AiCatalog;
  onOpenLocation?: (path: string) => void;
  onOpenUrl?: (url: string) => void;
  workbench: WorkbenchState;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const copy = prefs.locale === 'zh-CN' ? zhChat : enChat;
  const session = controller.session;
  const [showThread, setShowThread] = useState(false);
  const [railMode, setRailMode] = useState<'piano' | 'classic'>('piano');
  const [search, setSearch] = useState({ topicId, open: false, query: '', activeId: null as string | null });
  if (search.topicId !== topicId) setSearch({ topicId, open: false, query: '', activeId: null });
  const needle = search.query.trim().toLocaleLowerCase();
  const results = needle ? (session?.messages ?? []).filter(message =>
    [message.content, ...(message.attachments?.map(item => item.name) ?? [])].join(' ').toLocaleLowerCase().includes(needle),
  ).map(message => ({ id: message.id, label: message.content || message.attachments?.map(item => item.name).join(', ') || '' })) : [];
  const shareReservedLabel = 'Share (coming soon)';
  const panelOpen = workbench?.panelOpen ?? false;
  const panelToggleLabel = panelOpen ? 'Collapse panel' : 'Expand panel';
  const topActions = (
    <>
      <span className="pt-conversation-tools-reserved" title={shareReservedLabel}>
        <IconButton actionId="wb.rail.share" iconId="share-2" iconSize={16}
          label={shareReservedLabel} emphasis="quiet" density="compact"
          availability={{ kind: 'disabled', reason: shareReservedLabel }}
          data-pt-workbench-rail-item="share" data-pt-wb-rail-item="share" />
      </span>
      <IconButton actionId="wb.rail.panel-toggle"
        iconId={panelOpen ? 'panel-right-close' : 'panel-right-open'} iconSize={16}
        label={panelToggleLabel} emphasis="quiet" density="compact"
        aria-pressed={panelOpen}
        onActivate={() => {
          if (!workbench) return;
          if (workbench.panelOpen) workbench.closePanel();
          else workbench.openPanel();
        }}
        data-pt-workbench-rail-item="panel-toggle" data-pt-wb-rail-item="panel-toggle" />
    </>
  );
  const rail = <WorkbenchRail label={t('agent.workbench.title')}
    topActions={topActions}
    tools={WORKBENCH_TOOLS.map(tool => ({ id: tool.id, iconId: tool.iconId, label: t(tool.labelKey) }))}
    onOpenTool={id => { const tool = WORKBENCH_TOOLS.find(item => item.id === id); if (tool) workbench.openTool(tool.id); }}
    searchOpen={search.open}
    onSearchOpenChange={open => setSearch({ topicId, open, query: open ? search.query : '', activeId: null })}
    query={search.query} onQueryChange={query => setSearch({ ...search, query, activeId: null })}
    results={results} activeId={search.activeId ?? results[0]?.id ?? null}
    onLocate={id => {
      setSearch({ ...search, activeId: id });
      document.getElementById(`request-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }}
    searchLabel={t('agent.conversation.search')} placeholder={t('agent.conversation.searchPlaceholder')}
    resultsLabel={t('agent.conversation.searchResults')} emptyLabel={t('agent.conversation.searchEmpty')}
    closeLabel={t('agent.common.cancel')} />;
  if (!topicId || !session) return (
    <Flex className="pa-conversation-pane" direction="column">
      {rail}
      {controller.storageUnavailable && <Alert tone="warning" title={t('agent.wb.branches.storageUnavailable')} />}
      <Flex direction="row" align="center" gap={8}>
        <Button actionId="agent.outputs.examples" emphasis="quiet" density="compact"
          label="查看执行与产出示例" onActivate={controller.openOutputExamples} />
      </Flex>
      <Empty className="pa-conversation__empty" description={t('agent.conversation.empty')} />
    </Flex>
  );
  if (showThread) return <Flex className="pa-conversation-pane" direction="column">
    <Button actionId="agent.thread.close" emphasis="quiet" density="compact"
      label={t('agent.portal.thread')} onActivate={() => setShowThread(false)} />
    <ThreadPreview key={topicId} messages={session.messages}
      onOpenLocation={onOpenLocation} onOpenUrl={onOpenUrl} />
  </Flex>;
  const artifacts: AttachmentView[] = session.messages.flatMap(message =>
    (message.parts ? message.parts.flatMap(part => part.kind === 'tool' ? [part.tool] : []) : message.tools ?? [])
      .filter(tool => tool.kind === 'file-write' && tool.status === 'completed' && tool.path)
      .map(tool => ({
        id: `artifact:${message.id}:${tool.id}`, name: tool.path!.split('/').pop()!,
        kind: 'file', sizeLabel: t('agent.context.reference'), source: 'artifact', path: tool.path,
      })));
  const requestMessages = (session.messages ?? []).filter(message => message.role === 'user');
  const requestItems = requestMessages.map((message) => {
    const nextAssistant = session.messages
      .slice(session.messages.indexOf(message) + 1)
      .find(candidate => candidate.role === 'assistant');
    return {
      id: message.id,
      label: message.content || '附件',
      description: nextAssistant?.content || '',
      timeLabel: '',
    };
  });
  const activeRequestId = requestMessages.at(-1)?.id ?? null;
  return (
    <Flex className="pa-conversation-pane" direction="column">
      {controller.storageUnavailable && <Alert tone="warning" title={t('agent.wb.branches.storageUnavailable')} />}
      <Flex direction="row" align="center" gap={8}>
        <Button actionId="agent.thread.preview" emphasis="quiet" density="compact"
          label={t('agent.portal.thread')} onActivate={() => setShowThread(true)} />
        <Button actionId="agent.outputs.examples" emphasis="quiet" density="compact"
          label="查看执行与产出示例" onActivate={controller.openOutputExamples} />
        <span className="pa-rail-mode-switch" role="group" aria-label="请求轨道样式">
          <Button actionId="agent.rail.mode.piano" density="compact"
            emphasis={railMode === 'piano' ? 'primary' : 'quiet'}
            label="钢琴磁吸" onActivate={() => setRailMode('piano')} />
          <Button actionId="agent.rail.mode.classic" density="compact"
            emphasis={railMode === 'classic' ? 'primary' : 'quiet'}
            label="经典圆点" onActivate={() => setRailMode('classic')} />
        </span>
        {topicId.startsWith('topic-output-examples-') && <span>原型模拟</span>}
      </Flex>
      <Flex direction="row" align="stretch" className="pa-conversation-reading">
      <ScrollArea className="pa-conversation-tool-lane" scrollbarVisibility="activity"
        aria-label={t('agent.workbench.title')}>
        {rail}
      </ScrollArea>
      {railMode === 'piano' ? (
        <PianoRequestIndex
          items={requestItems}
          activeId={activeRequestId}
          label="请求导航"
          placement="right"
          onNavigate={id => {
            document.getElementById(`request-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }}
        />
      ) : (
        <RequestIndex items={requestMessages.map(message => ({
          id: message.id, label: message.content || '附件',
        }))} activeId={activeRequestId}
          label="请求导航" listLabel="请求列表" placement="right" appearance="glass" onNavigate={id => {
            document.getElementById(`request-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }} />
      )}
      <ScrollArea className="pa-message-list" scrollbarVisibility="activity" aria-label={topicTitle}>
        <div className="pa-message-list__inner" aria-label={topicTitle}>
          {session.messages.map(message => (
            <div key={message.id} id={`request-${message.id}`} data-located={search.activeId === message.id || undefined}>
            <MessageBubble message={message}
              onFork={() => message.role === 'assistant' ? controller.forkResult(message.id) : controller.fork(message.id)}
              onRetry={requestForResult(session.messages, message.id) ? () => controller.retryResult(message.id) : undefined}
              retryUnavailable={controller.retryUnavailable(message.id)}
              onFeedback={value => controller.feedback(message.id, value)}
              onFollowUp={controller.followUp}
              onOpenLocation={onOpenLocation}
              onOpenUrl={onOpenUrl}
              onSourceFeedback={controller.stageSourceFeedback}
              onClarificationAnswered={(toolId, answer) =>
                controller.answerClarification(message.id, toolId, answer)} /></div>
          ))}
        </div>
      </ScrollArea>
      </Flex>
      <div className="pa-composer-area">
        {session.directions?.map(direction => {
          const status = direction.status === 'pending' && session.running?.id !== direction.turnId ? 'unapplied' : direction.status;
          const statusLabel = copy[status === 'applied' ? 'chat.input.resource.directionApplied'
            : status === 'pending' ? 'chat.input.resource.directionPending'
            : status === 'withdrawn' ? 'chat.input.resource.withdrawn' : 'chat.input.resource.directionUnapplied'];
          return <Flex key={direction.id} direction="row" align="center" gap={4} data-pt-resource-direction={status}>
            <span>{statusLabel}</span>
            <span>{direction.resources.map(item => item.name).join(' · ')}</span>
            {status === 'pending' && <Button actionId={`direction.withdraw.${direction.id}`} emphasis="quiet" density="compact"
              label={copy['chat.input.resource.withdraw']} onActivate={() => controller.withdrawDirection(direction.id)} />}
            {(status === 'unapplied' || status === 'withdrawn') && <Button actionId={`direction.reuse.${direction.id}`} emphasis="quiet" density="compact"
              label={copy['chat.input.resource.returnDraft']} onActivate={() => controller.reuseDirection(direction.id)} />}
          </Flex>;
        })}
        {session.paused && !session.queue.length && <Button actionId="agent.conversation.resume"
          emphasis="quiet" density="compact" label={t('agent.wb.branches.resume')}
          onActivate={() => controller.setPaused(false)} />}
        <ComposerQueue key={`queue:${topicId}`} queue={session.queue} paused={session.paused}
          editingId={session.queueEdit?.id} editingEmpty={!controller.draft?.text.trim()} onPauseChange={controller.setPaused}
          onEdit={controller.editQueued} onDelete={controller.deleteQueued}
          onRunNow={controller.runQueuedNow} onReorder={controller.reorderQueued} />
        <Composer key={topicId} draft={controller.draft!} streaming={!!session.running} paused={session.paused}
          catalog={catalog}
          executionSpaceId={session.executionSpaceId} onBindSpace={controller.bindSpace}
          resourceTargets={controller.resourceTargets} resourceTarget={controller.resourceTarget}
          onResourceTargetChange={controller.selectResourceTarget}
          directionEditing={!!session.directionEdit}
          directionUnavailable={!!session.directionEdit && (session.running?.id !== session.directionEdit.turnId
            || session.running?.boundary !== 'settled')}
          onCancelDirection={controller.cancelDirection}
          onExtensionsChange={onExtensionsChange} onManageExtensions={onManageExtensions}
          editingPosition={session.queueEdit ? session.queue.findIndex(item => item.id === session.queueEdit!.id) + 1 : undefined}
          onCancelEdit={controller.cancelQueueEdit}
          composerRef={controller.composerRef}
          extensions={extensions} artifacts={artifacts} onDraftChange={controller.changeDraft}
          recent={controller.topics.filter(topic =>
            topic.agentId === controller.topics.find(item => item.id === topicId)?.agentId)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8)
            .map(topic => ({ id: topic.id, label: topic.title, detail: new Date(topic.updatedAt).toLocaleDateString() }))}
          onPickRecent={controller.select}
          onSend={controller.send} onStop={controller.stop} />
      </div>
    </Flex>
  );
}
