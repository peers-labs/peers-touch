import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  Button, Card, ComposerModelPicker, FieldFrame, FilePickButton, Icon, IconButton,
  Link, Markdown, Menu, MobileNavBar, Popover, ScrollArea, TextArea, TextField, TurnTranscript,
} from '@peers-touch/ui';
import type { CompositeTranslate } from '../i18n';
import type { MobileAgentAction, MobileAgentModel, MobileAgentTurn } from './mobile-agent.types';
import { MobileAgentLayers } from './MobileAgentLayers';
import { MobileAgentChangePreview } from './MobileAgentChangePreview';
import { MobileAgentPages } from './MobileAgentPages';
import { MobileAgentHome } from './MobileAgentHome';
import { MobileAgentQueue } from './MobileAgentQueue';
import { MobileAgentProcess } from './MobileAgentProcess';
import { mobileAgentPlacementLabel, mobileAgentReadOnlyReason } from './mobile-agent-continuation';
import { mobileAgentVisible } from './mobile-agent-access';
import { mobileAgentReadingAnchor, mobileAgentReadingOffset, mobileAgentReadingTarget } from './mobile-agent-reading';
import './mobile-agent.css';

export interface MobileAgentSurfaceProps {
  model: MobileAgentModel;
  dispatch: (action: MobileAgentAction) => void;
  onFilesPicked: (files: File[]) => void;
  onPickMaterial?: (capability: 'photo_library' | 'camera' | 'document') => void;
  t: CompositeTranslate;
}
export const activeWork = (turn: MobileAgentTurn) =>
  ['running', 'waiting-device', 'clarification', 'approval', 'stopping'].includes(turn.phase);
const unavailable = (reason: string) => reason ? { kind: 'disabled' as const, reason } : undefined;

function ModelPicker({ model, value, onSelect, t }: {
  model: MobileAgentModel; value: string; onSelect: (id: string) => void; t: CompositeTranslate;
}) {
  return <ComposerModelPicker choices={model.modelsAvailable ? model.choices : []} value={value}
    selected={model.choices.find(choice => choice.id === (value || model.defaultModel))}
    inherited={!value} onSelect={onSelect}
    labels={{ select: t('mobile.agent.ui.modelPicker.select'), search: t('mobile.agent.ui.modelPicker.search'), empty: t('mobile.agent.ui.modelPicker.empty'),
      inherit: t('mobile.agent.ui.modelPicker.inherit'), inheritedSelection: name => name }} />;
}

export function MobileAgentSurface({ model, dispatch, onFilesPicked, onPickMaterial, t }: MobileAgentSurfaceProps) {
  const ownAgents = model.agents.filter(item => mobileAgentVisible(item, model.actor.id));
  const agent = ownAgents.find(item => item.id === model.agentId);
  const topic = agent ? model.topics.find(item => item.id === model.topicId && item.agentId === agent.id) : undefined;
  const running = topic?.turns.find(turn => turn.id === topic.stopRequest?.turnId) ?? topic?.turns.find(activeWork);
  const stopping = !!topic?.stopRequest || running?.phase === 'stopping';
  const edit = topic?.queueEdit;
  const draft = edit?.draft.text ?? topic?.draft ?? '';
  const attachments = edit?.draft.attachments ?? topic?.attachments ?? [];
  const modelId = edit?.draft.modelId ?? topic?.modelId ?? '';
  const reading = useRef<HTMLDivElement>(null);
  const chrome = useRef<HTMLDivElement>(null);
  const recovery = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const expanded = useRef(new Set<string>());
  const processFocus = useRef<HTMLElement | null>(null);
  const following = useRef(true);
  const focusedSearch = useRef('');
  const historyPosition = useRef('');
  const readTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readingContext = useRef({ topic, actor: model.actor });
  readingContext.current = { topic, actor: model.actor };
  const composer = useRef<HTMLTextAreaElement>(null);
  const writing = useRef<HTMLDivElement>(null);
  const [stopChoice, setStopChoice] = useState<Omit<Extract<MobileAgentAction, { type: 'stop' }>, 'type' | 'scope'> | null>(null);
  const forkFocus = useRef<Extract<MobileAgentAction, { type: 'message-action' }> | null>(null);
  const rememberReading = () => {
    const { topic: currentTopic, actor } = readingContext.current;
    const node = reading.current;
    if (!node || !currentTopic?.readingState) return;
    const articles = [...node.querySelectorAll<HTMLElement>('[data-mobile-agent-turn]')];
    const message = mobileAgentReadingAnchor(node, chrome.current?.offsetHeight ?? 0);
    const anchor = message?.closest<HTMLElement>('[data-mobile-agent-turn]')
      ?? articles.find(article => article.offsetTop + article.offsetHeight >= node.scrollTop + 1) ?? articles[articles.length - 1];
    dispatch({ type: 'reading-state', topicId: currentTopic.id, turnId: anchor?.dataset.mobileAgentTurn ?? '',
      messageId: message?.dataset.mobileAgentMessage,
      expandedProcessIds: [...expanded.current], actorId: actor.id, generation: actor.generation });
  };
  useLayoutEffect(() => {
    const node = reading.current;
    if (!node) return;
    const dock = writing.current;
    const queue = dock?.querySelector<HTMLElement>('[data-mobile-agent-queue]');
    const updateInset = () => {
      const top = (chrome.current?.offsetHeight ?? 0) + (recovery.current?.offsetHeight ?? 0);
      const rail = queue?.querySelector<HTMLElement>('.ptc-mobile-agent-queue-rail')?.offsetHeight ?? 0;
      const control = parseFloat(getComputedStyle(node).getPropertyValue('--pt-control-normal')) || 44;
      node.style.setProperty('--ptc-mobile-agent-reading-top-inset', `${top}px`);
      dock?.style.setProperty('--ptc-mobile-agent-queue-list-max-height',
        `${Math.max(0, node.clientHeight - top - rail - control - 16)}px`);
      node.style.setProperty('--ptc-mobile-agent-queue-inset', `${queue?.getBoundingClientRect().height ?? 0}px`);
    };
    updateInset();
    const observer = new ResizeObserver(updateInset);
    observer.observe(node);
    if (chrome.current) observer.observe(chrome.current);
    if (recovery.current) observer.observe(recovery.current);
    if (queue) observer.observe(queue);
    return () => {
      observer.disconnect();
      node.style.removeProperty('--ptc-mobile-agent-queue-inset');
      node.style.removeProperty('--ptc-mobile-agent-reading-top-inset');
      dock?.style.removeProperty('--ptc-mobile-agent-queue-list-max-height');
    };
  }, [model.page, model.topicId, topic?.queued.length]);
  useLayoutEffect(() => {
    const node = reading.current;
    if (!node) return;
    if (model.page === 'home') focusedSearch.current = '';
    if (topic?.readingState) expanded.current = new Set(topic.readingState.expandedProcessIds);
    for (const article of node.querySelectorAll<HTMLElement>('[data-mobile-agent-turn]')) {
      const record = article.querySelector('details');
      if (record) record.open = expanded.current.has(article.dataset.mobileAgentTurn || '');
    }
    // Restore folds first: the saved position belongs to the expanded height.
    const historyKey = `${model.topicId}:${topic?.history?.revision ?? 0}`;
    const pageChanged = !!topic?.history && historyPosition.current !== historyKey;
    historyPosition.current = historyKey;
    const savedPosition = pageChanged ? undefined : positions.current.get(model.topicId);
    const savedArticle = mobileAgentReadingTarget(node, topic?.readingState?.messageId, topic?.readingState?.turnId);
    if (savedPosition === undefined && savedArticle) {
      const disclosure = savedArticle.closest<HTMLDetailsElement>('details');
      if (disclosure) disclosure.open = true;
    }
    node.scrollTop = savedPosition ?? (savedArticle ? mobileAgentReadingOffset(node, savedArticle, chrome.current?.offsetHeight ?? 0) : 0);
    following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
    const remember = (event: Event) => {
      const record = event.target as HTMLDetailsElement;
      const id = record.closest<HTMLElement>('[data-mobile-agent-turn]')?.dataset.mobileAgentTurn;
      if (id && record.open !== expanded.current.has(id)) {
        if (record.open) expanded.current.add(id); else expanded.current.delete(id);
        rememberReading();
      }
    };
    node.addEventListener('toggle', remember, true);
    return () => {
      node.removeEventListener('toggle', remember, true);
      if (readTimer.current) clearTimeout(readTimer.current);
      readTimer.current = null;
    };
  }, [model.page, model.topicId, model.searchTurnId, !!topic?.readingState, topic?.history?.revision]);
  useLayoutEffect(() => {
    const node = reading.current;
    if (!node) return;
    const key = `${model.actor.id}:${model.actor.generation}:${model.topicId}:${model.searchMessageId || model.searchTurnId}`;
    if (!node || focusedSearch.current === key) return;
    const target = mobileAgentReadingTarget(node, model.searchMessageId, model.searchTurnId);
    if (!target) return;
    const disclosure = target.closest<HTMLDetailsElement>('details');
    if (disclosure) {
      disclosure.open = true;
      const turnId = target.closest<HTMLElement>('[data-mobile-agent-turn]')?.dataset.mobileAgentTurn;
      if (turnId) expanded.current.add(turnId);
    }
    const inset = (chrome.current?.offsetHeight ?? 0) + (recovery.current?.offsetHeight ?? 0)
      + (recovery.current ? parseFloat(getComputedStyle(recovery.current).marginBottom) || 0 : 0);
    node.scrollTop = mobileAgentReadingOffset(node, target, inset);
    following.current = false;
    focusedSearch.current = key;
  }, [model.page, model.actor.id, model.actor.generation, model.topicId, model.searchMessageId, model.searchTurnId, topic?.turns]);
  useLayoutEffect(() => {
    const node = reading.current;
    if (node && following.current && topic?.turns.some(turn => turn.phase === 'running')) node.scrollTop = node.scrollHeight;
  }, [topic?.turns]);
  const show = (kind: 'attachments' | 'ai') =>
    dispatch({ type: 'overlay', value: { kind } });
  const mutationReason = model.offline ? t('mobile.agent.ui.reason.offlineSubmit')
    : model.confirming ? t('mobile.agent.ui.reason.confirmRequestFirst') : mobileAgentReadOnlyReason(topic);
  const stopChoiceOpen = !!stopChoice && stopChoice.topicId === topic?.id && stopChoice.turnId === running?.id
    && stopChoice.actorId === model.actor.id && stopChoice.generation === model.actor.generation && !edit && !mutationReason
    && !stopping;
  const confirmStop = (scope: 'current' | 'all') => {
    if (stopChoiceOpen) dispatch({ type: 'stop', ...stopChoice!, scope });
    setStopChoice(null);
  };
  const sendReason = mutationReason || (!model.modelsAvailable ? t('mobile.agent.ui.surface.sendNoModels')
    : !model.choices.some(choice => choice.id === (modelId || model.defaultModel)) ? t('mobile.agent.ui.surface.sendModelUnavailable')
      : !agent?.enabled ? t('mobile.agent.ui.surface.sendAgentDisabled')
      : topic?.archived ? t('mobile.agent.ui.surface.sendArchived')
        : attachments.some(file => file.status !== 'ready') ? t('mobile.agent.ui.reason.attachmentsReady')
          : !draft.trim() ? t('mobile.agent.ui.surface.sendEmpty') : '');
  const notice = model.error || model.notice;
  const recover = model.offline || model.confirming;
  const device = topic?.continuation;
  const deviceDescription = device ? [device.placement.label,
    !device.placement.ready && t('mobile.agent.ui.surface.deviceWaiting'), mobileAgentReadOnlyReason(topic) && t('mobile.agent.ui.surface.deviceReadOnly')].filter(Boolean).join(' · ') : '';
  const suggestions = [t('mobile.agent.ui.surface.suggestion1'), t('mobile.agent.ui.surface.suggestion2'), t('mobile.agent.ui.surface.suggestion3')];

  let body: ReactNode;
  if (model.page === 'home') {
    body = <MobileAgentHome model={model} dispatch={dispatch} t={t} />;
  } else if (model.page !== 'conversation') {
    body = <MobileAgentPages model={model} dispatch={dispatch} t={t} />;
  } else {
    body = <>
      <div className="ptc-mobile-agent-reading">
      <div ref={chrome} className="ptc-mobile-agent-reading-chrome" data-mobile-agent-reading-chrome>
      <MobileNavBar onBack={() => dispatch({ type: 'back' })} backLabel={t('mobile.agent.ui.surface.backToAgent')}
        titleAlign="start" appearance="translucent" density="compact"
        title={<Button actionId="agent.profile" emphasis="quiet" className="ptc-mobile-agent-location"
          contentAlign="start" fullWidth aria-label={t('mobile.agent.ui.surface.profileAria', { name: agent?.name || t('mobile.agent.ui.common.agent') }) + (device ? t('mobile.agent.ui.surface.profileAriaDevice', { device: deviceDescription }) : '')}
          onActivate={() => dispatch({ type: 'open-profile' })}>
          <span><strong title={topic?.title}>{topic?.title}</strong>
            <small className="ptc-mobile-agent-title-meta">
              <span className="ptc-mobile-agent-title-agent">{agent?.name}</span>
              {device && <span className="ptc-mobile-agent-title-device" title={deviceDescription}
                data-task-continuation={device.taskId} data-device-ready={device.placement.ready}
                data-device-access={device.access}>
                <Icon iconId={device.placement.kind === 'desktop' ? 'laptop' : 'server'} size={12} />
                <span className="ptc-mobile-agent-title-device-separator" aria-hidden="true">·</span>
                <span className="ptc-mobile-agent-title-device-name">{device.placement.label}</span>
              </span>}
            </small>
          </span>
        </Button>}
        actions={<>
          <IconButton actionId="agent.new-topic" iconId="message-square-plus" label={t('mobile.agent.ui.common.newTopic')} emphasis="quiet"
            onActivate={() => dispatch({ type: 'new-topic' })} />
          <Menu label={t('mobile.agent.ui.surface.topicActions')} actions={[
          { id: 'agent.menu.topics', label: t('mobile.agent.ui.common.topicsAndHistory'), onActivate: () => dispatch({ type: 'open-page', page: 'topics' }) },
          { id: 'agent.menu.files', label: t('mobile.agent.ui.common.topicFiles'), onActivate: () => dispatch({ type: 'open-page', page: 'files' }) },
          { id: 'agent.menu.rename', label: t('mobile.agent.ui.common.renameTopic'), onActivate: () => dispatch({ type: 'overlay', value: { kind: 'rename' } }) },
          { id: 'agent.menu.archive', label: topic?.archived ? t('mobile.agent.ui.common.restoreTopic') : t('mobile.agent.ui.common.archiveTopic'),
            availability: unavailable(mutationReason || (running ? t('mobile.agent.ui.reason.handleOrStopFirst') : '')), onActivate: () => dispatch({ type: 'archive-topic' }) },
          { id: 'agent.menu.delete', label: t('mobile.agent.ui.common.deleteTopic'), tone: 'danger',
            availability: unavailable(mutationReason || (running ? t('mobile.agent.ui.reason.handleOrStopFirst') : '')),
            onActivate: () => dispatch({ type: 'overlay', value: { kind: 'delete-topic' } }) },
        ]}><IconButton actionId="agent.more" iconId="more-horizontal" label={t('mobile.agent.ui.surface.topicMoreActions')} emphasis="quiet" /></Menu>
        </>} />
      </div>
      <ScrollArea key={model.topicId} ref={reading} className="ptc-mobile-agent-conversation" scrollbarVisibility="activity"
        aria-label={t('mobile.agent.ui.surface.conversationAria')}
        onScroll={event => {
          positions.current.set(model.topicId, event.currentTarget.scrollTop);
          following.current = event.currentTarget.scrollHeight - event.currentTarget.scrollTop - event.currentTarget.clientHeight < 40;
          if (readTimer.current) clearTimeout(readTimer.current);
          readTimer.current = setTimeout(rememberReading, 100);
        }}
        onFocus={() => { /* The reading surface does not steal focus from the composer. */ }}>
      <div ref={recovery} className="ptc-mobile-agent-reading-recovery">
      {topic?.origin && <div className="ptc-mobile-agent-recovery">
        <span>{topic.origin.kind === 'fork' ? t('mobile.agent.ui.surface.originFork') : t('mobile.agent.ui.surface.originForward')}</span>
        <Button actionId="agent.answer.origin" label={t('mobile.agent.ui.surface.backToOriginTopic')} emphasis="secondary"
          leading={<Icon iconId="arrow-left" size={16} />}
          availability={unavailable(model.topics.some(item => item.id === topic.origin!.topicId
            && ownAgents.some(identity => identity.id === item.agentId)) ? '' : t('mobile.agent.ui.surface.originTopicMissing'))}
          onActivate={() => dispatch({ type: 'open-topic', id: topic.origin!.topicId, turnId: topic.origin!.turnId })} />
      </div>}
      {model.managementOrigin && <div className="ptc-mobile-agent-recovery">
        <span>{t('mobile.agent.ui.surface.managementInProgress')}</span><Button actionId="agent.return-origin" label={t('mobile.agent.ui.surface.returnToOriginWork')} emphasis="quiet" density="compact"
          leading={<Icon iconId="arrow-left" size={14} />}
          onActivate={() => dispatch({ type: 'return-to-origin' })} /></div>}
      {recover && <div className="ptc-mobile-agent-recovery" role="status">
        <span>{model.offline ? t('mobile.agent.ui.surface.offlineRetained') : t('mobile.agent.ui.surface.confirmingSubmission')}</span>
        <Button actionId="agent.recover" label={model.offline ? t('mobile.agent.ui.common.reconnect') : t('mobile.agent.ui.surface.confirmRequest')} emphasis="secondary"
          leading={<Icon iconId={model.offline ? 'rotate-ccw' : 'check'} size={16} />}
          onActivate={() => dispatch({ type: model.offline ? 'recover' : 'confirm-command' })} />
      </div>}
      </div>
        {topic?.history?.hasOlder && <Button actionId="agent.history.older" label={t('mobile.agent.ui.surface.historyOlder')} emphasis="quiet" density="compact"
          availability={unavailable(topic.history.loading ? t('mobile.agent.ui.surface.readingConversation') : model.offline ? t('mobile.agent.ui.surface.olderOffline') : '')}
          onActivate={() => dispatch({ type: 'history-page', direction: 'older' })} />}
        {!topic?.turns.length && <div className="ptc-mobile-agent-empty">
          <h2>{t('mobile.agent.ui.surface.emptyTitle')}</h2>
          <p>{agent?.systemOwned ? t('mobile.agent.ui.surface.emptyPromptOwned') : t('mobile.agent.ui.surface.emptyPrompt')}</p>
          {agent?.systemOwned && <div className="ptc-mobile-agent-suggestions">
            {suggestions.map((request, index) =>
              <Button key={request} actionId={`agent.suggestion.${index}`} emphasis="quiet" fullWidth contentAlign="start"
                trailing={<Icon iconId="arrow-up-right" size={14} />} onActivate={() => dispatch({ type: 'ask-management', request })}>{request}</Button>)}
          </div>}
        </div>}
        {topic?.history?.hasNewer && <Button actionId="agent.history.latest" label={t('mobile.agent.ui.surface.historyLatest')} emphasis="quiet" density="compact"
          availability={unavailable(topic.history.loading ? t('mobile.agent.ui.surface.readingConversation') : model.offline ? t('mobile.agent.ui.surface.latestOffline') : '')}
          onActivate={() => dispatch({ type: 'history-page', direction: 'latest' })} />}
        {topic?.turns.map(turn => <article key={turn.id} data-mobile-agent-turn={turn.id} data-phase={turn.phase}>
          {(turn.requestMessageId || turn.request || turn.attachments?.length) && <div className="ptc-mobile-agent-request"
            data-mobile-agent-message={turn.requestMessageId || undefined}><p>{turn.request}</p>
            {turn.attachments?.map(file => <small key={file.id}>{file.name}</small>)}</div>}
          <div className="ptc-mobile-agent-output" data-working={turn.phase === 'running' || undefined}>
            <TurnTranscript recordLabel={t('mobile.agent.ui.surface.expandProcess')} duration={turn.seconds < 60
              ? t('mobile.agent.ui.surface.workDurationSeconds', { seconds: turn.seconds })
              : t('mobile.agent.ui.surface.workDurationMinutes', { minutes: Math.floor(turn.seconds / 60), seconds: turn.seconds % 60 })}
              process={turn.process.length ? <MobileAgentProcess records={turn.process} sample={turn.processOrigin === 'sample'} t={t}
                onSelect={(entry, trigger) => {
                  processFocus.current = trigger;
                  dispatch({ type: 'overlay', value: { kind: 'process-details', processId: entry.id,
                    turnId: turn.id, topicId: topic.id, actorId: model.actor.id, generation: model.actor.generation } });
                }} /> : undefined}
              intervention={turn.change ? <MobileAgentChangePreview model={model} turn={turn} dispatch={dispatch} t={t} />
                : turn.phase === 'approval' ? <Button actionId={`agent.approval.${turn.id}`}
                label={turn.approvalExpired ? t('mobile.agent.ui.surface.approvalExpired') : t('mobile.agent.ui.surface.approvalWaiting', { title: turn.approval?.title ?? t('mobile.agent.ui.surface.approvalViewAction') })} emphasis="secondary"
                leading={<Icon iconId="shield-check" size={16} />}
                onActivate={() => dispatch({ type: 'overlay', value: { kind: 'approval', turnId: turn.id,
                  toolCallId: turn.approval?.toolCallId, selection: { turnId: turn.id,
                    topicId: topic.id, actorId: model.actor.id, generation: model.actor.generation } } })} />
                : turn.phase === 'clarification' ? <Card flat className="ptc-mobile-agent-clarification"
                  aria-label={t('mobile.agent.ui.surface.answerQuestionAria')}
                  contentStyle={{ display: 'flex', flexDirection: 'column', gap: 'var(--pt-space-sm)' }}>
                  <strong>{turn.question?.prompt ?? t('mobile.agent.ui.surface.readingQuestion')}</strong>
                  <div className="ptc-mobile-agent-inline-actions">{(turn.question?.choices ?? []).map(value =>
                    <Button key={value} actionId={`agent.answer.${value}`} aria-pressed={turn.question?.draft === value}
                      availability={unavailable(turn.question?.reason || (turn.question?.pending ? t('mobile.agent.ui.reason.confirmAnswerFirst') : ''))}
                      label={value} onActivate={() => dispatch({ type: 'answer-draft', toolCallId: turn.question!.toolCallId,
                        turnId: turn.id, topicId: topic.id, actorId: model.actor.id, generation: model.actor.generation, value })} />)}</div>
                  <TextField aria-label={t('mobile.agent.ui.surface.supplementAria')} placeholder={t('mobile.agent.ui.surface.supplementPlaceholder')} value={turn.question?.draft ?? ''}
                    availability={unavailable(turn.question?.reason || (turn.question?.pending ? t('mobile.agent.ui.reason.confirmAnswerFirst') : ''))}
                    onValueChange={value => dispatch({ type: 'answer-draft', toolCallId: turn.question?.toolCallId ?? '',
                      turnId: turn.id, topicId: topic.id, actorId: model.actor.id, generation: model.actor.generation, value })} />
                  {turn.question?.reason && <p role="status">{turn.question.reason}</p>}
                  <Button actionId="agent.answer.submit" label={t('mobile.agent.ui.surface.submitAnswer')} emphasis="primary"
                    availability={unavailable(mutationReason || turn.question?.reason || (turn.question?.pending
                      ? t('mobile.agent.ui.reason.confirmAnswerFirst') : !turn.question?.draft.trim() ? t('mobile.agent.ui.reason.answerRequired') : ''))}
                    onActivate={() => dispatch({ type: 'submit-answer', toolCallId: turn.question?.toolCallId,
                      turnId: turn.id, topicId: topic.id, actorId: model.actor.id, generation: model.actor.generation })} />
                </Card> : undefined}>
              <div className="ptc-mobile-agent-answer" data-mobile-agent-message={turn.answerMessageId || undefined}>
                {turn.answerDeleted ? <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.surface.answerDeleted')}</p> : <Markdown content={turn.output} />}
              </div>
              {turn.unavailableReason && <p role="status" className="ptc-mobile-agent-secondary">{turn.unavailableReason}</p>}
              {turn.directions?.map((item, index) => <p key={index} className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.surface.directionPrefix', { text: item.text })}</p>)}
              {turn.phase === 'waiting-device' && <p role="status" className="ptc-mobile-agent-secondary">
                {t('mobile.agent.ui.surface.waitingDeviceReconnect', { device: mobileAgentPlacementLabel(topic) })}</p>}
              {!!turn.artifacts.length && <section className="ptc-mobile-agent-artifacts" aria-label={t('mobile.agent.ui.common.artifacts')}>
                <h3>{t('mobile.agent.ui.common.artifacts')}</h3>{turn.artifacts.filter(item => item.version === Math.max(...turn.artifacts
                  .filter(artifact => artifact.id === item.id).map(artifact => artifact.version))).map(item =>
                  <Link key={`${item.id}-${item.version}`} href={item.href} title={item.name}
                    onClick={event => { event.preventDefault(); dispatch({ type: 'overlay',
                      value: { kind: 'artifact', artifactId: item.id, version: item.version } }); }}>
                    <Icon iconId="file-text" size={18} /><span>{item.name}</span><small>v{item.version}</small><Icon iconId="chevron-right" size={14} />
                  </Link>)}
              </section>}
              {turn.receipt && <div className="ptc-mobile-agent-artifacts">
                <Link href={`#${turn.receipt.kind}=${encodeURIComponent(turn.receipt.id)}`} onClick={event => {
                  event.preventDefault();
                  if (turn.receipt?.kind === 'agent') dispatch({ type: 'open-profile', id: turn.receipt.id });
                  else if (turn.receipt) dispatch({ type: 'overlay', value: { kind: 'task', taskId: turn.receipt.id } });
                }}><Icon iconId={turn.receipt.kind === 'agent' ? 'bot' : 'clock'} size={18} />
                  <span>{turn.receipt.label}</span><Icon iconId="chevron-right" size={14} /></Link>
              </div>}
              {!turn.messageOnly && !activeWork(turn) && !turn.answerDeleted && <IconButton actionId={`agent.answer.more.${turn.id}`} label={t('mobile.agent.ui.surface.answerMoreActions')}
                iconId="more-horizontal" emphasis="quiet" onActivate={() => dispatch({ type: 'select-message', id: turn.id })} />}
              {!turn.messageOnly && ['stopped', 'failed'].includes(turn.phase) && (!turn.change || turn.change.status === 'rejected')
                && <Button actionId={`agent.retry.${turn.id}`} label={t('mobile.agent.ui.surface.retryRequest')} emphasis="secondary"
                leading={<Icon iconId="play" size={16} />}
                availability={unavailable(mutationReason || (running ? t('mobile.agent.ui.reason.handleCurrentFirst')
                  : topic.archived ? t('mobile.agent.ui.reason.restoreTopicFirst') : !model.choices.some(choice => choice.id === turn.modelId) ? t('mobile.agent.ui.reason.originalModelUnavailable') : ''))}
                onActivate={() => dispatch({ type: 'retry-turn', id: turn.id })} />}
            </TurnTranscript>
          </div>
        </article>)}
      </ScrollArea>
      </div>
      <div ref={writing} className="ptc-mobile-agent-composer">
        {topic && <MobileAgentQueue topic={topic} model={model} mutationReason={mutationReason} dispatch={dispatch} t={t}
          onEdit={id => { dispatch({ type: 'edit-queued', id }); composer.current?.focus(); }} />}
        {!model.modelsAvailable && <div className="ptc-mobile-agent-recovery"><span>{t('mobile.agent.ui.surface.noModels')}</span>
          <Button actionId="agent.ai.recover" label={t('mobile.agent.ui.surface.aiSettings')} emphasis="secondary"
            leading={<Icon iconId="settings" size={16} />} onActivate={() => show('ai')} /></div>}
        {topic?.archived && <Button actionId="agent.topic.restore" label={t('mobile.agent.ui.surface.restoreTopicContinue')} onActivate={() => dispatch({ type: 'archive-topic' })} />}
        {mobileAgentReadOnlyReason(topic) ? <p role="status" className="ptc-mobile-agent-secondary">
          {mobileAgentReadOnlyReason(topic)}{t('mobile.agent.ui.surface.readOnlyContinue')}</p> : <FieldFrame appearance="composer">
          {edit && <div className="ptc-mobile-agent-queue-edit">
            <span>{t('mobile.agent.ui.surface.editQueuedRequest')}</span>
            <IconButton actionId={`agent.queue.remove.${edit.id}`} label={t('mobile.agent.ui.surface.removeRequest')} iconId="delete" iconSize={14}
              emphasis="quiet" density="compact" availability={unavailable(mutationReason)}
              onActivate={() => { dispatch({ type: 'remove-queued', id: edit.id }); composer.current?.focus(); }} />
            <IconButton actionId="agent.queue.edit.cancel" label={t('mobile.agent.ui.surface.cancelEdit')} iconId="close"
              iconSize={14} emphasis="quiet" density="compact"
              onActivate={() => { dispatch({ type: 'cancel-queue-edit' }); composer.current?.focus(); }} />
          </div>}
          {!!attachments.length && <div className="ptc-mobile-agent-attachments">{attachments.map(file =>
            <div key={file.id}><Icon iconId="file-text" size={16} /><span title={file.name}>{file.name}</span>
              <small title={file.reason}>{file.status === 'ready' ? t('mobile.agent.ui.surface.attachmentReady') : file.status === 'unknown' ? t('mobile.agent.ui.surface.attachmentUnknown') : file.status === 'failed' ? t('mobile.agent.ui.surface.attachmentFailed') : t('mobile.agent.ui.surface.attachmentUploading')}</small>
              {(file.status === 'failed' || file.status === 'unknown') && <IconButton actionId={`agent.file.retry.${file.id}`}
                label={file.status === 'unknown' ? t('mobile.agent.ui.surface.confirmUploadResult') : t('mobile.agent.ui.surface.retryUpload')} iconId="rotate-ccw"
                emphasis="quiet" availability={unavailable(file.retryBlocked ? file.reason || t('mobile.agent.ui.reason.removeAndReselect')
                  : file.size > 10 * 1024 * 1024 ? t('mobile.agent.ui.reason.fileTooLarge') : '')}
                onActivate={() => dispatch({ type: 'retry-attachment', id: file.id })} />}
              <IconButton actionId={`agent.file.remove.${file.id}`} label={t('mobile.agent.ui.surface.removeAttachment')} iconId="close" emphasis="quiet"
                onActivate={() => dispatch({ type: 'remove-attachment', id: file.id })} />
            </div>)}</div>}
          <TextArea ref={composer} aria-label={t('mobile.agent.ui.surface.requestAria')} placeholder={t('mobile.agent.ui.surface.composerPlaceholder')}
            value={draft} framing="embedded" minimumRows={2} maximumRows={4} autoGrow
            onValueChange={value => dispatch({ type: 'draft', value })} />
          <div className="ptc-mobile-agent-composer-actions">
            <Popover open={model.overlay.kind === 'attachments'} density="compact" appearance="glass"
              placement="top" gap={8}
              label={t('mobile.agent.ui.surface.addAttachment')} className="ptc-mobile-agent-attachment-popover"
              onOpenChange={open => dispatch({ type: 'overlay', value: { kind: open ? 'attachments' : 'none' } })}
              content={<div className="ptc-mobile-agent-attachment-actions" role="group" aria-label={t('mobile.agent.ui.surface.attachmentPickerGroup')}>
                {onPickMaterial ? <Button actionId="agent.picker.photo" label={t('mobile.agent.ui.surface.photo')} aria-label={t('mobile.agent.ui.surface.selectPhoto')}
                  leading={<Icon iconId="image" size={18} />} fullWidth contentAlign="start" emphasis="quiet"
                  availability={unavailable(mutationReason)} onActivate={() => onPickMaterial('photo_library')} />
                  : <FilePickButton actionId="agent.picker.photo" label={t('mobile.agent.ui.surface.photo')} aria-label={t('mobile.agent.ui.surface.selectPhoto')}
                  leading={<Icon iconId="image" size={18} />} fullWidth contentAlign="start"
                  emphasis="quiet" multiple accept="image/*" onFiles={onFilesPicked} />}
                <Button actionId="agent.picker.camera" label={t('mobile.agent.ui.surface.camera')} leading={<Icon iconId="camera" size={18} />}
                  fullWidth contentAlign="start" emphasis="quiet"
                  availability={unavailable(onPickMaterial ? mutationReason : t('mobile.agent.ui.reason.cameraUnavailable'))}
                  onActivate={() => onPickMaterial?.('camera')} />
                {onPickMaterial ? <Button actionId="agent.picker.file" label={t('mobile.agent.ui.surface.file')} aria-label={t('mobile.agent.ui.surface.selectFile')}
                  leading={<Icon iconId="file" size={18} />} fullWidth contentAlign="start" emphasis="quiet"
                  availability={unavailable(mutationReason)} onActivate={() => onPickMaterial('document')} />
                  : <FilePickButton actionId="agent.picker.file" label={t('mobile.agent.ui.surface.file')} aria-label={t('mobile.agent.ui.surface.selectFile')}
                  leading={<Icon iconId="file" size={18} />} fullWidth contentAlign="start"
                  emphasis="quiet" multiple onFiles={onFilesPicked} />}
              </div>}>
              <IconButton actionId="agent.attach" label={t('mobile.agent.ui.surface.addAttachment')} iconId="plus" iconSize={16}
                emphasis="quiet" appearance="composer" density="compact" />
            </Popover>
            <ModelPicker model={model} value={modelId} onSelect={value => dispatch({ type: 'model', value })} t={t} />
            {running && !edit && <Popover open={stopChoiceOpen} density="compact" appearance="glass"
              placement="top" gap={8} label={t('mobile.agent.ui.surface.stopTitle')} className="ptc-mobile-agent-stop-popover"
              onOpenChange={open => setStopChoice(open && topic ? { topicId: topic.id, turnId: running.id,
                actorId: model.actor.id, generation: model.actor.generation } : null)}
              content={<div className="ptc-mobile-agent-stop-actions" role="group" aria-label={t('mobile.agent.ui.surface.stopScopeAria')}>
                <Button actionId="agent.stop.current" emphasis="quiet" fullWidth contentAlign="start"
                  onActivate={() => confirmStop('current')}>
                  <span><strong>{t('mobile.agent.ui.surface.stopCurrent')}</strong><small>{topic?.queued.length ? t('mobile.agent.ui.surface.stopCurrentQueuedHint') : t('mobile.agent.ui.surface.stopCurrentKeepHint')}</small></span>
                </Button>
                <Button actionId="agent.stop.all" emphasis="quiet" fullWidth contentAlign="start"
                  onActivate={() => confirmStop('all')}>
                  <span><strong>{t('mobile.agent.ui.surface.stopAll')}</strong><small>{t('mobile.agent.ui.surface.stopAllHint')}</small></span>
                </Button>
              </div>}>
              <IconButton actionId="agent.stop" label={stopping ? t('mobile.agent.ui.surface.stopConfirming') : t('mobile.agent.ui.surface.stopCurrentWork')}
                iconId="square" iconSize={14} emphasis="quiet" appearance="composer" density="compact"
                availability={unavailable(mutationReason || (stopping ? t('mobile.agent.ui.reason.waitingStopConfirm') : ''))} />
            </Popover>}
            <IconButton actionId={edit ? 'agent.queue.edit.save' : 'agent.send'} label={edit ? t('mobile.agent.ui.surface.saveRequest') : t('mobile.agent.ui.common.send')}
              iconId={edit ? 'check' : 'send'} iconSize={16} emphasis="primary" appearance="composer" density="compact"
              availability={unavailable(sendReason)} onActivate={() => dispatch({ type: 'send' })} />
          </div>
        </FieldFrame>}
      </div>
    </>;
  }
  return <section className="ptc-mobile-agent" data-agent-page={model.page} data-mobile-agent-surface
    onKeyDown={event => {
      if (event.key === 'Escape' && model.page === 'home' && model.searchOpen && model.overlay.kind === 'none') {
        event.preventDefault(); event.stopPropagation(); dispatch({ type: 'toggle-search' });
      }
    }}>
    {body}
    {notice && !(model.overlay.kind === 'new-agent' && model.error) && <div className="ptc-mobile-agent-notice" role={model.error ? 'alert' : 'status'}>{notice}
      <IconButton actionId="agent.notice.close" iconId="close" label={t('mobile.agent.ui.surface.closeNotice')} emphasis="quiet"
        onActivate={() => dispatch({ type: 'notice', value: '' })} /></div>}
    <MobileAgentLayers model={model} dispatch={action => {
      forkFocus.current = action.type === 'message-action' && action.intent === 'fork' ? action : null;
      dispatch(action);
    }}
      t={t}
      returnFocus={() => {
        const processTrigger = processFocus.current;
        processFocus.current = null;
        if (processTrigger?.isConnected && model.overlay.kind === 'none') return processTrigger;
        const request = forkFocus.current;
        forkFocus.current = null;
        return request && model.page === 'conversation' && model.overlay.kind === 'none'
          && topic?.id !== request.topicId && topic?.origin?.kind === 'fork'
          && topic.origin.topicId === request.topicId && topic.origin.turnId === request.turnId
          && model.actor.id === request.actorId && model.actor.generation === request.generation
          ? composer.current : null;
      }}
      modelPicker={<ModelPicker model={model} value={model.defaultModel} onSelect={value => dispatch({ type: 'default-model', value })} t={t} />} />
  </section>;
}
