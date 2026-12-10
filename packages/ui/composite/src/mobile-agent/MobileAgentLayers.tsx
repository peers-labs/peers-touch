import { useId, type ReactNode } from 'react';
import { ActionGroup, Avatar, BottomSheet, Button, CopyButton, DownloadButton, Field, FieldFrame, geometry, Icon, IconButton, Markdown, ScrollArea, Segmented, TerminalSurface, TextArea, TextField } from '@peers-touch/ui';
import { ConversationList } from '../conversation-list/ConversationList';
import type { MobileAgentAction, MobileAgentModel } from './mobile-agent.types';
import { resourceSource } from './MobileAgentPages';
import { MobileAgentMessageActions } from './MobileAgentMessageActions';
import { mobileAgentMessageReason, mobileAgentMessageSelection } from './mobile-agent-message';
import { mobileAgentPlacementLabel, mobileAgentReadOnlyReason } from './mobile-agent-continuation';
import { MobileAgentProcess, MobileAgentProcessDetail } from './MobileAgentProcess';
import { mobileAgentProcessPath } from './mobile-agent-process';
import { mobileAgentVisible, mobileAgentTopicVisible } from './mobile-agent-access';
import { MobileAgentReminderDetail } from './MobileAgentReminders';

interface Props {
  model: MobileAgentModel;
  dispatch: (action: MobileAgentAction) => void;
  modelPicker: ReactNode;
  returnFocus?: () => HTMLElement | null;
}
export function MobileAgentLayers({ model, dispatch, modelPicker, returnFocus }: Props) {
  const managementHintId = useId();
  const { overlay } = model;
  const agent = model.agents.find(item => item.id === model.agentId && mobileAgentVisible(item, model.actor.id));
  const topic = agent ? model.topics.find(item => item.id === model.topicId && item.agentId === agent.id) : undefined;
  const busy = topic?.turns.some(turn => ['running', 'waiting-device', 'stopping', 'approval', 'clarification'].includes(turn.phase));
  const mutationReason = model.offline ? '当前离线。恢复连接后再提交。' : model.confirming ? '先确认原请求是否已提交。' : '';
  const disable = (reason: string) => reason ? { kind: 'disabled' as const, reason } : undefined;
  const close = () => dispatch({ type: 'back' });
  const managementTarget = overlay.kind === 'management'
    ? model.agents.find(item => item.id === overlay.target)?.name || model.tasks.find(item => item.id === overlay.target)?.title
    : undefined;
  const title = overlay.kind === 'approval' ? '允许这次操作？'
      : overlay.kind === 'artifact' ? '成果预览' : overlay.kind === 'ai' ? '账号 AI 设置'
        : overlay.kind === 'rename' ? '修改话题名称' : overlay.kind === 'delete-topic' ? '删除这个话题？'
          : overlay.kind === 'task' ? '提醒安排' : overlay.kind === 'management'
            ? managementTarget ? `调整「${managementTarget}」` : overlay.purpose === 'create' ? '创建助手' : '安排提醒'
              : overlay.kind === 'resource' ? '资料预览' : overlay.kind === 'submitted-material' ? '已提交材料'
                : overlay.kind === 'new-task' ? '新增 Task' : overlay.kind === 'new-agent' ? '新增 Agent'
                  : overlay.kind === 'forward-message' ? '转发给 Agent' : overlay.kind === 'delete-message' ? '删除这条回答？'
                    : overlay.kind === 'turn-details' ? '本轮工作过程'
                      : overlay.kind === 'process-details' ? '操作详情' : '回答操作';
  let content: ReactNode;
  let heading: ReactNode;
  let footer: ReactNode;
  if (overlay.kind === 'new-task') {
    const agents = model.agents.filter(item => mobileAgentVisible(item, model.actor.id));
    content = <>
      <p>选择一个 Agent，开始全新的会话。</p>
      {mutationReason && <p role="status">{mutationReason}</p>}
      <ConversationList items={agents} itemKey={item => item.id} label="选择 Agent" row={item => ({
        actionId: `agent.task.choose.${item.id}`, title: item.name, preview: item.description,
        avatar: <Avatar name={item.name} fallback={item.initial} {...geometry.avatar.catalog} />,
        metadata: !item.enabled ? '已停用' : item.systemOwned ? '内置' : undefined,
        availability: disable(mutationReason || (!item.enabled ? '该 Agent 已停用。请选择可用 Agent。' : '')),
        onOpen: () => dispatch({ type: 'start-task', agentId: item.id }),
      })} />
      {!agents.some(item => item.enabled) && <p>当前没有可用 Agent。请先创建或启用一个 Agent。</p>}
    </>;
    footer = <Button actionId="agent.task.cancel" label="取消" emphasis="quiet" density="compact" onActivate={close} />;
  } else if (overlay.kind === 'new-agent') {
    content = <>
      <Field label="Agent 名称"><TextField aria-label="Agent 名称" value={model.newAgentName}
        onValueChange={value => dispatch({ type: 'field', field: 'newAgentName', value })} /></Field>
      <Field label="用途"><TextField aria-label="Agent 用途" value={model.newAgentDescription}
        onValueChange={value => dispatch({ type: 'field', field: 'newAgentDescription', value })} /></Field>
      <Field label="指令（可选）"><TextArea aria-label="Agent 指令" value={model.newAgentInstructions}
        minimumRows={3} maximumRows={5} autoGrow
        onValueChange={value => dispatch({ type: 'field', field: 'newAgentInstructions', value })} /></Field>
      {mutationReason && <p role="status">{mutationReason}</p>}
      {model.error && <p role="alert">{model.error}</p>}
    </>;
    footer = <><Button actionId="agent.new-agent.cancel" label="取消" emphasis="quiet" density="compact" onActivate={close} />
        <Button actionId="agent.new-agent.save" label="创建" emphasis="primary" density="compact"
          availability={disable(mutationReason || (!model.newAgentName.trim() || !model.newAgentDescription.trim() ? '请填写名称和用途。' : ''))}
          onActivate={() => dispatch({ type: 'create-agent' })} /></>;
  } else if (overlay.kind === 'approval') {
    const turn = topic?.turns.find(item => item.id === overlay.turnId);
    const approval = turn?.approval;
    const reason = mutationReason || mobileAgentReadOnlyReason(topic) || (!turn || turn.phase !== 'approval'
      || !approval || (overlay.toolCallId && overlay.toolCallId !== approval.toolCallId)
      || (overlay.selection && (overlay.selection.topicId !== topic?.id || overlay.selection.actorId !== model.actor.id
        || overlay.selection.generation !== model.actor.generation))
      ? '这次操作已经处理，不能再次决定。'
      : approval.reason || (approval.pending ? '正在确认原决定是否已提交。'
        : turn.approvalExpired ? '确认已过期，请读取最新状态。' : ''));
    content = <>
      <section className="ptc-mobile-agent-layer-section"><h3>{approval?.title ?? '原操作暂不可用'}</h3>
        <p>请核对具体参数。允许仅适用于本次操作。</p>
        <dl><dt>执行端</dt><dd>{mobileAgentPlacementLabel(topic)}</dd></dl>
        {topic?.continuation && !topic.continuation.placement.ready
          && <p role="status">电脑尚未连接。允许后仍会等待原电脑，不会改到手机执行。</p>}</section>
      <details className="ptc-mobile-agent-layer-section"><summary>查看具体操作</summary><pre>{approval?.arguments || '等待读取原参数。'}</pre></details>
      {reason && <p className="ptc-mobile-agent-reason" role="status">{reason}</p>}
      <p className="ptc-mobile-agent-secondary">关闭后仍会等待确认。</p>
    </>;
    footer = <>
        <Button actionId="agent.approval.reject" label="拒绝" emphasis="quiet" density="compact" availability={disable(reason)}
          onActivate={() => dispatch({ type: 'approval', turnId: overlay.turnId, toolCallId: overlay.toolCallId,
            topicId: topic?.id, actorId: model.actor.id, generation: model.actor.generation, allow: false })} />
        {turn?.approvalExpired
          ? <Button actionId="agent.approval.renew" label="读取最新状态" emphasis="primary" density="compact"
            availability={disable(mutationReason)} onActivate={() => dispatch({ type: 'renew-approval' })} />
          : <Button actionId="agent.approval.allow" label="允许一次" emphasis="primary" density="compact" availability={disable(reason)}
            onActivate={() => dispatch({ type: 'approval', turnId: overlay.turnId, toolCallId: overlay.toolCallId,
              topicId: topic?.id, actorId: model.actor.id, generation: model.actor.generation, allow: true })} />}
    </>;
  } else if (overlay.kind === 'artifact') {
    const accessible = [
      ...model.topics.filter(item => mobileAgentTopicVisible(item, model))
        .flatMap(item => item.turns.flatMap(turn => turn.artifacts)),
      ...model.retainedArtifacts.filter(item => item.ownerId === model.actor.id).map(item => item.artifact),
    ];
    const artifact = accessible.find(item => item.id === overlay.artifactId && item.version === overlay.version);
    const versions = [...new Set(accessible.filter(item => item.id === overlay.artifactId).map(item => item.version))].sort((a, b) => a - b);
    if (artifact) {
      heading = <div className="ptc-mobile-agent-artifact-header">
        <strong className="ptc-mobile-agent-filename" title={artifact.name}>{artifact.name}</strong>
        <Segmented label="成果版本" appearance="navigation" density="compact" scrollable value={artifact.version}
          options={versions.map(version => ({ value: version, label: `v${version}` }))}
          onValueChange={version => dispatch({ type: 'overlay', value: { kind: 'artifact', artifactId: artifact.id, version } })} />
      </div>;
      const native = artifact.native;
      const outputReason = artifact.localOnly ? '手机尚未取得文件内容。'
        : native && !native.canOutput ? native.reason || '请在原电脑下载此文件。'
          : native?.busy ? '系统正在处理这份文件。' : model.offline && native ? '连接恢复后再读取这份成果。' : '';
      footer = <ActionGroup label="成果操作" className="ptc-mobile-agent-artifact-actions">
        {native ? <Button actionId="agent.artifact.download" label="下载" leading={<Icon iconId="download" />}
          emphasis="quiet" density="compact" availability={disable(outputReason)}
          onActivate={() => dispatch({ type: 'artifact-output', artifactId: artifact.id, version: artifact.version,
            operation: 'download', actorId: model.actor.id, generation: model.actor.generation })} />
          : <DownloadButton actionId="agent.artifact.download" source={artifact.href} filename={artifact.name}
          appearance="control" label="下载" aria-label={`下载第 ${artifact.version} 版`}
          availability={disable(outputReason)} />}
        <CopyButton key={`${artifact.id}:${artifact.version}`} actionId="agent.artifact.copy" text={artifact.content}
          emphasis="quiet" density="compact" label="复制" copiedLabel="已复制"
          availability={disable(artifact.localOnly ? '手机尚未取得文件内容。'
            : native && (native.state !== 'ready' || native.binary) ? '此文件没有可复制的文字预览。' : '')} />
        <Button actionId="agent.artifact.share" label="分享" leading={<Icon iconId="share-2" />}
          emphasis="quiet" density="compact" availability={disable(native ? outputReason : '当前未接入系统分享，可下载或复制。')}
          onActivate={() => dispatch({ type: 'artifact-output', artifactId: artifact.id, version: artifact.version,
            operation: 'share', actorId: model.actor.id, generation: model.actor.generation })} />
        {native?.sourceTurnId && model.topics.some(item => item.id === native.conversationId
          && mobileAgentTopicVisible(item, model)) && <Button actionId="agent.artifact.origin" label="回到回答"
          emphasis="quiet" density="compact" onActivate={() => dispatch({ type: 'open-topic',
            id: native.conversationId, turnId: native.sourceTurnId })} />}
      </ActionGroup>;
    }
    content = artifact ? <div className="ptc-mobile-agent-artifact-preview">{artifact.localOnly
      ? <p>文件仅在该电脑，尚未可在手机读取。</p>
        : artifact.native?.state === 'unread' || artifact.native?.state === 'loading' ? <p>正在读取所选版本…</p>
          : artifact.native?.state === 'failed' ? <p>{artifact.native.reason || '读取失败。请关闭后重新选择。'}</p>
            : artifact.native?.binary ? <p>此文件没有文字预览。可下载或通过系统分享读取原文件。</p>
              : <Markdown content={artifact.content} />}</div>
      : <p>找不到这份成果。关闭后重新选择。</p>;
  } else if (overlay.kind === 'ai') {
    content = <>
      <p>模型与授权属于当前账号，同一个账号的 Agent 共用目录。</p>
      <section className="ptc-mobile-agent-layer-section"><h3>模型账号</h3><strong>火山方舟</strong>
        <p>{model.modelsAvailable ? '已授权 · 模型目录可用' : '账号已授权，模型目录尚未就绪。'}</p>
      </section>
      {model.modelsAvailable && <section className="ptc-mobile-agent-layer-section"><h3>账号默认模型</h3>{modelPicker}
        <p>话题可以选择自己的模型。修改默认值不改变已提交的工作。</p></section>}
    </>;
    footer = !model.modelsAvailable && <Button actionId="agent.ai.connect" label="同步模型" emphasis="primary" density="compact"
      availability={disable(mutationReason)} onActivate={() => dispatch({ type: 'restore-models' })} />;
  } else if (overlay.kind === 'rename') {
    content = <><Field label="话题名称"><TextField value={model.formName}
      onValueChange={value => dispatch({ type: 'field', field: 'formName', value })} /></Field>
    </>;
    footer = <><Button actionId="agent.rename.cancel" label="取消" emphasis="quiet" density="compact" onActivate={close} />
        <Button actionId="agent.rename.save" label="保存" emphasis="primary" density="compact"
          availability={disable(mutationReason || (!model.formName.trim() ? '名称不能为空。' : ''))}
          onActivate={() => dispatch({ type: 'rename-topic' })} /></>;
  } else if (overlay.kind === 'delete-topic') {
    const reason = mutationReason || (busy ? '还有活动工作，请先处理或停止。' : '');
    content = <><strong>{topic?.title}</strong>
      <p>将移除话题与对话记录。</p>
      <p>成果和账号资料会保留，可从 Agent 目录的「我的成果」打开。</p>{reason && <p role="status">{reason}</p>}
    </>;
    footer = <><Button actionId="agent.delete.cancel" label="取消" emphasis="quiet" density="compact" onActivate={close} />
        <Button actionId="agent.delete.confirm" label="删除" tone="danger" emphasis="primary" density="compact" availability={disable(reason)}
          onActivate={() => dispatch({ type: 'delete-topic' })} /></>;
  } else if (overlay.kind === 'task') {
    const task = model.tasks.find(item => item.id === overlay.taskId && item.ownerId === model.actor.id);
    content = <MobileAgentReminderDetail model={model} task={task} dispatch={dispatch} />;
    const readReason = model.reminderReadback && (model.reminderReadback.detail?.jobId !== task?.id
      || model.reminderReadback.detail?.phase !== 'ready') ? '先读取这条提醒的最新状态。' : '';
    footer = task && <Button actionId="agent.task.ask" label="调整" emphasis="primary" density="compact"
      availability={disable(mutationReason || readReason || (task.status === 'cancelled' ? '提醒已取消。可回到对话创建新的提醒。' : ''))}
      onActivate={() => dispatch({ type: 'prepare-management', purpose: 'task', target: task.id })} />;
  } else if (overlay.kind === 'management') {
    content = <div className="ptc-mobile-agent-management-writing">
      <FieldFrame appearance="composer" className="ptc-mobile-agent-management-input">
        <TextArea aria-label="交给小派的要求" aria-describedby={managementHintId}
          placeholder={managementTarget ? '写下要调整的内容…' : overlay.purpose === 'create' ? '写下助手名称、用途和要求…' : '写下时间和要提醒的事情…'}
          value={model.managementDraft} framing="embedded" density="comfortable"
          minimumRows={4} maximumRows={4} autoGrow
          onValueChange={value => dispatch({ type: 'field', field: 'managementDraft', value })} />
      </FieldFrame>
      <p id={managementHintId}>小派会先给出改动预览，确认后再应用。</p>
    </div>;
    footer = <>
        <Button actionId="agent.management.cancel" label="取消" emphasis="quiet" density="compact" onActivate={close} />
        <Button actionId="agent.management.continue" label="交给小派" emphasis="primary" density="compact"
          availability={disable(mutationReason || (!model.managementDraft.trim() ? '先写下你的要求。' : ''))}
          onActivate={() => dispatch({ type: 'submit-management' })} />
    </>;
  } else if (overlay.kind === 'resource') {
    const resource = model.resources.find(item => item.id === overlay.resourceId
      && (item.ownerId === model.actor.id || item.grantedActorIds.includes(model.actor.id)));
    content = resource ? <>
      <strong>{resource.label}</strong><p>{resourceSource(resource, model.actor.id)}</p><Markdown content={resource.content} />
    </> : <p>这份资料已不可访问。</p>;
  } else if (overlay.kind === 'submitted-material') {
    const source = model.topics.find(item => item.id === overlay.topicId
      && mobileAgentTopicVisible(item, model));
    const turn = source?.turns.find(item => item.id === overlay.turnId);
    const file = turn?.attachments?.find(item => item.id === overlay.fileId);
    const readable = file && (!file.resourceId || model.resources.some(item => item.id === file.resourceId
      && (item.ownerId === model.actor.id || item.grantedActorIds.includes(model.actor.id))));
    content = readable ? <>
      <strong>{file.name}</strong><p>用于「{turn!.request}」 · 提交时的内容</p>
      {file.contentSnapshot !== undefined ? <Markdown content={file.contentSnapshot || '这份文本材料内容为空。'} />
        : <p>已保留文件名称和大小。当前浏览器原型无法预览这份文件的内容。</p>}
    </> : <p>这份材料已不可访问。</p>;
  } else if (overlay.kind === 'message-actions') {
    content = <MobileAgentMessageActions model={model} selection={overlay} dispatch={dispatch} />;
  } else if (overlay.kind === 'forward-message') {
    const source = mobileAgentMessageSelection(model, overlay);
    const reason = mobileAgentMessageReason(model, overlay, 'forward') || (!model.modelsAvailable
      || !model.choices.some(item => item.id === model.defaultModel) ? '账号默认模型已不可用，请先打开 AI 设置。' : '');
    const targets = model.agents.filter(item => item.id !== source?.agent.id && mobileAgentVisible(item, model.actor.id));
    content = <>
      <p>选择一个 Agent，将这轮请求与回答交给它的全新会话。</p>
      {reason && <p role="status">{reason}</p>}
      {source && <blockquote className="ptc-mobile-agent-forward-preview">{source.turn.output}</blockquote>}
      {!targets.length && <p>当前没有其他 Agent。可先回到 Agents 列表创建。</p>}
      <ConversationList items={targets} itemKey={item => item.id} label="转发给 Agent" row={item => ({
        actionId: `agent.answer.forward-to.${item.id}`, title: item.name, preview: item.description,
        avatar: <Avatar name={item.name} fallback={item.initial} {...geometry.avatar.catalog} />,
        metadata: item.enabled ? undefined : '已停用',
        availability: disable(reason || (!item.enabled ? '该 Agent 已停用。请选择可用 Agent。' : '')),
        onOpen: () => dispatch({ type: 'message-action', ...overlay, intent: 'forward', targetAgentId: item.id }),
      })} />
    </>;
    footer = <Button actionId="agent.answer.forward.cancel" label="返回" emphasis="quiet" density="compact"
      onActivate={() => dispatch({ type: 'overlay', value: { ...overlay, kind: 'message-actions' } })} />;
  } else if (overlay.kind === 'delete-message') {
    const source = mobileAgentMessageSelection(model, overlay);
    const reason = mobileAgentMessageReason(model, overlay, 'delete');
    content = <>
      <p>仅删除这条回答的正文。原请求、工作过程、已生成的成果和后续轮次会保留。</p>
      {source && <blockquote className="ptc-mobile-agent-forward-preview">{source.turn.output}</blockquote>}
      {reason && <p role="status">{reason}</p>}
    </>;
    footer = <>
        <Button actionId="agent.answer.delete.cancel" label="取消" emphasis="quiet" density="compact" onActivate={() =>
          dispatch({ type: 'overlay', value: { ...overlay, kind: 'message-actions' } })} />
        <Button actionId="agent.answer.delete.confirm" label="删除" tone="danger" emphasis="primary" density="compact"
          availability={disable(reason)} onActivate={() => dispatch({ type: 'message-action', ...overlay, intent: 'delete' })} />
    </>;
  } else if (overlay.kind === 'turn-details') {
    const source = mobileAgentMessageSelection(model, overlay);
    content = source ? <>
      <section className="ptc-mobile-agent-layer-section"><h3>原请求</h3><p>{source.turn.request}</p></section>
      <section className="ptc-mobile-agent-layer-section"><h3>工作 {source.turn.seconds} 秒</h3>
        <MobileAgentProcess records={source.turn.process} sample={source.turn.processOrigin === 'sample'}
          onSelect={entry => dispatch({ type: 'overlay', value: { ...overlay, kind: 'process-details',
            processId: entry.id, returnTo: 'turn-details' } })} /></section>
      {source.turn.receipt && <p>操作回执：{source.turn.receipt.label}</p>}
    </> : <p role="status">这条回答已不可访问。请关闭后重新选择。</p>;
    footer = source && <Button actionId="agent.answer.process.back" label="返回" emphasis="quiet" density="compact"
      onActivate={() => dispatch({ type: 'overlay', value: { ...overlay, kind: 'message-actions' } })} />;
  } else if (overlay.kind === 'process-details') {
    const source = mobileAgentMessageSelection(model, overlay);
    const path = source ? mobileAgentProcessPath(source.turn.process, overlay.processId) : [];
    const entry = path[path.length - 1];
    const parent = path[path.length - 2];
    content = entry ? <>
      {source?.turn.processOrigin === 'sample' && <small className="ptc-mobile-agent-secondary">原型样例</small>}
      {parent && <Button actionId="agent.process.parent" label={`返回${parent.title}`} emphasis="quiet"
        leading={<Icon iconId="arrow-left" size={16} />} contentAlign="start"
        onActivate={() => dispatch({ type: 'overlay', value: { ...overlay, processId: parent.id } })} />}
      <MobileAgentProcessDetail key={entry.id} entry={entry} onSelect={child =>
        dispatch({ type: 'overlay', value: { ...overlay, processId: child.id } })} />
      {entry.source && model.toolReadback
        && entry.source.conversationId === model.toolReadback.conversationId
        && entry.source.turnId === model.toolReadback.turnId && entry.source.attemptId === model.toolReadback.attemptId
        && entry.source.toolCallId === model.toolReadback.toolCallId && entry.source.sequence === model.toolReadback.sequence
        && <section className="ptc-mobile-agent-layer-section">
          {model.toolReadback.phase === 'loading' ? <p role="status">正在读取原工具会话…</p> : <>
            {model.toolReadback.facts.map(fact => <p key={fact}>{fact}</p>)}
            {model.toolReadback.error && <p role="alert">{model.toolReadback.error}</p>}
            {model.toolReadback.output && <TerminalSurface
              lines={[{ id: entry.id, stream: 'stdout', text: model.toolReadback.output.text }]}
              status={model.toolReadback.output.status} exitCode={model.toolReadback.output.exitCode}
              runningLabel="进行中" exitedLabel="已退出" killedLabel="已停止" unknownLabel="执行状态未提供"
              exitLabel="退出码" emptyLabel="此游标之后尚无输出" maxHeight={220} />}
            {model.toolReadback.output?.truncated && <p>原终端已截断较早的输出，当前片段保留原游标。</p>}
            <Button actionId="agent.process.refresh" label={model.toolReadback.phase === 'failed' ? '重试读取' : '读取最新状态'}
              emphasis="secondary" density="compact" leading={<Icon iconId="refresh-cw" size={16} />}
              onActivate={() => dispatch({ type: 'tool-view-read', ...overlay, mode: 'refresh' })} />
            {model.toolReadback.output && <Button actionId="agent.process.next" label="读取后续输出" emphasis="quiet" density="compact"
              onActivate={() => dispatch({ type: 'tool-view-read', ...overlay, mode: 'next' })} />}
          </>}
        </section>}
    </> : <p role="status">这条执行记录已不可访问。请关闭后重新选择。</p>;
    footer = overlay.returnTo === 'turn-details' && <Button actionId="agent.process.return"
      label="返回工作过程" emphasis="quiet" density="compact"
      onActivate={() => dispatch({ type: 'overlay', value: { kind: 'turn-details', turnId: overlay.turnId,
        topicId: overlay.topicId, actorId: overlay.actorId, generation: overlay.generation } })} />;
  }
  return <BottomSheet open={overlay.kind !== 'none' && overlay.kind !== 'attachments'}
    title={overlay.kind === 'management'
      ? <span className="ptc-mobile-agent-management-title" title={title}>{title}</span> : title}
    label={title} onDismiss={close}
    returnFocus={returnFocus} footer={footer}
    data-agent-layer-kind={overlay.kind}
    className="ptc-mobile-agent-layer">
    <IconButton actionId="agent.layer.close" iconId="close" label="关闭浮层" emphasis="quiet"
      className="ptc-mobile-agent-layer-close" onActivate={close} />
    {heading}
    <ScrollArea className="ptc-mobile-agent-layer-scroll" scrollbarVisibility="activity"
      gutterAlignment={overlay.kind === 'management' ? 'symmetric' : 'end'}>{content}</ScrollArea>
  </BottomSheet>;
}
