import { useId, type ReactNode } from 'react';
import { ActionGroup, Avatar, BottomSheet, Button, CopyButton, DownloadButton, Field, FieldFrame, geometry, Icon, IconButton, Markdown, ScrollArea, Segmented, TextArea, TextField } from '@peers-touch/ui';
import { TerminalSurface } from '../transcript/terminal';
import { ConversationList } from '../conversation-list/ConversationList';
import type { CompositeTranslate } from '../i18n';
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
  t: CompositeTranslate;
  returnFocus?: () => HTMLElement | null;
}
export function MobileAgentLayers({ model, dispatch, modelPicker, returnFocus, t }: Props) {
  const managementHintId = useId();
  const { overlay } = model;
  const agent = model.agents.find(item => item.id === model.agentId && mobileAgentVisible(item, model.actor.id));
  const topic = agent ? model.topics.find(item => item.id === model.topicId && item.agentId === agent.id) : undefined;
  const busy = topic?.turns.some(turn => ['running', 'waiting-device', 'stopping', 'approval', 'clarification'].includes(turn.phase));
  const mutationReason = model.offline ? t('mobile.agent.ui.reason.offlineSubmit') : model.confirming ? t('mobile.agent.ui.reason.confirmRequestFirst') : '';
  const disable = (reason: string) => reason ? { kind: 'disabled' as const, reason } : undefined;
  const close = () => dispatch({ type: 'back' });
  const managementTarget = overlay.kind === 'management'
    ? model.agents.find(item => item.id === overlay.target)?.name || model.tasks.find(item => item.id === overlay.target)?.title
    : undefined;
  const title = overlay.kind === 'approval' ? t('mobile.agent.ui.layers.titleApproval')
      : overlay.kind === 'artifact' ? t('mobile.agent.ui.layers.titleArtifact') : overlay.kind === 'ai' ? t('mobile.agent.ui.layers.titleAi')
        : overlay.kind === 'rename' ? t('mobile.agent.ui.common.renameTopic') : overlay.kind === 'delete-topic' ? t('mobile.agent.ui.layers.titleDeleteTopic')
          : overlay.kind === 'task' ? t('mobile.agent.ui.layers.titleTask') : overlay.kind === 'management'
            ? managementTarget ? t('mobile.agent.ui.layers.managementAdjust', { target: managementTarget }) : overlay.purpose === 'create' ? t('mobile.agent.ui.layers.titleCreateAgent') : t('mobile.agent.ui.layers.titleScheduleReminder')
              : overlay.kind === 'resource' ? t('mobile.agent.ui.layers.titleResource') : overlay.kind === 'submitted-material' ? t('mobile.agent.ui.pages.submittedMaterials')
                : overlay.kind === 'new-task' ? t('mobile.agent.ui.common.newTask') : overlay.kind === 'new-agent' ? t('mobile.agent.ui.common.newAgent')
                  : overlay.kind === 'forward-message' ? t('mobile.agent.ui.actions.forward') : overlay.kind === 'delete-message' ? t('mobile.agent.ui.layers.titleDeleteMessage')
                    : overlay.kind === 'turn-details' ? t('mobile.agent.ui.layers.titleTurnDetails')
                      : overlay.kind === 'process-details' ? t('mobile.agent.ui.layers.titleProcessDetails') : t('mobile.agent.ui.layers.titleMessageActions');
  let content: ReactNode;
  let heading: ReactNode;
  let footer: ReactNode;
  if (overlay.kind === 'new-task') {
    const agents = model.agents.filter(item => mobileAgentVisible(item, model.actor.id));
    content = <>
      <p>{t('mobile.agent.ui.layers.newTaskHint')}</p>
      {mutationReason && <p role="status">{mutationReason}</p>}
      <ConversationList items={agents} itemKey={item => item.id} label={t('mobile.agent.ui.layers.chooseAgent')} row={item => ({
        actionId: `agent.task.choose.${item.id}`, title: item.name, preview: item.description,
        avatar: <Avatar name={item.name} fallback={item.initial} {...geometry.avatar.catalog} />,
        metadata: !item.enabled ? t('mobile.agent.ui.common.disabled') : item.systemOwned ? t('mobile.agent.ui.common.builtIn') : undefined,
        availability: disable(mutationReason || (!item.enabled ? t('mobile.agent.ui.reason.agentDisabledChoose') : '')),
        onOpen: () => dispatch({ type: 'start-task', agentId: item.id }),
      })} />
      {!agents.some(item => item.enabled) && <p>{t('mobile.agent.ui.layers.noAvailableAgents')}</p>}
    </>;
    footer = <Button actionId="agent.task.cancel" label={t('mobile.agent.ui.common.cancel')} emphasis="quiet" density="compact" onActivate={close} />;
  } else if (overlay.kind === 'new-agent') {
    content = <>
      <Field label={t('mobile.agent.ui.layers.agentName')}><TextField aria-label={t('mobile.agent.ui.layers.agentName')} value={model.newAgentName}
        onValueChange={value => dispatch({ type: 'field', field: 'newAgentName', value })} /></Field>
      <Field label={t('mobile.agent.ui.layers.agentPurpose')}><TextField aria-label={t('mobile.agent.ui.layers.agentPurpose')} value={model.newAgentDescription}
        onValueChange={value => dispatch({ type: 'field', field: 'newAgentDescription', value })} /></Field>
      <Field label={t('mobile.agent.ui.layers.agentInstructions')}><TextArea aria-label={t('mobile.agent.ui.layers.agentInstructions')} value={model.newAgentInstructions}
        minimumRows={3} maximumRows={5} autoGrow
        onValueChange={value => dispatch({ type: 'field', field: 'newAgentInstructions', value })} /></Field>
      {mutationReason && <p role="status">{mutationReason}</p>}
      {model.error && <p role="alert">{model.error}</p>}
    </>;
    footer = <><Button actionId="agent.new-agent.cancel" label={t('mobile.agent.ui.common.cancel')} emphasis="quiet" density="compact" onActivate={close} />
        <Button actionId="agent.new-agent.save" label={t('mobile.agent.ui.common.create')} emphasis="primary" density="compact"
          availability={disable(mutationReason || (!model.newAgentName.trim() || !model.newAgentDescription.trim() ? t('mobile.agent.ui.reason.namePurposeRequired') : ''))}
          onActivate={() => dispatch({ type: 'create-agent' })} /></>;
  } else if (overlay.kind === 'approval') {
    const turn = topic?.turns.find(item => item.id === overlay.turnId);
    const approval = turn?.approval;
    const reason = mutationReason || mobileAgentReadOnlyReason(topic) || (!turn || turn.phase !== 'approval'
      || !approval || (overlay.toolCallId && overlay.toolCallId !== approval.toolCallId)
      || (overlay.selection && (overlay.selection.topicId !== topic?.id || overlay.selection.actorId !== model.actor.id
        || overlay.selection.generation !== model.actor.generation))
      ? t('mobile.agent.ui.layers.approvalHandled')
      : approval.reason || (approval.pending ? t('mobile.agent.ui.reason.confirmDecisionFirst')
        : turn.approvalExpired ? t('mobile.agent.ui.reason.decisionExpiredRead') : ''));
    content = <>
      <section className="ptc-mobile-agent-layer-section"><h3>{approval?.title ?? t('mobile.agent.ui.layers.approvalTitleFallback')}</h3>
        <p>{t('mobile.agent.ui.layers.approvalCheckParams')}</p>
        <dl><dt>{t('mobile.agent.ui.layers.fieldExecutor')}</dt><dd>{mobileAgentPlacementLabel(topic)}</dd></dl>
        {topic?.continuation && !topic.continuation.placement.ready
          && <p role="status">{t('mobile.agent.ui.layers.approvalPcOffline')}</p>}</section>
      <details className="ptc-mobile-agent-layer-section"><summary>{t('mobile.agent.ui.layers.viewDetails')}</summary><pre>{approval?.arguments || t('mobile.agent.ui.layers.waitingArguments')}</pre></details>
      {reason && <p className="ptc-mobile-agent-reason" role="status">{reason}</p>}
      <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.layers.closeStillWaiting')}</p>
    </>;
    footer = <>
        <Button actionId="agent.approval.reject" label={t('mobile.agent.ui.common.reject')} emphasis="quiet" density="compact" availability={disable(reason)}
          onActivate={() => dispatch({ type: 'approval', turnId: overlay.turnId, toolCallId: overlay.toolCallId,
            topicId: topic?.id, actorId: model.actor.id, generation: model.actor.generation, allow: false })} />
        {turn?.approvalExpired
          ? <Button actionId="agent.approval.renew" label={t('mobile.agent.ui.layers.readLatestStatus')} emphasis="primary" density="compact"
            availability={disable(mutationReason)} onActivate={() => dispatch({ type: 'renew-approval' })} />
          : <Button actionId="agent.approval.allow" label={t('mobile.agent.ui.layers.allowOnce')} emphasis="primary" density="compact" availability={disable(reason)}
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
        <Segmented label={t('mobile.agent.ui.layers.artifactVersions')} appearance="navigation" density="compact" scrollable value={artifact.version}
          options={versions.map(version => ({ value: version, label: `v${version}` }))}
          onValueChange={version => dispatch({ type: 'overlay', value: { kind: 'artifact', artifactId: artifact.id, version } })} />
      </div>;
      const native = artifact.native;
      const outputReason = artifact.localOnly ? t('mobile.agent.ui.layers.artifactLocalOnly')
        : native && !native.canOutput ? native.reason || t('mobile.agent.ui.layers.artifactDownloadOnPc')
          : native?.busy ? t('mobile.agent.ui.layers.artifactBusy') : model.offline && native ? t('mobile.agent.ui.layers.artifactOffline') : '';
      footer = <ActionGroup label={t('mobile.agent.ui.layers.artifactActions')} className="ptc-mobile-agent-artifact-actions">
        {native ? <Button actionId="agent.artifact.download" label={t('mobile.agent.ui.common.download')} leading={<Icon iconId="download" />}
          emphasis="quiet" density="compact" availability={disable(outputReason)}
          onActivate={() => dispatch({ type: 'artifact-output', artifactId: artifact.id, version: artifact.version,
            operation: 'download', actorId: model.actor.id, generation: model.actor.generation })} />
          : <DownloadButton actionId="agent.artifact.download" source={artifact.href} filename={artifact.name}
          appearance="control" label={t('mobile.agent.ui.common.download')} aria-label={t('mobile.agent.ui.layers.downloadVersionAria', { version: artifact.version })}
          availability={disable(outputReason)} />}
        <CopyButton key={`${artifact.id}:${artifact.version}`} actionId="agent.artifact.copy" text={artifact.content}
          emphasis="quiet" density="compact" label={t('mobile.agent.ui.common.copy')} copiedLabel={t('mobile.agent.ui.common.copied')}
          availability={disable(artifact.localOnly ? t('mobile.agent.ui.layers.artifactLocalOnly')
            : native && (native.state !== 'ready' || native.binary) ? t('mobile.agent.ui.layers.noCopyableText') : '')} />
        <Button actionId="agent.artifact.share" label={t('mobile.agent.ui.common.share')} leading={<Icon iconId="share-2" />}
          emphasis="quiet" density="compact" availability={disable(native ? outputReason : t('mobile.agent.ui.layers.shareUnavailable'))}
          onActivate={() => dispatch({ type: 'artifact-output', artifactId: artifact.id, version: artifact.version,
            operation: 'share', actorId: model.actor.id, generation: model.actor.generation })} />
        {native?.sourceTurnId && model.topics.some(item => item.id === native.conversationId
          && mobileAgentTopicVisible(item, model)) && <Button actionId="agent.artifact.origin" label={t('mobile.agent.ui.layers.backToAnswer')}
          emphasis="quiet" density="compact" onActivate={() => dispatch({ type: 'open-topic',
            id: native.conversationId, turnId: native.sourceTurnId })} />}
      </ActionGroup>;
    }
    content = artifact ? <div className="ptc-mobile-agent-artifact-preview">{artifact.localOnly
      ? <p>{t('mobile.agent.ui.layers.fileOnPcOnly')}</p>
        : artifact.native?.state === 'unread' || artifact.native?.state === 'loading' ? <p>{t('mobile.agent.ui.layers.readingVersion')}</p>
          : artifact.native?.state === 'failed' ? <p>{artifact.native.reason || t('mobile.agent.ui.layers.readFailed')}</p>
            : artifact.native?.binary ? <p>{t('mobile.agent.ui.layers.binaryNoPreview')}</p>
              : <Markdown content={artifact.content} />}</div>
      : <p>{t('mobile.agent.ui.layers.artifactNotFound')}</p>;
  } else if (overlay.kind === 'ai') {
    content = <>
      <p>{t('mobile.agent.ui.layers.aiAccountSharing')}</p>
      <section className="ptc-mobile-agent-layer-section"><h3>{t('mobile.agent.ui.layers.modelAccount')}</h3><strong>{t('mobile.agent.ui.layers.volcengineArk')}</strong>
        <p>{model.modelsAvailable ? t('mobile.agent.ui.layers.modelCatalogReady') : t('mobile.agent.ui.layers.modelCatalogNotReady')}</p>
      </section>
      {model.modelsAvailable && <section className="ptc-mobile-agent-layer-section"><h3>{t('mobile.agent.ui.layers.defaultModel')}</h3>{modelPicker}
        <p>{t('mobile.agent.ui.layers.defaultModelHint')}</p></section>}
    </>;
    footer = !model.modelsAvailable && <Button actionId="agent.ai.connect" label={t('mobile.agent.ui.layers.syncModels')} emphasis="primary" density="compact"
      availability={disable(mutationReason)} onActivate={() => dispatch({ type: 'restore-models' })} />;
  } else if (overlay.kind === 'rename') {
    content = <><Field label={t('mobile.agent.ui.layers.topicName')}><TextField value={model.formName}
      onValueChange={value => dispatch({ type: 'field', field: 'formName', value })} /></Field>
    </>;
    footer = <><Button actionId="agent.rename.cancel" label={t('mobile.agent.ui.common.cancel')} emphasis="quiet" density="compact" onActivate={close} />
        <Button actionId="agent.rename.save" label={t('mobile.agent.ui.common.save')} emphasis="primary" density="compact"
          availability={disable(mutationReason || (!model.formName.trim() ? t('mobile.agent.ui.reason.nameRequired') : ''))}
          onActivate={() => dispatch({ type: 'rename-topic' })} /></>;
  } else if (overlay.kind === 'delete-topic') {
    const reason = mutationReason || (busy ? t('mobile.agent.ui.layers.busyDeleteReason') : '');
    content = <><strong>{topic?.title}</strong>
      <p>{t('mobile.agent.ui.layers.deleteTopicWillRemove')}</p>
      <p>{t('mobile.agent.ui.layers.deleteTopicRetainHint')}</p>{reason && <p role="status">{reason}</p>}
    </>;
    footer = <><Button actionId="agent.delete.cancel" label={t('mobile.agent.ui.common.cancel')} emphasis="quiet" density="compact" onActivate={close} />
        <Button actionId="agent.delete.confirm" label={t('mobile.agent.ui.common.delete')} tone="danger" emphasis="primary" density="compact" availability={disable(reason)}
          onActivate={() => dispatch({ type: 'delete-topic' })} /></>;
  } else if (overlay.kind === 'task') {
    const task = model.tasks.find(item => item.id === overlay.taskId && item.ownerId === model.actor.id);
    content = <MobileAgentReminderDetail model={model} task={task} dispatch={dispatch} t={t} />;
    const readReason = model.reminderReadback && (model.reminderReadback.detail?.jobId !== task?.id
      || model.reminderReadback.detail?.phase !== 'ready') ? t('mobile.agent.ui.layers.readReminderLatest') : '';
    footer = task && <Button actionId="agent.task.ask" label={t('mobile.agent.ui.common.adjust')} emphasis="primary" density="compact"
      availability={disable(mutationReason || readReason || (task.status === 'cancelled' ? t('mobile.agent.ui.layers.reminderCancelledAdjust') : ''))}
      onActivate={() => dispatch({ type: 'prepare-management', purpose: 'task', target: task.id })} />;
  } else if (overlay.kind === 'management') {
    content = <div className="ptc-mobile-agent-management-writing">
      <FieldFrame appearance="composer" className="ptc-mobile-agent-management-input">
        <TextArea aria-label={t('mobile.agent.ui.layers.managementAria')} aria-describedby={managementHintId}
          placeholder={managementTarget ? t('mobile.agent.ui.layers.managementPlaceholderAdjust') : overlay.purpose === 'create' ? t('mobile.agent.ui.layers.managementPlaceholderCreate') : t('mobile.agent.ui.layers.managementPlaceholderReminder')}
          value={model.managementDraft} framing="embedded" density="comfortable"
          minimumRows={4} maximumRows={4} autoGrow
          onValueChange={value => dispatch({ type: 'field', field: 'managementDraft', value })} />
      </FieldFrame>
      <p id={managementHintId}>{t('mobile.agent.ui.layers.managementHint')}</p>
    </div>;
    footer = <>
        <Button actionId="agent.management.cancel" label={t('mobile.agent.ui.common.cancel')} emphasis="quiet" density="compact" onActivate={close} />
        <Button actionId="agent.management.continue" label={t('mobile.agent.ui.layers.submitToPeer')} emphasis="primary" density="compact"
          availability={disable(mutationReason || (!model.managementDraft.trim() ? t('mobile.agent.ui.reason.managementRequired') : ''))}
          onActivate={() => dispatch({ type: 'submit-management' })} />
    </>;
  } else if (overlay.kind === 'resource') {
    const resource = model.resources.find(item => item.id === overlay.resourceId
      && (item.ownerId === model.actor.id || item.grantedActorIds.includes(model.actor.id)));
    content = resource ? <>
      <strong>{resource.label}</strong><p>{resourceSource(resource, model.actor.id, t)}</p><Markdown content={resource.content} />
    </> : <p>{t('mobile.agent.ui.layers.resourceUnavailable')}</p>;
  } else if (overlay.kind === 'submitted-material') {
    const source = model.topics.find(item => item.id === overlay.topicId
      && mobileAgentTopicVisible(item, model));
    const turn = source?.turns.find(item => item.id === overlay.turnId);
    const file = turn?.attachments?.find(item => item.id === overlay.fileId);
    const readable = file && (!file.resourceId || model.resources.some(item => item.id === file.resourceId
      && (item.ownerId === model.actor.id || item.grantedActorIds.includes(model.actor.id))));
    content = readable ? <>
      <strong>{file.name}</strong><p>{t('mobile.agent.ui.layers.submittedForRequest', { request: turn!.request })}</p>
      {file.contentSnapshot !== undefined ? <Markdown content={file.contentSnapshot || t('mobile.agent.ui.layers.emptyTextMaterial')} />
        : <p>{t('mobile.agent.ui.layers.fileMetadataOnly')}</p>}
    </> : <p>{t('mobile.agent.ui.layers.materialUnavailable')}</p>;
  } else if (overlay.kind === 'message-actions') {
    content = <MobileAgentMessageActions model={model} selection={overlay} dispatch={dispatch} t={t} />;
  } else if (overlay.kind === 'forward-message') {
    const source = mobileAgentMessageSelection(model, overlay);
    const reason = mobileAgentMessageReason(model, overlay, 'forward') || (!model.modelsAvailable
      || !model.choices.some(item => item.id === model.defaultModel) ? t('mobile.agent.ui.reason.defaultModelUnavailable') : '');
    const targets = model.agents.filter(item => item.id !== source?.agent.id && mobileAgentVisible(item, model.actor.id));
    content = <>
      <p>{t('mobile.agent.ui.layers.forwardHint')}</p>
      {reason && <p role="status">{reason}</p>}
      {source && <blockquote className="ptc-mobile-agent-forward-preview">{source.turn.output}</blockquote>}
      {!targets.length && <p>{t('mobile.agent.ui.layers.noOtherAgents')}</p>}
      <ConversationList items={targets} itemKey={item => item.id} label={t('mobile.agent.ui.actions.forward')} row={item => ({
        actionId: `agent.answer.forward-to.${item.id}`, title: item.name, preview: item.description,
        avatar: <Avatar name={item.name} fallback={item.initial} {...geometry.avatar.catalog} />,
        metadata: item.enabled ? undefined : t('mobile.agent.ui.common.disabled'),
        availability: disable(reason || (!item.enabled ? t('mobile.agent.ui.reason.agentDisabledChoose') : '')),
        onOpen: () => dispatch({ type: 'message-action', ...overlay, intent: 'forward', targetAgentId: item.id }),
      })} />
    </>;
    footer = <Button actionId="agent.answer.forward.cancel" label={t('mobile.agent.ui.common.back')} emphasis="quiet" density="compact"
      onActivate={() => dispatch({ type: 'overlay', value: { ...overlay, kind: 'message-actions' } })} />;
  } else if (overlay.kind === 'delete-message') {
    const source = mobileAgentMessageSelection(model, overlay);
    const reason = mobileAgentMessageReason(model, overlay, 'delete');
    content = <>
      <p>{t('mobile.agent.ui.layers.deleteMessageHint')}</p>
      {source && <blockquote className="ptc-mobile-agent-forward-preview">{source.turn.output}</blockquote>}
      {reason && <p role="status">{reason}</p>}
    </>;
    footer = <>
        <Button actionId="agent.answer.delete.cancel" label={t('mobile.agent.ui.common.cancel')} emphasis="quiet" density="compact" onActivate={() =>
          dispatch({ type: 'overlay', value: { ...overlay, kind: 'message-actions' } })} />
        <Button actionId="agent.answer.delete.confirm" label={t('mobile.agent.ui.common.delete')} tone="danger" emphasis="primary" density="compact"
          availability={disable(reason)} onActivate={() => dispatch({ type: 'message-action', ...overlay, intent: 'delete' })} />
    </>;
  } else if (overlay.kind === 'turn-details') {
    const source = mobileAgentMessageSelection(model, overlay);
    content = source ? <>
      <section className="ptc-mobile-agent-layer-section"><h3>{t('mobile.agent.ui.layers.originalRequest')}</h3><p>{source.turn.request}</p></section>
      <section className="ptc-mobile-agent-layer-section"><h3>{t('mobile.agent.ui.layers.workSeconds', { seconds: source.turn.seconds })}</h3>
        <MobileAgentProcess records={source.turn.process} sample={source.turn.processOrigin === 'sample'} t={t}
          onSelect={entry => dispatch({ type: 'overlay', value: { ...overlay, kind: 'process-details',
            processId: entry.id, returnTo: 'turn-details' } })} /></section>
      {source.turn.receipt && <p>{t('mobile.agent.ui.layers.receiptPrefix')}{source.turn.receipt.label}</p>}
    </> : <p role="status">{t('mobile.agent.ui.actions.answerUnavailable')}</p>;
    footer = source && <Button actionId="agent.answer.process.back" label={t('mobile.agent.ui.common.back')} emphasis="quiet" density="compact"
      onActivate={() => dispatch({ type: 'overlay', value: { ...overlay, kind: 'message-actions' } })} />;
  } else if (overlay.kind === 'process-details') {
    const source = mobileAgentMessageSelection(model, overlay);
    const path = source ? mobileAgentProcessPath(source.turn.process, overlay.processId) : [];
    const entry = path[path.length - 1];
    const parent = path[path.length - 2];
    content = entry ? <>
      {source?.turn.processOrigin === 'sample' && <small className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.process.sampleBadge')}</small>}
      {parent && <Button actionId="agent.process.parent" label={t('mobile.agent.ui.layers.backToParent', { title: parent.title })} emphasis="quiet"
        leading={<Icon iconId="arrow-left" size={16} />} contentAlign="start"
        onActivate={() => dispatch({ type: 'overlay', value: { ...overlay, processId: parent.id } })} />}
      <MobileAgentProcessDetail key={entry.id} entry={entry} t={t} onSelect={child =>
        dispatch({ type: 'overlay', value: { ...overlay, processId: child.id } })} />
      {entry.source && model.toolReadback
        && entry.source.conversationId === model.toolReadback.conversationId
        && entry.source.turnId === model.toolReadback.turnId && entry.source.attemptId === model.toolReadback.attemptId
        && entry.source.toolCallId === model.toolReadback.toolCallId && entry.source.sequence === model.toolReadback.sequence
        && <section className="ptc-mobile-agent-layer-section">
          {model.toolReadback.phase === 'loading' ? <p role="status">{t('mobile.agent.ui.layers.readingToolSession')}</p> : <>
            {model.toolReadback.facts.map(fact => <p key={fact}>{fact}</p>)}
            {model.toolReadback.error && <p role="alert">{model.toolReadback.error}</p>}
            {model.toolReadback.output && <TerminalSurface
              lines={[{ id: entry.id, stream: 'stdout', text: model.toolReadback.output.text }]}
              status={model.toolReadback.output.status} exitCode={model.toolReadback.output.exitCode}
              runningLabel={t('mobile.agent.ui.process.running')} exitedLabel={t('mobile.agent.ui.process.exited')} killedLabel={t('mobile.agent.ui.process.killed')} unknownLabel={t('mobile.agent.ui.process.statusUnknown')}
              exitLabel={t('mobile.agent.ui.process.exitCode')} emptyLabel={t('mobile.agent.ui.process.emptyAfterCursor')} maxHeight={220} />}
            {model.toolReadback.output?.truncated && <p>{t('mobile.agent.ui.layers.terminalTruncated')}</p>}
            <Button actionId="agent.process.refresh" label={model.toolReadback.phase === 'failed' ? t('mobile.agent.ui.layers.retryRead') : t('mobile.agent.ui.layers.readLatest')}
              emphasis="secondary" density="compact" leading={<Icon iconId="refresh-cw" size={16} />}
              onActivate={() => dispatch({ type: 'tool-view-read', ...overlay, mode: 'refresh' })} />
            {model.toolReadback.output && <Button actionId="agent.process.next" label={t('mobile.agent.ui.layers.readNextOutput')} emphasis="quiet" density="compact"
              onActivate={() => dispatch({ type: 'tool-view-read', ...overlay, mode: 'next' })} />}
          </>}
        </section>}
    </> : <p role="status">{t('mobile.agent.ui.layers.processRecordUnavailable')}</p>;
    footer = overlay.returnTo === 'turn-details' && <Button actionId="agent.process.return"
      label={t('mobile.agent.ui.layers.backToProcess')} emphasis="quiet" density="compact"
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
    <IconButton actionId="agent.layer.close" iconId="close" label={t('mobile.agent.ui.layers.closeLayer')} emphasis="quiet"
      className="ptc-mobile-agent-layer-close" onActivate={close} />
    {heading}
    <ScrollArea className="ptc-mobile-agent-layer-scroll" scrollbarVisibility="activity"
      gutterAlignment={overlay.kind === 'management' ? 'symmetric' : 'end'}>{content}</ScrollArea>
  </BottomSheet>;
}
