import { timestampMs } from '@bufbuild/protobuf/wkt';
import { splitTurnReading, type CachedAgentMessage, type TurnReadingRecord } from '@peers-touch/client-chat-core';
import type {
  MobileAgentAttachment, MobileAgentIdentity, MobileAgentModel, MobileAgentTopic, MobileAgentTurn,
} from '@peers-touch/ui-composite';

import { AgentVisibility, MessageRole, TurnQueueStatus, TurnStatus } from '../../gen/proto/domain/agent/agent_pb';
import type { TurnStreamEvent } from '../../gen/proto/domain/agent/turn_stream_pb';
import type { MobileAgentRuntimeSnapshot } from '../../runtimes/agentRuntime';
import { checkedAgentNumber } from '../../services/gateways/agentCache';
import { readAgentTurn, type AgentReadingScope } from '../../runtimes/agentEvents';
import { readAgentDecisions, readAgentQuestion, type AgentToolReadback } from '../../runtimes/agentDecisions';
import type { AgentDraftPayload, AgentMaterialDraft } from '../../gen/proto/domain/mobile/reliability_pb';
import { projectAgentArtifacts } from './agentArtifactProjection';
import { originalAgentTaskOrder } from '../../runtimes/agentTaskPlacement';
import { AgentSearchKind } from '../../gen/proto/domain/agent/agent_search_pb';
import { projectAgentReminders } from './agentReminderProjection';
import { projectAgentProcess } from './agentProcessProjection';
import { BrowserControlLease, BrowserSessionStatus } from '../../gen/proto/domain/agent/browser_session_pb';
import { TerminalSessionStatus } from '../../gen/proto/domain/agent/terminal_session_pb';
import { ExecutionTarget } from '../../gen/proto/domain/agent/execution_target_pb';

export function emptyAgentView(): MobileAgentModel {
  return {
    page: 'home', navigation: [], agentId: '', topicId: '', profileAgentId: '',
    managementDraft: '', agents: [], topics: [], taskOrder: { pinned: [], unpinned: [] },
    overlay: { kind: 'none' }, searchOpen: false, search: '', searchResults: { query: '', phase: 'idle', items: [], error: '', hasMore: false }, homePane: 'agents',
    searchTurnId: '', newAgentName: '', newAgentDescription: '', newAgentInstructions: '',
    showArchived: false, offline: true, confirming: false, modelsAvailable: false, defaultModel: '',
    choices: [], formName: '', answerDraft: '', selectedTurnId: '', notice: '', error: '',
    actor: { id: '', label: '', generation: 0 }, resources: [], retainedArtifacts: [], tasks: [],
    personalPreferences: '', preferenceVersion: 0,
  };
}

export const modelChoiceId = (providerId: string, modelId: string) => JSON.stringify([providerId, modelId]);

export function agentLocationAccessible(
  entry: MobileAgentModel['navigation'][number], model: Pick<MobileAgentModel, 'agents' | 'topics' | 'actor'>,
): boolean {
  const visible = (id: string) => !id || model.agents.some(agent => agent.id === id
    && (agent.ownerId === model.actor.id || agent.visibility === 'workspace'));
  return visible(entry.agentId) && visible(entry.profileAgentId)
    && (entry.page !== 'profile' || !!entry.profileAgentId)
    && (!entry.topicId || model.topics.some(topic => topic.id === entry.topicId
      && topic.agentId === entry.agentId && (!topic.actorId || topic.actorId === model.actor.id)))
    && (!['conversation', 'files'].includes(entry.page) || !!entry.topicId);
}

/** Generated owner readbacks become presentation values, never new business IDs. */
export function projectAgentView(runtime: MobileAgentRuntimeSnapshot, previous: MobileAgentModel): MobileAgentModel {
  const actorId = runtime.session?.actorRef.ptid ?? '';
  const artifacts = projectAgentArtifacts(runtime.artifacts);
  const agents: MobileAgentIdentity[] = runtime.agents.map(item => ({
    id: item.agentId, name: item.title || item.name, description: item.description,
    initial: (item.title || item.name).slice(0, 1), enabled: true,
    systemOwned: item.builtinKey === 'peer', soul: item.identityPrompt,
    instructions: item.agentConfigPrompt, ownerId: item.ownerActorPtid, version: checkedAgentNumber(item.version),
    visibility: item.visibility === AgentVisibility.WORKSPACE ? 'workspace' : 'private',
    bindings: [],
  }));
  const topics: MobileAgentTopic[] = runtime.conversations.map(item => {
    const retained = previous.topics.find(topic => topic.id === item.conversationId);
    const draft = runtime.drafts[item.conversationId];
    const edited = draft?.queueEdit;
    const attachmentView = (files: NonNullable<typeof draft>['requestSnapshot'], materials: AgentMaterialDraft[] = []): MobileAgentAttachment[] =>
      [...(files?.attachments.map(file => ({
        id: file.attachmentId, name: file.filename, size: checkedAgentNumber(file.sizeBytes), status: 'ready' as const,
      })) ?? []), ...materials.filter(item => item.state !== 'ready').map(item => ({
        id: item.handle, name: item.filename, size: checkedAgentNumber(item.sizeBytes),
        status: item.state === 'staged' || item.state === 'uploading' ? 'uploading' as const
          : item.state === 'failed' ? 'failed' as const : 'unknown' as const,
        reason: item.errorKey, retryBlocked: ['mobile.agent.materialUnsupported', 'mobile.agent.materialExpired', 'mobile.agent.materialSourceChanged'].includes(item.errorKey),
      }))];
    const queue = runtime.queue[item.conversationId]?.entries.filter(entry => entry.status === TurnQueueStatus.PENDING) ?? [];
    const queuedTurnIds = new Set(queue.map(entry => entry.admittedTurnId));
    const turns = projectAgentTurns(runtime.messages[item.conversationId] ?? [], runtime.events, {
      ptid: actorId, stationPeerId: runtime.session?.stationPeerId, sessionEpoch: runtime.generation,
    }, runtime.readings, runtime.toolReadbacks, draft)
      .filter(turn => !queuedTurnIds.has(turn.id));
    for (const turn of turns) turn.artifacts = artifacts.filter(artifact =>
      artifact.native?.conversationId === item.conversationId && artifact.native.sourceTurnId === turn.id);
    return {
      id: item.conversationId, agentId: item.agentId, actorId: item.actorPtid || item.ptid, title: item.title,
      time: item.updatedAt ? new Date(timestampMs(item.updatedAt)).toLocaleDateString() : '',
      updatedAt: item.updatedAt ? timestampMs(item.updatedAt) : 0,
      archived: item.status !== 'active',
      modelId: draft?.requestSnapshot?.provider && draft.requestSnapshot.model
        ? modelChoiceId(draft.requestSnapshot.provider, draft.requestSnapshot.model)
        : item.providerId && item.modelName ? modelChoiceId(item.providerId, item.modelName) : '',
      draft: draft?.requestSnapshot?.userInput ?? '', attachments: attachmentView(draft?.requestSnapshot, draft?.materials), turns,
      queued: queue.map(entry => ({
        id: entry.queueEntryId, text: entry.requestSnapshot?.userInput ?? entry.userInput,
        attachments: entry.requestSnapshot?.attachments.map(file => ({
          id: file.attachmentId, name: file.filename, size: checkedAgentNumber(file.sizeBytes),
          status: 'ready' as const,
        })) ?? [],
        modelId: entry.requestSnapshot?.provider && entry.requestSnapshot.model
          ? modelChoiceId(entry.requestSnapshot.provider, entry.requestSnapshot.model) : '',
      })),
      queuePaused: runtime.queue[item.conversationId]?.paused ?? false,
      queueEdit: edited?.originalEntry && edited.requestSnapshot ? {
        id: edited.originalEntry.queueEntryId, wasPaused: edited.wasPaused,
        draft: {
          id: edited.originalEntry.queueEntryId, text: edited.requestSnapshot.userInput,
          attachments: attachmentView(edited.requestSnapshot, edited.materials),
          modelId: edited.requestSnapshot.provider && edited.requestSnapshot.model
            ? modelChoiceId(edited.requestSnapshot.provider, edited.requestSnapshot.model) : '',
        },
      } : undefined,
      stopRequest: retained?.stopRequest,
      queueExpanded: draft?.queueExpanded ?? false,
      readingState: draft ? {
        turnId: runtime.messages[item.conversationId]?.find(message => message.messageId === draft.readMessageId)?.turnId ?? '',
        messageId: draft.readMessageId,
        expandedProcessIds: [...draft.expandedProcessIds],
      } : undefined,
      history: runtime.history?.[item.conversationId],
    };
  });
  const taskOrder = originalAgentTaskOrder(runtime.conversations);
  const choices = runtime.models.filter(item => item.enabled).map(item => ({
    id: modelChoiceId(item.providerId, item.id), label: item.displayName || item.id,
    providerId: item.providerId, providerLabel: item.providerName || item.providerId,
  }));
  const next: MobileAgentModel = {
    ...previous, agents, topics, taskOrder, choices,
    toolReadback: runtime.toolView ? {
      ...runtime.toolView.target, phase: runtime.toolView.phase, error: runtime.toolView.error,
      facts: runtime.toolView.browser ? [
        runtime.toolView.browser.status === BrowserSessionStatus.CLOSED ? '原浏览器已关闭。'
          : runtime.toolView.browser.status === BrowserSessionStatus.UNKNOWN ? '原电脑尚不能确认浏览器状态。'
            : '原电脑上次报告浏览器活跃；这不是当前控制权证明。',
        runtime.toolView.browser.lease === BrowserControlLease.HUMAN ? '控制权由原电脑用户持有。'
          : '控制权按原执行端授权处理，手机只查看记录。',
      ] : runtime.toolView.terminal ? [
        runtime.toolView.terminal.executionTarget === ExecutionTarget.WORKSPACE_SANDBOX
          ? '输出由原沙箱终端提供，手机只读取有界内容。'
          : '实时输出保留在原电脑；当前只读取会话元数据与工具快照。',
      ] : [],
      output: runtime.toolView.output ? { ...runtime.toolView.output,
        status: runtime.toolView.output.status === TerminalSessionStatus.RUNNING ? 'running'
          : runtime.toolView.output.status === TerminalSessionStatus.EXITED ? 'exited'
            : runtime.toolView.output.status === TerminalSessionStatus.KILLED ? 'killed' : 'unknown',
      } : undefined,
    } : undefined,
    ...projectAgentReminders(runtime.reminders, actorId),
    searchResults: runtime.search ? {
      query: runtime.search.query, phase: runtime.search.phase, error: runtime.search.error, hasMore: !!runtime.search.nextCursor,
      items: runtime.search.hits.map(hit => ({
        id: `${hit.kind}:${hit.agentId}:${hit.conversationId}:${hit.messageId}`,
        kind: hit.kind === AgentSearchKind.AGENT ? 'agent' : hit.kind === AgentSearchKind.CONVERSATION ? 'conversation' : 'message',
        agentId: hit.agentId, agentName: hit.agentName, agentVersion: checkedAgentNumber(hit.agentVersion),
        topicId: hit.conversationId, topicTitle: hit.conversationTitle, archived: hit.conversationStatus !== 'active',
        turnId: hit.turnId, messageId: hit.messageId, snippet: hit.snippet,
        source: hit.kind === AgentSearchKind.CONVERSATION ? '话题' : hit.role === MessageRole.USER ? '请求' : '回答',
      })),
    } : previous.searchResults,
    retainedArtifacts: artifacts.filter(artifact => !topics.some(topic => topic.turns.some(turn =>
      turn.artifacts.some(item => item.id === artifact.id && item.version === artifact.version)))).map(artifact => ({
        ownerId: actorId, topicTitle: runtime.conversations.find(item => item.conversationId === artifact.native?.conversationId)?.title ?? '',
        artifact,
      })),
    defaultModel: runtime.runtimeDefault ? modelChoiceId(runtime.runtimeDefault.providerId, runtime.runtimeDefault.modelId) : '',
    modelsAvailable: choices.length > 0, offline: runtime.phase !== 'ready',
    confirming: runtime.submitting,
    actor: { id: actorId, label: actorId, generation: runtime.generation },
    agentId: runtime.selectedAgentId, topicId: runtime.selectedConversationId,
    error: runtime.error || runtime.artifacts?.catalogs[runtime.selectedConversationId]?.error
      || (runtime.queue[runtime.selectedConversationId]?.entries.some(entry => entry.admissionErrorCode)
      ? '排队请求暂时无法执行。请检查原模型、材料和执行端授权，编辑请求或恢复授权后再恢复队列。'
      : previous.error),
  };
  if (runtime.phase === 'ready') {
    next.navigation = next.navigation.filter(entry => agentLocationAccessible(entry, next));
    if (!agentLocationAccessible(next, next)) {
      next.page = 'home'; next.profileAgentId = ''; next.topicId = ''; next.navigation = [];
      next.overlay = { kind: 'none' };
    }
    if (next.page === 'conversation' && next.searchMessageId) {
      const original = runtime.messages[next.topicId]?.find(item => item.messageId === next.searchMessageId);
      const reading = original?.turnId ? runtime.readings[original.turnId] : undefined;
      const exact = next.topics.find(item => item.id === next.topicId)?.turns.some(turn =>
        turn.requestMessageId === next.searchMessageId || turn.answerMessageId === next.searchMessageId
        || turn.process.some(row => row.messageId === next.searchMessageId));
      if (original && reading && reading.phase !== 'loading' && !exact) {
        next.error = '这条原消息缺少可定位的执行记录，请恢复连接后重新搜索。';
      }
    }
  }
  return next;
}

export function projectAgentTurns(
  messages: readonly CachedAgentMessage[], events: Readonly<Record<string, readonly TurnStreamEvent[]>>,
  scope: AgentReadingScope,
  readings?: Readonly<Record<string, TurnReadingRecord>>,
  toolReadbacks?: Readonly<Record<string, AgentToolReadback>>,
  draft?: AgentDraftPayload,
): MobileAgentTurn[] {
  const result: MobileAgentTurn[] = [];
  const seen = new Set<string>();
  for (const original of [...messages].sort((a, b) => a.seq - b.seq)) {
    if (!['user', 'assistant'].includes(original.role)) continue;
    if (!original.turnId) {
      result.push({ id: original.messageId, messageOnly: true,
        requestMessageId: original.role === 'user' ? original.messageId : undefined,
        answerMessageId: original.role === 'assistant' ? original.messageId : undefined,
        request: original.role === 'user' ? original.content : '',
        output: original.role === 'assistant' ? original.content : '',
        phase: original.status === 'failed' ? 'failed' : original.status === 'cancelled' ? 'stopped' : 'complete',
        artifacts: [], process: [], seconds: 0,
        unavailableReason: '此旧消息没有 Turn，仅显示已保存的正文。' });
      continue;
    }
    if (seen.has(original.turnId)) continue;
    seen.add(original.turnId);
    const group = messages.filter(item => item.turnId === original.turnId);
    const message = group.find(item => item.role === 'user') ?? original;
    const assistant = [...group].sort((a, b) => b.seq - a.seq).find(item => item.role === 'assistant');
    let phase: MobileAgentTurn['phase'] = assistant?.status === 'cancelled' ? 'stopped'
      : assistant?.status === 'failed' ? 'failed' : assistant?.status === 'completed' ? 'complete' : 'running';
    const streamEvents = events[original.turnId] ?? [];
    const reading = readings?.[original.turnId] ?? readAgentTurn(streamEvents, scope);
    const { process, answer } = splitTurnReading(reading.rows);
    const output = reading.phase === 'legacy' ? assistant?.content ?? ''
      : reading.phase === 'unavailable' ? '' : answer?.text ?? '';
    const records: MobileAgentTurn['process'] = [];
    for (const row of process) {
      if (row.kind === 'text') {
        records.push({ id: `text:${row.sequence}`, kind: 'note', title: '过程说明', text: row.text, status: 'complete',
          messageId: group.find(item => item.messageId === row.messageId && item.role === 'assistant')?.messageId });
        continue;
      }
      if (row.kind === 'external_activity') {
        // Original activity is read-only. It has no ToolCall authority or action.
        const status = row.status === 'completed' ? 'complete' : row.status === 'failed' ? 'failed'
          : row.status === 'cancelled' || row.status === 'declined' ? 'stopped'
            : row.status === 'running' ? 'running' : 'waiting';
        records.push({ id: `activity:${row.attemptId}:${row.sequence}`, kind: 'note', title: row.title,
          text: row.detail ? `${row.title}\n${row.detail}` : row.title, status,
          truncation: row.capturePending ? '部分文件尚未回收，原回答和执行状态仍然保留。' : undefined });
        continue;
      }
      const record = projectAgentProcess(row, reading, streamEvents, toolReadbacks?.[original.turnId]);
      if (record) records.push(record);
    }
    const activeEvents = streamEvents.filter(event => event.attemptId === reading.attemptId);
    for (const event of activeEvents) {
      switch (event.payload.case) {
        case 'snapshot':
          if (event.payload.value.status === TurnStatus.COMPLETED) phase = 'complete';
          if (event.payload.value.status === TurnStatus.CANCELLED) phase = 'stopped';
          if (event.payload.value.status === TurnStatus.FAILED) phase = 'failed';
          if (event.payload.value.status === TurnStatus.INTERRUPTED) phase = 'failed';
          break;
        case 'done': phase = 'complete'; break;
        case 'cancelled': phase = 'stopped'; break;
        case 'error': if (event.payload.value.terminal) phase = 'failed'; break;
      }
    }
    const decision = readAgentDecisions(original.turnId, reading.attemptId, streamEvents, toolReadbacks?.[original.turnId])
      .find(item => item.status === 'waiting' || item.status === 'expired');
    const decisionDraft = decision && draft?.decisionDrafts.find(item => item.turnId === original.turnId
      && item.toolCallId === decision.toolCallId && item.approvalId === decision.approvalId
      && item.decisionRevision === decision.revision);
    const question = decision?.toolName === 'ask_user' ? readAgentQuestion(decision.arguments) : undefined;
    const expired = decision?.status === 'expired' || (!!decision?.expiresAt && decision.expiresAt <= Date.now());
    const decisionReason = expired ? '这次确认已过期，请读取最新状态。'
      : decision?.toolName === 'ask_user' && !question ? '原问题参数不完整，请重新连接以读取。'
        : question?.browser ? '请在原浏览器归还控制权后继续；手机文字回答不能代替归还。' : '';
    if (decision && !reading.terminal && !['complete', 'stopped', 'failed'].includes(phase)) {
      phase = decision.toolName === 'ask_user' ? 'clarification' : 'approval';
    }
    result.push({ id: original.turnId, request: message.role === 'user' ? message.content : '', output, phase, process: records,
      requestMessageId: message.role === 'user' ? message.messageId : undefined,
      answerMessageId: reading.phase === 'legacy' ? assistant?.messageId
        : answer?.messageId ? group.find(item => item.messageId === answer.messageId && item.role === 'assistant')?.messageId
          : reading.phase === 'ready' && answer && reading.terminal
            && group.filter(item => item.role === 'assistant').length === 1 ? assistant?.messageId : undefined,
      approvalExpired: expired,
      approval: decision?.toolName !== 'ask_user' && decision ? { toolCallId: decision.toolCallId,
        title: decision.toolName, arguments: decision.arguments,
        pending: !!decisionDraft?.pendingCommand, reason: decisionReason } : undefined,
      question: decision?.toolName === 'ask_user' ? { toolCallId: decision.toolCallId, prompt: question?.prompt ?? '原问题暂不可用',
        choices: question?.choices ?? [], draft: decisionDraft?.answer ?? '', pending: !!decisionDraft?.pendingCommand, reason: decisionReason } : undefined,
      unavailableReason: reading.phase === 'unavailable' ? '执行记录不完整，请重新连接以恢复。'
        : reading.phase === 'legacy' ? '此旧记录没有执行事件，仅显示已保存的回答。' : undefined,
      artifacts: [], seconds: 0,
      attachments: message.role === 'user' ? message.attachments?.map(item => ({
        id: item.attachmentId, name: item.filename, size: item.sizeBytes, status: 'ready', resourceId: item.objectRef,
      })) : undefined,
    });
  }
  return result;
}
