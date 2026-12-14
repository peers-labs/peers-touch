import { create } from '@bufbuild/protobuf';
import { useSyncExternalStore } from 'react';
import { TurnQueueControlAction, TurnQueueControlStatus } from '../../gen/proto/domain/agent/agent_pb';
import type { MobileAgentAction, MobileAgentModel } from '@peers-touch/ui-composite';

import { mobileAgentRuntime } from '../../runtimes/agentRuntime';
import { secureRandomUuid } from '../../utils/randomIdentity';
import { agentLocationAccessible, emptyAgentView, modelChoiceId, projectAgentView } from './agentProjection';
import { AgentViewCheckpointSchema, type AgentViewLocation } from '../../gen/proto/domain/mobile/reliability_pb';
import { useMobileNavigationStore } from '../../app/navigation/navigationStore';
import { isTauri } from '@tauri-apps/api/core';
import type { AgentPickerCapability } from '../../services/agentMaterials';
import { AgentSearchKind } from '../../gen/proto/domain/agent/agent_search_pb';
import { checkedAgentNumber } from '../../services/gateways/agentCache';

let model = emptyAgentView();
let identity = '';
let navigationEpoch = 0;
let formEpoch = 0;
let restoreView = false;
// A fresh JS realm is a process cold start. The first ready checkpoint may
// follow a killed/relaunched app; product requirement is to always open the
// first primary tab, so the deep Agent view is not restored on that first
// pass. Later checkpoint applications (runtime graph restart within the same
// process) still restore the user's place.
let consumeColdBootCheckpoint = true;
// A dismissed error is hidden until a different error arrives. The runtime may
// re-emit the same stale error on every snapshot; without this the notice X
// would appear to do nothing because projection re-adds runtime.error.
let dismissedError = '';
const pendingStops = new Map<string, string>();
const listeners = new Set<() => void>();
const publish = (next: Partial<MobileAgentModel>) => {
  model = { ...model, ...next };
  listeners.forEach(listener => listener());
};
mobileAgentRuntime.subscribe(() => {
  const snapshot = mobileAgentRuntime.getSnapshot();
  const key = snapshot.session ? `${snapshot.session.stationPeerId}|${snapshot.session.actorRef.ptid}` : '';
  if (key !== identity) { identity = key; navigationEpoch += 1; model = emptyAgentView(); pendingStops.clear(); restoreView = !!key; dismissedError = ''; }
  model = projectAgentView(snapshot, model);
  if (restoreView && snapshot.phase === 'ready') {
    restoreView = false;
    const isProcessColdBoot = consumeColdBootCheckpoint;
    consumeColdBootCheckpoint = false;
    const checkpoint = snapshot.viewCheckpoint;
    if (checkpoint?.current && !isProcessColdBoot) {
      const project = (entry: AgentViewLocation): AgentLocation => ({
        page: entry.page as AgentLocation['page'], agentId: entry.agentId,
        topicId: entry.conversationId, profileAgentId: entry.profileAgentId,
      });
      model = { ...model, ...project(checkpoint.current), navigation: checkpoint.backStack.map(project),
        homePane: checkpoint.homePane as MobileAgentModel['homePane'],
        showArchived: checkpoint.showArchived, attentionOnly: checkpoint.attentionOnly,
        managementOrigin: checkpoint.managementOrigin ? {
          location: project(checkpoint.managementOrigin), navigation: checkpoint.managementBackStack.map(project),
        } : undefined };
      if (checkpoint.activePrimary) useMobileNavigationStore.getState().navigatePrimary('tab:agent');
      if (model.page === 'reminders') command(() => mobileAgentRuntime.readReminders());
    }
  }
  model = { ...model, topics: model.topics.map(topic => {
    const commandId = pendingStops.get(topic.id);
    const queue = snapshot.queue[topic.id];
    if (commandId && queue && !queue.pendingControlCommandId) {
      pendingStops.delete(topic.id);
      return { ...topic, stopRequest: undefined };
    }
    return topic;
  }) };
  if (model.error) {
    if (dismissedError && model.error === dismissedError) model = { ...model, error: '' };
    else if (model.error !== dismissedError) dismissedError = '';
  } else {
    // The runtime recovered and cleared the error; re-arm so a later
    // recurrence of the same code is shown again.
    dismissedError = '';
  }
  listeners.forEach(listener => listener());
});
type AgentLocation = Pick<MobileAgentModel, 'page' | 'agentId' | 'topicId' | 'profileAgentId'>;
const location = (): AgentLocation => ({
  page: model.page, agentId: model.agentId, topicId: model.topicId, profileAgentId: model.profileAgentId,
});
const persistView = () => {
  if (!identity || restoreView) return;
  const toWire = (entry: AgentLocation) => ({
    page: entry.page, agentId: entry.agentId, conversationId: entry.topicId, profileAgentId: entry.profileAgentId,
  });
  command(() => mobileAgentRuntime.saveView(create(AgentViewCheckpointSchema, {
    current: toWire(location()), backStack: model.navigation.slice(-4).map(toWire),
    homePane: model.homePane, showArchived: model.showArchived, attentionOnly: !!model.attentionOnly,
    activePrimary: useMobileNavigationStore.getState().primaryRouteId === 'tab:agent',
    managementOrigin: model.managementOrigin ? toWire(model.managementOrigin.location) : undefined,
    managementBackStack: model.managementOrigin?.navigation.slice(-4).map(toWire) ?? [],
  })));
};
useMobileNavigationStore.subscribe((next, previous) => {
  if (next.primaryRouteId !== previous.primaryRouteId) persistView();
});
const navigate = (next: Partial<AgentLocation>, origin = location()) => {
  publish({ ...next, navigation: [...model.navigation, origin].slice(-4), overlay: { kind: 'none' },
    searchTurnId: '', searchMessageId: '', error: '' });
  persistView();
};
const navigationIntent = () => ({
  epoch: ++navigationEpoch, generation: model.actor.generation, origin: location(),
});
const navigationCurrent = (intent: ReturnType<typeof navigationIntent>) =>
  intent.epoch === navigationEpoch && intent.generation === model.actor.generation;
const updateTopicById = (topicId: string, changes: Partial<MobileAgentModel['topics'][number]>) => publish({
  topics: model.topics.map(topic => topic.id === topicId ? { ...topic, ...changes } : topic),
});
const editOrDraft = (field: 'text' | 'modelId', value: string) => {
  const topic = model.topics.find(item => item.id === model.topicId);
  if (!topic) return;
  const selected = mobileAgentRuntime.getSnapshot().models.find(item => modelChoiceId(item.providerId, item.id) === value);
  if (field === 'modelId' && value && !selected) { report(new Error('该模型已不可用，请重新选择。')); return; }
  command(() => mobileAgentRuntime.updateDraft(topic.id, field === 'text' ? { text: value }
    : { providerId: selected?.providerId ?? '', modelId: selected?.id ?? '' }));
};
const report = (error: unknown) => publish({ error: error instanceof Error ? error.message : '操作失败，请重试。' });
const command = (operation: () => Promise<unknown>) => {
  const generation = model.actor.generation;
  const actorIdentity = identity;
  publish({ error: '' });
  void operation().catch(error => {
    if (generation === model.actor.generation && actorIdentity === identity) report(error);
  });
};

export function pickMobileAgentMaterial(capability: AgentPickerCapability): void {
  if (!isTauri()) { report(new Error('mobile.agent.materialNativeRequired')); return; }
  const conversationId = model.topicId;
  publish({ overlay: { kind: 'none' } });
  command(() => mobileAgentRuntime.pickMaterials(conversationId, capability));
}

/** Presentation state persists across retained page visibility. Mutations go to Runtime. */
export function dispatchMobileAgent(action: MobileAgentAction): void {
  switch (action.type) {
    case 'prepare-management': {
      const target = action.target && (action.purpose === 'task'
        ? model.tasks.find(task => task.id === action.target && task.ownerId === model.actor.id && task.source)
        : model.agents.find(agent => agent.id === action.target && agent.ownerId === model.actor.id));
      if (action.target && !target) { report(new Error('mobile.agent.managementTargetUnavailable')); return; }
      publish({ overlay: { kind: 'management', purpose: action.purpose, target: action.target }, managementDraft: '', error: '' });
      return;
    }
    case 'submit-management':
      if (model.overlay.kind !== 'management' || !model.managementDraft.trim()) return;
      dispatchMobileAgent({ type: 'ask-management', request: model.managementDraft.trim(),
        target: model.overlay.target, targetKind: model.overlay.purpose === 'task' ? 'reminder' : 'agent', isolated: true });
      return;
    case 'ask-management': {
      const intent = navigationIntent();
      const origin = model.managementOrigin ?? { location: intent.origin, navigation: [...model.navigation] };
      const peer = model.agents.find(agent => agent.systemOwned && agent.ownerId === model.actor.id);
      if (!peer) { report(new Error('mobile.agent.invalidPersonalAssistant')); return; }
      const reusable = !action.isolated && model.page === 'conversation' && model.agentId === peer.id ? model.topicId : undefined;
      command(async () => {
        const id = await mobileAgentRuntime.prepareManagement(action.request,
          action.target ? { kind: action.targetKind ?? 'agent', id: action.target } : undefined, reusable);
        if (!navigationCurrent(intent)) return;
        if (mobileAgentRuntime.getSnapshot().selectedConversationId !== id) {
          await mobileAgentRuntime.selectConversation(id);
          if (!navigationCurrent(intent)) return;
        }
        publish({ page: 'conversation', agentId: peer.id, topicId: id, profileAgentId: '', overlay: { kind: 'none' },
          navigation: [], managementOrigin: id === reusable ? model.managementOrigin : origin, managementDraft: '', notice: '', error: '' });
        persistView();
      });
      return;
    }
    case 'return-to-origin': {
      const origin = model.managementOrigin;
      if (!origin) return;
      const intent = navigationIntent();
      command(async () => {
        if (origin.location.page === 'reminders') await mobileAgentRuntime.refreshReminders();
        if (!navigationCurrent(intent)) return;
        const accessible = agentLocationAccessible(origin.location, model);
        if (accessible && origin.location.topicId) await mobileAgentRuntime.selectConversation(origin.location.topicId);
        else if (accessible && origin.location.agentId) await mobileAgentRuntime.selectAgent(origin.location.agentId);
        if (!navigationCurrent(intent)) return;
        publish({ ...(accessible ? origin.location : { page: 'home' as const, profileAgentId: '' }),
          navigation: accessible ? origin.navigation.filter(entry => agentLocationAccessible(entry, model)) : [],
          overlay: { kind: 'none' }, managementOrigin: undefined, notice: '', error: '' });
        persistView();
      });
      return;
    }
    case 'reading-state':
      if (action.actorId === model.actor.id && action.generation === model.actor.generation && action.topicId === model.topicId) {
        command(() => mobileAgentRuntime.updateReading(action.topicId, action.turnId, action.expandedProcessIds, action.messageId));
      }
      return;
    case 'history-page':
      command(() => mobileAgentRuntime.loadHistory(model.topicId, action.direction));
      return;
    case 'home-pane': navigationEpoch += 1; publish({ homePane: action.value, searchTurnId: '', searchMessageId: '' }); persistView(); return;
    case 'toggle-search': navigationEpoch += 1; mobileAgentRuntime.search(''); publish({ searchOpen: !model.searchOpen, search: '' }); return;
    case 'search': navigationEpoch += 1; publish({ search: action.value }); mobileAgentRuntime.search(action.value); return;
    case 'next-search-page': navigationEpoch += 1; mobileAgentRuntime.nextSearchPage(); return;
    case 'retry-search': mobileAgentRuntime.retrySearch(); return;
    case 'open-search-hit': {
      const intent = navigationIntent();
      command(async () => {
        const hit = await mobileAgentRuntime.resolveSearchHit(action.id);
        if (!navigationCurrent(intent)) return;
        if (hit.kind === AgentSearchKind.AGENT) {
          await mobileAgentRuntime.selectAgent(hit.agentId);
          if (navigationCurrent(intent)) navigate({ page: 'profile', profileAgentId: hit.agentId }, intent.origin);
          return;
        }
        await mobileAgentRuntime.selectConversation(hit.conversationId, hit.turnId, hit.messageId
          ? { messageId: hit.messageId, seq: checkedAgentNumber(hit.messageSeq) } : undefined);
        if (!navigationCurrent(intent)) return;
        navigate({ page: 'conversation' }, intent.origin);
        publish({ searchTurnId: hit.turnId, searchMessageId: hit.messageId });
        publish(projectAgentView(mobileAgentRuntime.getSnapshot(), model));
      }); return;
    }
    case 'toggle-archived': publish({ showArchived: !model.showArchived }); persistView(); return;
    case 'toggle-attention': publish({ attentionOnly: !model.attentionOnly }); persistView(); return;
    case 'pin-task': command(() => mobileAgentRuntime.pinConversation(action.id, action.pinned)); return;
    case 'reorder-tasks':
      if (model.attentionOnly || model.searchOpen) { report(new Error('请回到完整 Tasks 列表后排序。')); return; }
      command(() => mobileAgentRuntime.reorderConversations(action.region, action.ids));
      return;
    case 'overlay': {
      formEpoch += 1; navigationEpoch += 1;
      if (action.value.kind !== 'artifact') mobileAgentRuntime.closeArtifact();
      if (action.value.kind !== 'task') mobileAgentRuntime.closeReminder();
      mobileAgentRuntime.closeToolView();
      publish({ overlay: action.value, error: '',
        ...(action.value.kind === 'rename' ? { formName: model.topics.find(item => item.id === model.topicId)?.title ?? '' } : {}) });
      if (action.value.kind === 'artifact') {
        const overlay = action.value;
        const artifact = [...model.topics.flatMap(topic => topic.turns.flatMap(turn => turn.artifacts)),
          ...model.retainedArtifacts.map(item => item.artifact)].find(item =>
          item.id === overlay.artifactId && item.version === overlay.version);
        if (artifact?.native && !artifact.localOnly) command(() => mobileAgentRuntime.readArtifact(
          artifact.native!.conversationId, artifact.id, artifact.version));
      }
      if (action.value.kind === 'task') {
        const id = action.value.taskId;
        command(() => mobileAgentRuntime.readReminder(id));
      }
      if (action.value.kind === 'process-details') {
        dispatchMobileAgent({ type: 'tool-view-read', ...action.value, mode: 'refresh' });
      }
      return;
    }
    case 'tool-view-read': {
      if (model.overlay.kind !== 'process-details' || action.actorId !== model.actor.id
        || action.generation !== model.actor.generation || action.topicId !== model.topicId
        || action.processId !== model.overlay.processId || action.turnId !== model.overlay.turnId) return;
      const record = model.topics.find(topic => topic.id === action.topicId)?.turns
        .find(turn => turn.id === action.turnId)?.process.find(entry => entry.id === action.processId);
      if (!record?.source || !['browser', 'terminal'].includes(record.kind)) return;
      if (record.kind !== 'browser' && record.kind !== 'terminal') return;
      const target = { ...record.source, kind: record.kind, sessionId: record.sessionId };
      if (action.mode === 'next') command(() => mobileAgentRuntime.nextToolViewOutput());
      else command(() => mobileAgentRuntime.readToolView(target));
      return;
    }
    case 'retry-reminders': command(() => mobileAgentRuntime.retryReminders()); return;
    case 'next-reminder-page': command(() => mobileAgentRuntime.nextReminderPage()); return;
    case 'retry-reminder-detail': command(() => mobileAgentRuntime.retryReminderDetail()); return;
    case 'next-reminder-run-page': command(() => mobileAgentRuntime.nextReminderRunPage()); return;
    case 'open-reminder-origin': {
      const intent = navigationIntent();
      command(async () => {
        const target = await mobileAgentRuntime.resolveReminderOrigin(action.jobId, action.runId);
        if (!navigationCurrent(intent)) return;
        await mobileAgentRuntime.selectConversation(target.conversationId, target.turnId);
        if (navigationCurrent(intent)) navigate({ page: 'conversation' }, intent.origin);
      });
      return;
    }
    case 'artifact-output': {
      if (action.actorId !== model.actor.id || action.generation !== model.actor.generation
        || model.overlay.kind !== 'artifact' || model.overlay.artifactId !== action.artifactId
        || model.overlay.version !== action.version) return;
      const artifact = [...model.topics.flatMap(topic => topic.turns.flatMap(turn => turn.artifacts)),
        ...model.retainedArtifacts.map(item => item.artifact)].find(item =>
        item.id === action.artifactId && item.version === action.version);
      if (!artifact?.native?.canOutput || !isTauri()) { report(new Error('请在手机安装版读取原成果。')); return; }
      command(() => mobileAgentRuntime.outputArtifact(artifact.native!.conversationId, artifact.id, artifact.version, action.operation));
      return;
    }
    case 'field': formEpoch += 1; publish({ [action.field]: action.value, error: '' }); return;
    case 'answer-draft':
      if (action.topicId === model.topicId && action.actorId === model.actor.id && action.generation === model.actor.generation) {
        command(() => mobileAgentRuntime.editAnswer(action.topicId, action.turnId, action.toolCallId, action.value));
      }
      return;
    case 'submit-answer':
    case 'approval': {
      if (action.topicId !== model.topicId || action.actorId !== model.actor.id || action.generation !== model.actor.generation
        || !action.toolCallId || !action.turnId) return;
      const topicId = action.topicId;
      const turnId = action.turnId;
      const toolCallId = action.toolCallId;
      const generation = action.generation;
      command(async () => {
        const accepted = await mobileAgentRuntime.submitDecision(topicId, turnId, toolCallId, action.type === 'submit-answer' || action.allow);
        if (accepted && model.actor.generation === generation && model.topicId === topicId && model.overlay.kind === 'approval'
          && model.overlay.turnId === turnId && model.overlay.toolCallId === toolCallId) {
          publish({ overlay: { kind: 'none' } });
        }
      });
      return;
    }
    case 'renew-approval':
      if (model.overlay.kind === 'approval') {
        const turnId = model.overlay.turnId;
        command(() => mobileAgentRuntime.refreshDecision(model.topicId, turnId));
      }
      return;
    case 'restore-models': {
      const generation = model.actor.generation;
      const actorIdentity = identity;
      const overlay = model.overlay;
      command(async () => {
        await mobileAgentRuntime.recover();
        if (generation !== model.actor.generation || actorIdentity !== identity) return;
        if (!mobileAgentRuntime.getSnapshot().models.some(item => item.enabled)) {
          throw new Error('mobile.agent.modelUnavailable');
        }
        if (overlay.kind === 'ai' && model.overlay === overlay) {
          publish({ overlay: { kind: 'none' }, notice: '模型目录已就绪，草稿保留。', error: '' });
        }
      });
      return;
    }
    case 'confirm-command': command(() => mobileAgentRuntime.recover()); return;
    case 'draft': editOrDraft('text', action.value); return;
    case 'notice':
      if (action.value === '') {
        // The surface close button sends an empty notice. When an error backs
        // the banner, remember it so re-projection does not resurrect it.
        if (model.error) dismissedError = model.error;
        publish({ notice: '', error: '' });
      } else publish({ notice: action.value });
      return;
    case 'model': {
      const topic = model.topics.find(item => item.id === model.topicId);
      if (topic?.queueEdit) editOrDraft('modelId', action.value);
      else if (topic) {
        const selected = mobileAgentRuntime.getSnapshot().models.find(item => modelChoiceId(item.providerId, item.id) === action.value);
        if (selected || !action.value) command(() => mobileAgentRuntime.setConversationModel(topic.id,
          selected?.providerId ?? '', selected?.id ?? ''));
      }
      return;
    }
    case 'open-agent': {
      const intent = navigationIntent();
      command(async () => {
        let failure: unknown;
        try { await mobileAgentRuntime.selectAgent(action.id); }
        catch (error) { failure = error; }
        if (!navigationCurrent(intent)) return;
        const recent = [...model.topics].filter(topic => topic.agentId === action.id && !topic.archived)
          .sort((a, b) => b.updatedAt - a.updatedAt)[0];
        if (recent) {
          try { await mobileAgentRuntime.selectConversation(recent.id); }
          catch (error) { failure ??= error; }
          if (!navigationCurrent(intent)) return;
          navigate({ page: 'conversation' }, intent.origin);
          if (failure) report(failure);
        } else {
          publish({ overlay: { kind: 'new-task' } });
          if (failure) report(failure);
        }
      }); return;
    }
    case 'open-topic': {
      const intent = navigationIntent();
      command(async () => {
        let failure: unknown;
        try { await mobileAgentRuntime.selectConversation(action.id, action.turnId); }
        catch (error) { failure = error; }
        // Navigation must not be gated on the read settling: a failing or slow
        // selection still opens the page from cached state and shows the error.
        if (!navigationCurrent(intent)) return;
        navigate({ page: 'conversation' }, intent.origin);
        publish({ searchTurnId: action.turnId ?? '', searchMessageId: '' });
        if (failure) report(failure);
      }); return;
    }
    case 'start-task': {
      const intent = navigationIntent();
      command(async () => { await mobileAgentRuntime.createConversation(action.agentId);
        if (navigationCurrent(intent)) navigate({ page: 'conversation' }, intent.origin); }); return;
    }
    case 'new-topic': publish({ overlay: { kind: 'new-task' } }); return;
    case 'create-agent': {
      const generation = model.actor.generation;
      const fields = { name: model.newAgentName, description: model.newAgentDescription, instructions: model.newAgentInstructions };
      command(async () => {
        await mobileAgentRuntime.createAgent(fields.name, fields.description, fields.instructions);
        if (model.actor.generation !== generation || model.newAgentName !== fields.name ||
          model.newAgentDescription !== fields.description || model.newAgentInstructions !== fields.instructions) return;
        publish({ ...(model.overlay.kind === 'new-agent' ? { overlay: { kind: 'none' as const }, homePane: 'agents' as const } : {}),
          newAgentName: '', newAgentDescription: '', newAgentInstructions: '', error: '' });
      }); return;
    }
    case 'send': {
      const topic = model.topics.find(item => item.id === model.topicId);
      if (topic?.queueEdit) { dispatchMobileAgent({ type: 'save-queued' }); return; }
      const runtime = mobileAgentRuntime.getSnapshot();
      const selection = runtime.models.find(item => modelChoiceId(item.providerId, item.id) === (topic?.modelId || model.defaultModel));
      if (!topic || !selection || !topic.draft.trim()) { report(new Error('请选择可用模型并输入请求。')); return; }
      command(async () => {
        await mobileAgentRuntime.submit(topic.id, topic.draft, topic.modelId ? selection.providerId : '',
          topic.modelId ? selection.id : '', secureRandomUuid('mobile.agent.randomUnavailable'));
        publish({ error: '' });
      }); return;
    }
    case 'rename-topic': {
      const intent = navigationIntent();
      const revision = formEpoch;
      const title = model.formName;
      command(async () => {
        await mobileAgentRuntime.updateConversation(intent.origin.topicId, title);
        if (navigationCurrent(intent) && model.topicId === intent.origin.topicId
          && formEpoch === revision && model.overlay.kind === 'rename') {
          publish({ overlay: { kind: 'none' }, error: '' });
        }
      }); return;
    }
    case 'archive-topic': {
      const intent = navigationIntent();
      command(async () => {
        await mobileAgentRuntime.archiveConversation(intent.origin.topicId);
        if (navigationCurrent(intent) && model.topicId === intent.origin.topicId) {
          publish({ overlay: { kind: 'none' }, notice: '', error: '' }); persistView();
        }
      }); return;
    }
    case 'delete-topic': {
      if (model.overlay.kind !== 'delete-topic') return;
      const intent = navigationIntent();
      command(async () => {
        await mobileAgentRuntime.deleteConversations([intent.origin.topicId]);
        if (!navigationCurrent(intent)) return;
        publish({ page: 'home', homePane: 'tasks', overlay: { kind: 'none' },
          topicId: '', profileAgentId: '', navigation: [], searchTurnId: '', searchMessageId: '', notice: '', error: '' });
        persistView();
      }); return;
    }
    case 'back': {
      if (model.overlay.kind !== 'none') {
        navigationEpoch += 1; formEpoch += 1; mobileAgentRuntime.closeArtifact(); mobileAgentRuntime.closeReminder();
        mobileAgentRuntime.closeToolView();
        publish({ overlay: { kind: 'none' } }); return;
      }
      const next = model.navigation.at(-1);
      const intent = navigationIntent();
      const stack = model.navigation.slice(0, -1);
      if (next) command(async () => {
        let failure: unknown;
        try {
          if (next.topicId && next.topicId !== mobileAgentRuntime.getSnapshot().selectedConversationId) {
            await mobileAgentRuntime.selectConversation(next.topicId);
          } else if (!next.topicId && next.agentId && next.agentId !== mobileAgentRuntime.getSnapshot().selectedAgentId) {
            await mobileAgentRuntime.selectAgent(next.agentId);
          }
        } catch (error) { failure = error; }
        if (navigationCurrent(intent)) {
          publish({ ...next, navigation: stack, searchTurnId: '', searchMessageId: '', error: '' }); persistView();
          if (next.page === 'reminders') await mobileAgentRuntime.readReminders();
          if (failure) report(failure);
        }
      });
      else { publish({ page: 'home', searchTurnId: '', searchMessageId: '', error: '' }); persistView(); }
      return;
    }
    case 'open-profile': navigationEpoch += 1; navigate({ page: 'profile', profileAgentId: action.id ?? model.agentId }); return;
    case 'open-page':
      navigationEpoch += 1; navigate({ page: action.page });
      if (action.page === 'reminders') command(() => mobileAgentRuntime.readReminders());
      return;
    case 'toggle-queue-expanded': {
      const topic = model.topics.find(item => item.id === model.topicId);
      if (topic) command(() => mobileAgentRuntime.updateDraft(topic.id, { queueExpanded: !topic.queueExpanded }));
      return;
    }
    case 'toggle-queue': {
      const topic = model.topics.find(item => item.id === model.topicId);
      if (topic) command(() => mobileAgentRuntime.controlQueue(topic.id,
        topic.queuePaused ? TurnQueueControlAction.RESUME : TurnQueueControlAction.PAUSE));
      return;
    }
    case 'reorder-queued': {
      const topicId = model.topicId;
      command(() => mobileAgentRuntime.controlQueue(topicId, TurnQueueControlAction.REORDER, { ids: action.ids }));
      return;
    }
    case 'edit-queued': {
      const topic = model.topics.find(item => item.id === model.topicId);
      const entry = topic?.queued.find(item => item.id === action.id);
      if (!topic || !entry) return;
      const generation = model.actor.generation;
      command(async () => {
        const edit = await mobileAgentRuntime.beginQueueEdit(topic.id, entry.id);
        if (model.actor.generation !== generation) return;
        const readback = model.topics.find(item => item.id === topic.id)?.queued.find(item => item.id === entry.id);
        if (!readback || !edit.entry) throw new Error('排队请求已变化，请重新读取。');
      }); return;
    }
    case 'save-queued': {
      const topic = model.topics.find(item => item.id === model.topicId);
      const edit = topic?.queueEdit;
      const selected = mobileAgentRuntime.getSnapshot().models.find(item =>
        item.enabled && modelChoiceId(item.providerId, item.id) === (edit?.draft.modelId || model.defaultModel));
      if (!topic || !edit || !selected) { report(new Error('请选择可用模型。')); return; }
      command(async () => {
        await mobileAgentRuntime.saveQueueEdit(topic.id, edit.draft.text,
          edit.draft.modelId ? selected.providerId : '', edit.draft.modelId ? selected.id : '',
          edit.draft.attachments.map(item => item.id));
      }); return;
    }
    case 'cancel-queue-edit': {
      const topicId = model.topicId;
      command(async () => {
        await mobileAgentRuntime.cancelQueueEdit(topicId);
      }); return;
    }
    case 'remove-queued': {
      const topicId = model.topicId;
      command(async () => {
        await mobileAgentRuntime.removeQueued(topicId, action.id);
      }); return;
    }
    case 'run-queued-now': {
      const topic = model.topics.find(item => item.id === model.topicId);
      if (!topic) return;
      const turn = topic.turns.find(item => ['running', 'approval', 'clarification', 'waiting-device'].includes(item.phase));
      const edit = topic.queueEdit;
      const generation = model.actor.generation;
      command(async () => {
        if (edit) {
          if (edit.id !== action.id) throw new Error('先保存或取消正在编辑的请求。');
          const selected = mobileAgentRuntime.getSnapshot().models.find(item =>
            item.enabled && modelChoiceId(item.providerId, item.id) === (edit.draft.modelId || model.defaultModel));
          if (!selected) throw new Error('请选择可用模型。');
          await mobileAgentRuntime.saveQueueEdit(topic.id, edit.draft.text,
            edit.draft.modelId ? selected.providerId : '', edit.draft.modelId ? selected.id : '',
            edit.draft.attachments.map(item => item.id));
          if (model.actor.generation !== generation) return;
        }
        await mobileAgentRuntime.runQueuedNow(topic.id, action.id, turn?.id ?? '');
      }); return;
    }
    case 'remove-attachment': {
      const topic = model.topics.find(item => item.id === model.topicId);
      if (topic) command(() => mobileAgentRuntime.removeMaterial(topic.id, action.id));
      return;
    }
    case 'retry-attachment': command(() => mobileAgentRuntime.retryMaterial(model.topicId, action.id)); return;
    case 'stop': {
      if (action.actorId !== model.actor.id || action.generation !== model.actor.generation) return;
      const topic = model.topics.find(item => item.id === action.topicId);
      if (!topic || topic.id !== model.topicId || topic.stopRequest) return;
      const commandId = secureRandomUuid('mobile.agent.randomUnavailable');
      updateTopicById(topic.id, { stopRequest: { commandId, turnId: action.turnId, scope: action.scope,
        actorId: action.actorId, generation: action.generation } });
      command(async () => {
        const receipt = await mobileAgentRuntime.stop(topic.id, action.turnId, action.scope === 'all', commandId);
        if (model.actor.generation !== action.generation) return;
        if (receipt.status === TurnQueueControlStatus.PENDING) pendingStops.set(topic.id, receipt.commandId);
        updateTopicById(topic.id, { stopRequest: receipt.status === TurnQueueControlStatus.PENDING
          ? { commandId: receipt.commandId, turnId: action.turnId, scope: action.scope,
            actorId: action.actorId, generation: action.generation } : undefined });
      }); return;
    }
    case 'recover': command(() => mobileAgentRuntime.recover()); return;
    default: report(new Error('此操作尚未接通原服务。')); return;
  }
}

export function useMobileAgentView(): MobileAgentModel {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => listeners.delete(listener); },
    () => model,
  );
}

export const readMobileAgentView = (): MobileAgentModel => model;

export function useMobileAgentFocusMode(): boolean {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => listeners.delete(listener); },
    () => ['conversation', 'profile', 'topics', 'files'].includes(model.page),
  );
}

export function agentSystemBack(): boolean {
  if (model.overlay.kind === 'none' && model.page === 'home' && !model.searchOpen) return false;
  if (model.searchOpen) { mobileAgentRuntime.search(''); publish({ searchOpen: false, search: '' }); }
  else dispatchMobileAgent({ type: 'back' });
  return true;
}
