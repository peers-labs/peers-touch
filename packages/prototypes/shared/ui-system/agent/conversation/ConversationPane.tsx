import { Alert, Button, Empty, Flex, IconButton, ScrollArea, Text } from '@peers-touch/ui';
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
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ThreadPreview } from './ThreadPreview';
import { WorkbenchRail } from '../workbench/WorkbenchRail';
import { WORKBENCH_TOOLS } from '../workbench/workbench-data';
import type { WorkbenchState } from '../workbench/useWorkbench';

/**
 * Reading anchor as a fraction of the scroll viewport height. Mirrors the
 * production chat spy: the active request is the newest prompt whose top has
 * reached the mid-reading line. Assistant replies are far taller than prompt
 * rows, so a top anchor would stay one turn behind.
 */
const READING_ANCHOR_RATIO = 0.5;
/** Tight end snap so a short final prompt stays active at the true tail. */
const BOTTOM_SPY_SNAP_PX = 24;
/** Clearance above a navigated prompt when aligning it to the reading start. */
const REQUEST_NAV_TOP_GAP_PX = 16;
/** Pointer distance from the scrollbar edge treated as a scrollbar drag. */
const SCROLLBAR_GUTTER_PX = 16;

/** Conversation projection: session lifetime and serial execution belong to AgentFeature. */
export function ConversationPane({ topicId, topicTitle, agentId, controller, extensions, onExtensionsChange, onManageExtensions, onOpenLocation, onOpenUrl, catalog, workbench, taskStreamSlot }: {
  topicId: string | null;
  topicTitle: string;
  agentId: string;
  controller: ConversationController;
  extensions: readonly ExtensionRecord[];
  onExtensionsChange: (items: ExtensionRecord[]) => void;
  onManageExtensions: () => void;
  catalog: AiCatalog;
  onOpenLocation?: (path: string) => void;
  onOpenUrl?: (url: string) => void;
  workbench: WorkbenchState;
  /** Optional ledger-driven card projected at the end of the stream. */
  taskStreamSlot?: ReactNode;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const copy = prefs.locale === 'zh-CN' ? zhChat : enChat;
  const session = controller.session;
  const [showThread, setShowThread] = useState(false);
  const [search, setSearch] = useState({ topicId, open: false, query: '', activeId: null as string | null });
  // Scroll-synced piano rail: the active user turn is derived from the
  // transcript scroll position so the rail magnet follows reading position.
  const messageScrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollActiveId, setScrollActiveId] = useState<string | null>(null);
  // An explicit rail click is a stronger intent than the geometry spy: pin the
  // chosen request until the reader takes over with a real scroll gesture.
  // Otherwise the smooth glide keeps re-resolving to the adjacent tall turn
  // and the green current drifts off the dash the user actually selected.
  const [pinnedRequestId, setPinnedRequestId] = useState<string | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const userIdsRef = useRef<readonly string[]>([]);
  // Scope anchor lookup to THIS scroller. The portal can mount more than one
  // conversation surface at once (embedded + fullscreen/gallery); a global
  // getElementById would resolve the first, often hidden zero-size duplicate and
  // corrupt both the scroll spy and click navigation.
  const findRequestAnchor = useCallback((container: HTMLElement, id: string): HTMLElement | null =>
    container.querySelector<HTMLElement>(`[id="request-${id}"]`), []);
  const computeActiveFromScroll = useCallback((container: HTMLElement) => {
    const ids = userIdsRef.current;
    if (ids.length === 0) return;
    const focusLine = container.getBoundingClientRect().top + container.clientHeight * READING_ANCHOR_RATIO;
    const distanceFromEnd = container.scrollHeight - container.scrollTop - container.clientHeight;
    let current = ids[0];
    if (distanceFromEnd <= BOTTOM_SPY_SNAP_PX) {
      current = ids[ids.length - 1];
    } else {
      for (const id of ids) {
        const element = findRequestAnchor(container, id);
        if (element && element.getBoundingClientRect().top <= focusLine) current = id;
        else break;
      }
    }
    setScrollActiveId(previous => (previous === current ? previous : current));
  }, [findRequestAnchor]);
  useLayoutEffect(() => {
    setPinnedRequestId(null);
    const container = messageScrollRef.current;
    if (!container) return;
    container.scrollTop = 0;
    // Compute synchronously against the reset scroll position so the rail does
    // not paint the last-request fallback before the rAF correction lands.
    computeActiveFromScroll(container);
    const raf = requestAnimationFrame(() => computeActiveFromScroll(container));
    return () => cancelAnimationFrame(raf);
  }, [topicId, computeActiveFromScroll]);
  const messageCount = session?.messages.length ?? 0;
  useEffect(() => {
    const container = messageScrollRef.current;
    if (container) computeActiveFromScroll(container);
  }, [messageCount, computeActiveFromScroll]);
  if (search.topicId !== topicId) setSearch({ topicId, open: false, query: '', activeId: null });
  const needle = search.query.trim().toLocaleLowerCase();
  const results = needle ? (session?.messages ?? []).filter(message =>
    [message.content, ...(message.attachments?.map(item => item.name) ?? [])].join(' ').toLocaleLowerCase().includes(needle),
  ).map(message => ({ id: message.id, label: message.content || message.attachments?.map(item => item.name).join(', ') || '' })) : [];
  const shareReservedLabel = 'Share (coming soon)';
  const panelOpen = workbench?.panelOpen ?? false;
  // The floating rail is the collapsed launcher for the right work area. Once
  // the Workbench panel is open it replaces the rail; rendering both would
  // duplicate navigation and leave two adjacent right chrome strips. This
  // mirrors the production contract `toolRailVisible = !workbenchPanelOpen`.
  const railVisible = !panelOpen;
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
      const scroller = messageScrollRef.current;
      const anchor = scroller ? findRequestAnchor(scroller, id) : null;
      anchor?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }}
    searchLabel={t('agent.conversation.search')} placeholder={t('agent.conversation.searchPlaceholder')}
    resultsLabel={t('agent.conversation.searchResults')} emptyLabel={t('agent.conversation.searchEmpty')}
    closeLabel={t('agent.common.cancel')} />;
  if (!topicId || !session) return (
    <Flex className="pa-conversation-pane" direction="column">
      {railVisible ? rail : null}
      {controller.storageUnavailable && <Alert tone="warning" title={t('agent.wb.branches.storageUnavailable')} />}
      <Flex direction="row" align="center" gap={8} className="pa-conversation__header">
        <Text strong truncate className="pa-conversation__title" data-pt-conversation-title>{topicTitle}</Text>
        <Button className="pa-conversation__examples" actionId="agent.outputs.examples" emphasis="quiet" density="compact"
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
  userIdsRef.current = requestMessages.map(message => message.id);
  const handleMessageScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const container = event.currentTarget;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      computeActiveFromScroll(container);
    });
  };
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
  const railActiveId = pinnedRequestId ?? scrollActiveId ?? activeRequestId;
  // Forward targets stay within the same agent; the dialog also offers "new topic".
  const forwardTargets = controller.topics
    .filter(topic => topic.agentId === agentId && topic.id !== topicId)
    .map(topic => ({ id: topic.id, title: topic.title }));
  const releaseRequestPin = () => setPinnedRequestId(null);
  // Align the selected prompt to the reading start of the REAL scroll element.
  // Scrolling the ref'd viewport (instead of viewport-wide scrollIntoView) keeps
  // the embedded portal/outer page from moving and lands on the chosen turn.
  const scrollRequestToStart = (id: string) => {
    const scroller = messageScrollRef.current;
    const anchor = scroller ? findRequestAnchor(scroller, id) : null;
    if (!scroller || !anchor) return;
    const scrollerTop = scroller.getBoundingClientRect().top;
    const anchorTop = anchor.getBoundingClientRect().top;
    const desired = scroller.scrollTop + (anchorTop - scrollerTop) - REQUEST_NAV_TOP_GAP_PX;
    const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    scroller.scrollTo({ top: Math.min(maxScrollTop, Math.max(0, desired)), behavior: 'smooth' });
  };
  const handleNavigateRequest = (id: string) => {
    setPinnedRequestId(id);
    scrollRequestToStart(id);
  };
  const handleRailWheelScroll = (deltaY: number) => {
    // Scrubbing from the rail is a reader gesture: release the pin so the spy
    // takes over as the transcript moves.
    setPinnedRequestId(null);
    messageScrollRef.current?.scrollBy({ top: deltaY });
  };
  // Scrollbar drags arrive as pointer-down in the gutter without a wheel event;
  // treat that as reader ownership too.
  const handleScrollerPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const node = event.currentTarget;
    const rect = node.getBoundingClientRect();
    const inScrollbarGutter = node.scrollHeight > node.clientHeight
      && event.clientX >= rect.right - SCROLLBAR_GUTTER_PX;
    if (inScrollbarGutter) setPinnedRequestId(null);
  };
  return (
    <Flex className="pa-conversation-pane" direction="column">
      {controller.storageUnavailable && <Alert tone="warning" title={t('agent.wb.branches.storageUnavailable')} />}
      <Flex direction="row" align="center" gap={8} className="pa-conversation__header">
        <Text strong truncate className="pa-conversation__title" data-pt-conversation-title>{topicTitle}</Text>
        <Button className="pa-conversation__examples" actionId="agent.outputs.examples" emphasis="quiet" density="compact"
          label="查看执行与产出示例" onActivate={controller.openOutputExamples} />
        {topicId.startsWith('topic-output-examples-') && <span>原型模拟</span>}
      </Flex>
      <Flex direction="row" align="stretch"
        className={`pa-conversation-reading${railVisible ? '' : ' is-rail-hidden'}`}>
      {railVisible && (
        <ScrollArea className="pa-conversation-tool-lane" scrollbarVisibility="activity"
          aria-label={t('agent.workbench.title')}>
          {rail}
        </ScrollArea>
      )}
      <RequestIndex
        key={topicId}
        variant="piano"
        items={requestItems}
        activeId={railActiveId}
        label="请求导航"
        listLabel="请求列表"
        placement="right"
        onNavigate={handleNavigateRequest}
        onWheelScroll={handleRailWheelScroll}
      />
      <ScrollArea ref={messageScrollRef} className="pa-message-list" scrollbarVisibility="activity"
        aria-label={topicTitle} onScroll={handleMessageScroll}
        onWheel={releaseRequestPin} onTouchMove={releaseRequestPin} onKeyDown={releaseRequestPin}
        onPointerDown={handleScrollerPointerDown}>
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
                controller.answerClarification(message.id, toolId, answer)}
              onOpenThread={() => setShowThread(true)}
              forwardTargets={forwardTargets}
              onForwardMessage={(messageId, targetTopicId) => controller.forwardMessage(messageId, targetTopicId)} /></div>
          ))}
          {taskStreamSlot}
        </div>
      </ScrollArea>
      </Flex>
      <div className="pa-composer-area">
        {session.directions?.map(direction => {
          const status = direction.status === 'pending' && session.running?.id !== direction.turnId ? 'unapplied' : direction.status;
          const statusLabel = copy[status === 'applied' ? 'chat.input.resource.directionApplied'
            : status === 'pending' ? 'chat.input.resource.directionPending'
            : status === 'withdrawn' ? 'chat.input.resource.directionUnapplied' : 'chat.input.resource.directionUnapplied'];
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
          resourceTargets={controller.resourceTargets} resourceTarget={controller.selectResourceTarget}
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
