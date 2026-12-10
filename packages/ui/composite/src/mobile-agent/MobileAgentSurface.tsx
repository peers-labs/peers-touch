import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  Button, Card, ComposerModelPicker, FieldFrame, FilePickButton, Icon, IconButton,
  Link, Markdown, Menu, MobileNavBar, Popover, ScrollArea, TextArea, TextField, TurnTranscript,
} from '@peers-touch/ui';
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
}
export const activeWork = (turn: MobileAgentTurn) =>
  ['running', 'waiting-device', 'clarification', 'approval', 'stopping'].includes(turn.phase);
const unavailable = (reason: string) => reason ? { kind: 'disabled' as const, reason } : undefined;

function ModelPicker({ model, value, onSelect }: {
  model: MobileAgentModel; value: string; onSelect: (id: string) => void;
}) {
  return <ComposerModelPicker choices={model.modelsAvailable ? model.choices : []} value={value}
    selected={model.choices.find(choice => choice.id === (value || model.defaultModel))}
    inherited={!value} onSelect={onSelect}
    labels={{ select: '选择模型', search: '搜索模型', empty: '没有匹配的模型',
      inherit: '使用账号默认模型', inheritedSelection: name => name }} />;
}

export function MobileAgentSurface({ model, dispatch, onFilesPicked, onPickMaterial }: MobileAgentSurfaceProps) {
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
    if (model.page === 'home') focusedSearch.current = '';
    const node = reading.current;
    if (!node) return;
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
  const mutationReason = model.offline ? '当前离线。恢复连接后再提交。'
    : model.confirming ? '先确认原请求是否已提交。' : mobileAgentReadOnlyReason(topic);
  const stopChoiceOpen = !!stopChoice && stopChoice.topicId === topic?.id && stopChoice.turnId === running?.id
    && stopChoice.actorId === model.actor.id && stopChoice.generation === model.actor.generation && !edit && !mutationReason
    && !stopping;
  const confirmStop = (scope: 'current' | 'all') => {
    if (stopChoiceOpen) dispatch({ type: 'stop', ...stopChoice!, scope });
    setStopChoice(null);
  };
  const sendReason = mutationReason || (!model.modelsAvailable ? '账号还没有可用模型。请先打开 AI 设置。'
    : !model.choices.some(choice => choice.id === (modelId || model.defaultModel)) ? '所选模型已不可用，请重新选择。'
      : !agent?.enabled ? '该 Agent 已停用。请选择可用 Agent。'
      : topic?.archived ? '先恢复这个话题，再继续工作。'
        : attachments.some(file => file.status !== 'ready') ? '附件还未就绪，请等待、重试或移除。'
          : !draft.trim() ? '先输入你的请求。' : '');
  const notice = model.error || model.notice;
  const recover = model.offline || model.confirming;
  const device = topic?.continuation;
  const deviceDescription = device ? [device.placement.label,
    !device.placement.ready && '等待连接', mobileAgentReadOnlyReason(topic) && '只可查看'].filter(Boolean).join(' · ') : '';

  let body: ReactNode;
  if (model.page === 'home') {
    body = <MobileAgentHome model={model} dispatch={dispatch} />;
  } else if (model.page !== 'conversation') {
    body = <MobileAgentPages model={model} dispatch={dispatch} />;
  } else {
    body = <>
      <div className="ptc-mobile-agent-reading">
      <div ref={chrome} className="ptc-mobile-agent-reading-chrome" data-mobile-agent-reading-chrome>
      <MobileNavBar onBack={() => dispatch({ type: 'back' })} backLabel="返回 Agent"
        titleAlign="start" appearance="translucent" density="compact"
        title={<Button actionId="agent.profile" emphasis="quiet" className="ptc-mobile-agent-location"
          contentAlign="start" fullWidth aria-label={`查看${agent?.name || 'Agent'}资料${device ? `；执行设备：${deviceDescription}` : ''}`}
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
          <IconButton actionId="agent.new-topic" iconId="message-square-plus" label="新话题" emphasis="quiet"
            onActivate={() => dispatch({ type: 'new-topic' })} />
          <Menu label="话题操作" actions={[
          { id: 'agent.menu.topics', label: '话题与历史', onActivate: () => dispatch({ type: 'open-page', page: 'topics' }) },
          { id: 'agent.menu.files', label: '本话题文件', onActivate: () => dispatch({ type: 'open-page', page: 'files' }) },
          { id: 'agent.menu.rename', label: '修改话题名称', onActivate: () => dispatch({ type: 'overlay', value: { kind: 'rename' } }) },
          { id: 'agent.menu.archive', label: topic?.archived ? '恢复话题' : '归档话题',
            availability: unavailable(mutationReason || (running ? '先处理或停止当前工作。' : '')), onActivate: () => dispatch({ type: 'archive-topic' }) },
          { id: 'agent.menu.delete', label: '删除话题', tone: 'danger',
            availability: unavailable(mutationReason || (running ? '先处理或停止当前工作。' : '')),
            onActivate: () => dispatch({ type: 'overlay', value: { kind: 'delete-topic' } }) },
        ]}><IconButton actionId="agent.more" iconId="more-horizontal" label="话题更多操作" emphasis="quiet" /></Menu>
        </>} />
      </div>
      <ScrollArea key={model.topicId} ref={reading} className="ptc-mobile-agent-conversation" scrollbarVisibility="activity"
        aria-label="Agent 对话"
        onScroll={event => {
          positions.current.set(model.topicId, event.currentTarget.scrollTop);
          following.current = event.currentTarget.scrollHeight - event.currentTarget.scrollTop - event.currentTarget.clientHeight < 40;
          if (readTimer.current) clearTimeout(readTimer.current);
          readTimer.current = setTimeout(rememberReading, 100);
        }}
        onFocus={() => { /* The reading surface does not steal focus from the composer. */ }}>
      <div ref={recovery} className="ptc-mobile-agent-reading-recovery">
      {topic?.origin && <div className="ptc-mobile-agent-recovery">
        <span>{topic.origin.kind === 'fork' ? '从原回答创建的独立分支' : '来自另一 Agent 的转发'}</span>
        <Button actionId="agent.answer.origin" label="返回原话题" emphasis="secondary"
          leading={<Icon iconId="arrow-left" size={16} />}
          availability={unavailable(model.topics.some(item => item.id === topic.origin!.topicId
            && ownAgents.some(identity => identity.id === item.agentId)) ? '' : '原话题已删除或不可访问。')}
          onActivate={() => dispatch({ type: 'open-topic', id: topic.origin!.topicId, turnId: topic.origin!.turnId })} />
      </div>}
      {model.managementOrigin && <div className="ptc-mobile-agent-recovery">
        <span>正在与小派处理这次要求</span><Button actionId="agent.return-origin" label="返回原工作" emphasis="quiet" density="compact"
          leading={<Icon iconId="arrow-left" size={14} />}
          onActivate={() => dispatch({ type: 'return-to-origin' })} /></div>}
      {recover && <div className="ptc-mobile-agent-recovery" role="status">
        <span>{model.offline ? '当前离线，正文与草稿保留。' : '正在确认原请求是否已提交。'}</span>
        <Button actionId="agent.recover" label={model.offline ? '恢复连接' : '确认原请求'} emphasis="secondary"
          leading={<Icon iconId={model.offline ? 'rotate-ccw' : 'check'} size={16} />}
          onActivate={() => dispatch({ type: model.offline ? 'recover' : 'confirm-command' })} />
      </div>}
      </div>
        {topic?.history?.hasOlder && <Button actionId="agent.history.older" label="查看更早的对话" emphasis="quiet" density="compact"
          availability={unavailable(topic.history.loading ? '正在读取对话。' : model.offline ? '连接恢复后可读取更早的对话。' : '')}
          onActivate={() => dispatch({ type: 'history-page', direction: 'older' })} />}
        {!topic?.turns.length && <div className="ptc-mobile-agent-empty">
          <h2>想一起完成什么？</h2>
          <p>{agent?.systemOwned ? '告诉我目标，也可以添加材料。需要你决定的操作，我会先说明。' : '写下目标，或添加需要参考的材料。'}</p>
          {agent?.systemOwned && <div className="ptc-mobile-agent-suggestions">
            {['整理移动端交互方案，生成调研摘要', '创建一个翻译助手，使用我的术语表', '每天9点提醒我查看进度'].map((request, index) =>
              <Button key={request} actionId={`agent.suggestion.${index}`} emphasis="quiet" fullWidth contentAlign="start"
                trailing={<Icon iconId="arrow-up-right" size={14} />} onActivate={() => dispatch({ type: 'ask-management', request })}>{request}</Button>)}
          </div>}
        </div>}
        {topic?.history?.hasNewer && <Button actionId="agent.history.latest" label="返回最新对话" emphasis="quiet" density="compact"
          availability={unavailable(topic.history.loading ? '正在读取对话。' : model.offline ? '连接恢复后可读取最新对话。' : '')}
          onActivate={() => dispatch({ type: 'history-page', direction: 'latest' })} />}
        {topic?.turns.map(turn => <article key={turn.id} data-mobile-agent-turn={turn.id} data-phase={turn.phase}>
          {(turn.requestMessageId || turn.request || turn.attachments?.length) && <div className="ptc-mobile-agent-request"
            data-mobile-agent-message={turn.requestMessageId || undefined}><p>{turn.request}</p>
            {turn.attachments?.map(file => <small key={file.id}>{file.name}</small>)}</div>}
          <div className="ptc-mobile-agent-output" data-working={turn.phase === 'running' || undefined}>
            <TurnTranscript recordLabel="展开工作过程" duration={`工作 ${turn.seconds < 60 ? `${turn.seconds} 秒` : `${Math.floor(turn.seconds / 60)} 分 ${turn.seconds % 60} 秒`}`}
              process={turn.process.length ? <MobileAgentProcess records={turn.process} sample={turn.processOrigin === 'sample'}
                onSelect={(entry, trigger) => {
                  processFocus.current = trigger;
                  dispatch({ type: 'overlay', value: { kind: 'process-details', processId: entry.id,
                    turnId: turn.id, topicId: topic.id, actorId: model.actor.id, generation: model.actor.generation } });
                }} /> : undefined}
              intervention={turn.change ? <MobileAgentChangePreview model={model} turn={turn} dispatch={dispatch} />
                : turn.phase === 'approval' ? <Button actionId={`agent.approval.${turn.id}`}
                label={turn.approvalExpired ? '确认已过期 · 查看原因' : `等待允许 · ${turn.approval?.title ?? '查看操作'}`} emphasis="secondary"
                leading={<Icon iconId="shield-check" size={16} />}
                onActivate={() => dispatch({ type: 'overlay', value: { kind: 'approval', turnId: turn.id,
                  toolCallId: turn.approval?.toolCallId, selection: { turnId: turn.id,
                    topicId: topic.id, actorId: model.actor.id, generation: model.actor.generation } } })} />
                : turn.phase === 'clarification' ? <Card flat className="ptc-mobile-agent-clarification"
                  aria-label="回答 Agent 问题"
                  contentStyle={{ display: 'flex', flexDirection: 'column', gap: 'var(--pt-space-sm)' }}>
                  <strong>{turn.question?.prompt ?? '正在读取原问题。'}</strong>
                  <div className="ptc-mobile-agent-inline-actions">{(turn.question?.choices ?? []).map(value =>
                    <Button key={value} actionId={`agent.answer.${value}`} aria-pressed={turn.question?.draft === value}
                      availability={unavailable(turn.question?.reason || (turn.question?.pending ? '正在确认原回答是否已提交。' : ''))}
                      label={value} onActivate={() => dispatch({ type: 'answer-draft', toolCallId: turn.question!.toolCallId,
                        turnId: turn.id, topicId: topic.id, actorId: model.actor.id, generation: model.actor.generation, value })} />)}</div>
                  <TextField aria-label="补充你的回答" placeholder="也可以补充具体要求" value={turn.question?.draft ?? ''}
                    availability={unavailable(turn.question?.reason || (turn.question?.pending ? '正在确认原回答是否已提交。' : ''))}
                    onValueChange={value => dispatch({ type: 'answer-draft', toolCallId: turn.question?.toolCallId ?? '',
                      turnId: turn.id, topicId: topic.id, actorId: model.actor.id, generation: model.actor.generation, value })} />
                  {turn.question?.reason && <p role="status">{turn.question.reason}</p>}
                  <Button actionId="agent.answer.submit" label="提交回答" emphasis="primary"
                    availability={unavailable(mutationReason || turn.question?.reason || (turn.question?.pending
                      ? '正在确认原回答是否已提交。' : !turn.question?.draft.trim() ? '请选择或填写回答。' : ''))}
                    onActivate={() => dispatch({ type: 'submit-answer', toolCallId: turn.question?.toolCallId,
                      turnId: turn.id, topicId: topic.id, actorId: model.actor.id, generation: model.actor.generation })} />
                </Card> : undefined}>
              <div className="ptc-mobile-agent-answer" data-mobile-agent-message={turn.answerMessageId || undefined}>
                {turn.answerDeleted ? <p className="ptc-mobile-agent-secondary">回答已删除</p> : <Markdown content={turn.output} />}
              </div>
              {turn.unavailableReason && <p role="status" className="ptc-mobile-agent-secondary">{turn.unavailableReason}</p>}
              {turn.directions?.map((item, index) => <p key={index} className="ptc-mobile-agent-secondary">本轮补充：{item.text}</p>)}
              {turn.phase === 'waiting-device' && <p role="status" className="ptc-mobile-agent-secondary">
                等待{mobileAgentPlacementLabel(topic)}重新连接，原请求与材料已保留。</p>}
              {!!turn.artifacts.length && <section className="ptc-mobile-agent-artifacts" aria-label="成果">
                <h3>成果</h3>{turn.artifacts.filter(item => item.version === Math.max(...turn.artifacts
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
              {!turn.messageOnly && !activeWork(turn) && !turn.answerDeleted && <IconButton actionId={`agent.answer.more.${turn.id}`} label="回答更多操作"
                iconId="more-horizontal" emphasis="quiet" onActivate={() => dispatch({ type: 'select-message', id: turn.id })} />}
              {!turn.messageOnly && ['stopped', 'failed'].includes(turn.phase) && (!turn.change || turn.change.status === 'rejected')
                && <Button actionId={`agent.retry.${turn.id}`} label="继续这次请求" emphasis="secondary"
                leading={<Icon iconId="play" size={16} />}
                availability={unavailable(mutationReason || (running ? '先处理当前工作，再继续这次请求。'
                  : topic.archived ? '先恢复话题。' : !model.choices.some(choice => choice.id === turn.modelId) ? '原请求模型已不可用。' : ''))}
                onActivate={() => dispatch({ type: 'retry-turn', id: turn.id })} />}
            </TurnTranscript>
          </div>
        </article>)}
      </ScrollArea>
      </div>
      <div ref={writing} className="ptc-mobile-agent-composer">
        {topic && <MobileAgentQueue topic={topic} model={model} mutationReason={mutationReason} dispatch={dispatch}
          onEdit={id => { dispatch({ type: 'edit-queued', id }); composer.current?.focus(); }} />}
        {!model.modelsAvailable && <div className="ptc-mobile-agent-recovery"><span>账号还没有可用模型。</span>
          <Button actionId="agent.ai.recover" label="AI 设置" emphasis="secondary"
            leading={<Icon iconId="settings" size={16} />} onActivate={() => show('ai')} /></div>}
        {topic?.archived && <Button actionId="agent.topic.restore" label="恢复话题后继续" onActivate={() => dispatch({ type: 'archive-topic' })} />}
        {mobileAgentReadOnlyReason(topic) ? <p role="status" className="ptc-mobile-agent-secondary">
          {mobileAgentReadOnlyReason(topic)}已有过程和成果仍可阅读。</p> : <FieldFrame appearance="composer">
          {edit && <div className="ptc-mobile-agent-queue-edit">
            <span>编辑排队请求</span>
            <IconButton actionId={`agent.queue.remove.${edit.id}`} label="移除这条请求" iconId="delete" iconSize={14}
              emphasis="quiet" density="compact" availability={unavailable(mutationReason)}
              onActivate={() => { dispatch({ type: 'remove-queued', id: edit.id }); composer.current?.focus(); }} />
            <IconButton actionId="agent.queue.edit.cancel" label="取消编辑" iconId="close"
              iconSize={14} emphasis="quiet" density="compact"
              onActivate={() => { dispatch({ type: 'cancel-queue-edit' }); composer.current?.focus(); }} />
          </div>}
          {!!attachments.length && <div className="ptc-mobile-agent-attachments">{attachments.map(file =>
            <div key={file.id}><Icon iconId="file-text" size={16} /><span title={file.name}>{file.name}</span>
              <small title={file.reason}>{file.status === 'ready' ? '就绪' : file.status === 'unknown' ? '待确认' : file.status === 'failed' ? '上传失败' : '上传中'}</small>
              {(file.status === 'failed' || file.status === 'unknown') && <IconButton actionId={`agent.file.retry.${file.id}`}
                label={file.status === 'unknown' ? '确认上传结果' : '重试上传'} iconId="rotate-ccw"
                emphasis="quiet" availability={unavailable(file.retryBlocked ? file.reason || '请移除后重新选择。'
                  : file.size > 10 * 1024 * 1024 ? '文件超过 10 MB，请移除后换一个小文件。' : '')}
                onActivate={() => dispatch({ type: 'retry-attachment', id: file.id })} />}
              <IconButton actionId={`agent.file.remove.${file.id}`} label="移除附件" iconId="close" emphasis="quiet"
                onActivate={() => dispatch({ type: 'remove-attachment', id: file.id })} />
            </div>)}</div>}
          <TextArea ref={composer} aria-label="给 Agent 的请求" placeholder="给 Agent 一个目标…"
            value={draft} framing="embedded" minimumRows={2} maximumRows={4} autoGrow
            onValueChange={value => dispatch({ type: 'draft', value })} />
          <div className="ptc-mobile-agent-composer-actions">
            <Popover open={model.overlay.kind === 'attachments'} density="compact" appearance="glass"
              placement="top" gap={8}
              label="添加附件" className="ptc-mobile-agent-attachment-popover"
              onOpenChange={open => dispatch({ type: 'overlay', value: { kind: open ? 'attachments' : 'none' } })}
              content={<div className="ptc-mobile-agent-attachment-actions" role="group" aria-label="附件选取">
                {onPickMaterial ? <Button actionId="agent.picker.photo" label="照片" aria-label="选择照片"
                  leading={<Icon iconId="image" size={18} />} fullWidth contentAlign="start" emphasis="quiet"
                  availability={unavailable(mutationReason)} onActivate={() => onPickMaterial('photo_library')} />
                  : <FilePickButton actionId="agent.picker.photo" label="照片" aria-label="选择照片"
                  leading={<Icon iconId="image" size={18} />} fullWidth contentAlign="start"
                  emphasis="quiet" multiple accept="image/*" onFiles={onFilesPicked} />}
                <Button actionId="agent.picker.camera" label="拍照" leading={<Icon iconId="camera" size={18} />}
                  fullWidth contentAlign="start" emphasis="quiet"
                  availability={unavailable(onPickMaterial ? mutationReason : '当前无法使用相机，请选择照片或文件。')}
                  onActivate={() => onPickMaterial?.('camera')} />
                {onPickMaterial ? <Button actionId="agent.picker.file" label="文件" aria-label="选择文件"
                  leading={<Icon iconId="file" size={18} />} fullWidth contentAlign="start" emphasis="quiet"
                  availability={unavailable(mutationReason)} onActivate={() => onPickMaterial('document')} />
                  : <FilePickButton actionId="agent.picker.file" label="文件" aria-label="选择文件"
                  leading={<Icon iconId="file" size={18} />} fullWidth contentAlign="start"
                  emphasis="quiet" multiple onFiles={onFilesPicked} />}
              </div>}>
              <IconButton actionId="agent.attach" label="添加附件" iconId="plus" iconSize={16}
                emphasis="quiet" appearance="composer" density="compact" />
            </Popover>
            <ModelPicker model={model} value={modelId} onSelect={value => dispatch({ type: 'model', value })} />
            {running && !edit && <Popover open={stopChoiceOpen} density="compact" appearance="glass"
              placement="top" gap={8} label="停止工作" className="ptc-mobile-agent-stop-popover"
              onOpenChange={open => setStopChoice(open && topic ? { topicId: topic.id, turnId: running.id,
                actorId: model.actor.id, generation: model.actor.generation } : null)}
              content={<div className="ptc-mobile-agent-stop-actions" role="group" aria-label="停止范围">
                <Button actionId="agent.stop.current" emphasis="quiet" fullWidth contentAlign="start"
                  onActivate={() => confirmStop('current')}>
                  <span><strong>停止本轮</strong><small>{topic?.queued.length ? '确认停止后，继续下一条排队请求' : '保留已产生的内容'}</small></span>
                </Button>
                <Button actionId="agent.stop.all" emphasis="quiet" fullWidth contentAlign="start"
                  onActivate={() => confirmStop('all')}>
                  <span><strong>停止全部</strong><small>停止本轮，暂停本话题队列</small></span>
                </Button>
              </div>}>
              <IconButton actionId="agent.stop" label={stopping ? '正在确认停止' : '停止当前工作'}
                iconId="square" iconSize={14} emphasis="quiet" appearance="composer" density="compact"
                availability={unavailable(mutationReason || (stopping ? '等待执行端确认停止。' : ''))} />
            </Popover>}
            <IconButton actionId={edit ? 'agent.queue.edit.save' : 'agent.send'} label={edit ? '保存请求' : '发送'}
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
      <IconButton actionId="agent.notice.close" iconId="close" label="关闭提示" emphasis="quiet"
        onActivate={() => dispatch({ type: 'notice', value: '' })} /></div>}
    <MobileAgentLayers model={model} dispatch={action => {
      forkFocus.current = action.type === 'message-action' && action.intent === 'fork' ? action : null;
      dispatch(action);
    }}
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
      modelPicker={<ModelPicker model={model} value={model.defaultModel} onSelect={value => dispatch({ type: 'default-model', value })} />} />
  </section>;
}
