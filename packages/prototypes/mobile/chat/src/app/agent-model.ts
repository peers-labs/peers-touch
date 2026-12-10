import type {
  MobileAgentArtifact, MobileAgentModel, MobileAgentTopic, MobileAgentTurn,
} from '@peers-touch/ui-composite';
import { SEED_AGENTS } from '../../../../shared/ui-system/agent/agent-data';
import { chatModels, INITIAL_PROVIDERS, modelKey } from '../../../../shared/ui-system/ai-catalog';
import { planManagementRequest } from './agent-management';
import { sampleResearchProcess } from './agent-process';

export const CURRENT_ACTOR = 'actor-current-user';
export const REPORT_CONTENT = '# 移动端 Agent 调研摘要\n\n## 建议\n\n手机延续同一条工作线：查看进度、补充材料、回答问题和取回成果。\n\n- 远端工作继续使用原执行端。\n- 审批显示动作、对象和执行位置。\n- 草稿与阅读位置在返回后保持。\n\n## 后续核对\n\n原生后台恢复、文件权限及系统分享需在安装版分别验证。\n';
export function reportArtifacts(turnId: string): MobileAgentArtifact[] {
  return [1, 2].map(version => {
    const content = version === 2 ? REPORT_CONTENT : '# 移动端 Agent 调研摘要\n\n第一版：手机沿用电脑端的单 Agent 对话，集中展示工作进度与成果。\n';
    return {
    id: `${turnId}-report`, name: '移动端 Agent 调研摘要.md',
    content, version,
    href: `data:text/markdown;charset=utf-8,${encodeURIComponent(content)}`,
  }; });
}
function turn(id: string, phase: MobileAgentTurn['phase']): MobileAgentTurn {
  return {
    id, phase, request: '整理移动端 Agent 的交互方案，生成一份可分享的调研摘要。',
    output: phase === 'complete'
      ? '已整理好移动端的核心路径：**继续工作、回答问题、决定工具执行、取回成果**。\n\n过程与成果保留在原话题中。话题历史、文件与助手资料各有明确入口，返回后继续原工作。\n\n调研摘要已更新到第 2 版，可在下方打开。'
      : phase === 'clarification' ? '先确认这份摘要的读者，内容深度会据此调整。'
        : '资料已经整理好。写入调研摘要前，需要你确认这一次文件操作。',
    process: sampleResearchProcess(id, phase, reportArtifacts(id)[0].content, REPORT_CONTENT),
    processOrigin: 'sample',
    seconds: 62, artifacts: phase === 'complete' ? reportArtifacts(id) : [],
    modelId: modelKey('ark', 'doubao-seed-2.1-pro'),
  };
}
/** Bounded presentation specimen; it does not emulate Station history. */
export function sampleAgentHistoryPage(older: boolean): MobileAgentTurn[] {
  return older ? [{
    ...turn('turn-earlier', 'complete'), request: '先核对移动端方案的目标与范围。',
    output: '更早的对话已保留。最新工作仍在原话题中，可返回继续。',
    artifacts: [],
  }] : [turn('turn-writing', 'complete')];
}
export function createMobileAgentModel(scenario: string): MobileAgentModel {
  const choices = chatModels(INITIAL_PROVIDERS).filter(model => model.usable).map(model => ({
    id: model.id, modelId: model.modelId, label: model.label,
    providerId: model.providerId, providerLabel: model.provider,
  }));
  const topics: MobileAgentTopic[] = [
    { id: 'mobile-research', agentId: 'agent-assistant', title: '移动端交互调研', time: '刚刚', archived: false,
      updatedAt: Date.now(),
      modelId: '', draft: '', attachments: [], turns: [turn('turn-research', 'approval')], queued: [] },
    { id: 'mobile-writing', agentId: 'agent-assistant', title: '调研摘要与交付', time: '10 分钟前', archived: false,
      updatedAt: Date.now() - 600_000,
      modelId: '', draft: '', attachments: [], turns: [turn('turn-writing', 'complete')], queued: [] },
    { id: 'mobile-clarify', agentId: 'agent-reviewer', title: '核对方案的目标读者', time: '1 小时前', archived: false,
      updatedAt: Date.now() - 3_600_000,
      modelId: '', draft: '', attachments: [], turns: [turn('turn-clarify', 'clarification')], queued: [] },
  ];
  const model: MobileAgentModel = {
    page: ['agent', 'agent-directory', 'agent-empty'].includes(scenario) || !scenario.startsWith('agent-') ? 'home' : 'conversation',
    navigation: [], managementDraft: '',
    agents: SEED_AGENTS.map(agent => ({
      id: agent.id, name: agent.systemOwned ? '小派' : agent.name,
      description: agent.systemOwned ? '使用当前账号有权使用的功能，帮你完成工作。' : agent.description,
      initial: agent.systemOwned ? 'P' : agent.avatarValue,
      enabled: agent.status === 'active', systemOwned: !!agent.systemOwned,
      soul: '清楚、诚实、简洁地协助用户。结论应能追溯到资料。',
      instructions: '先核对现有资料，再执行用户请求。保留草稿，外部操作按实际授权执行。',
      ownerId: CURRENT_ACTOR, version: 1, bindings: [],
    })),
    topics, taskOrder: { pinned: [], unpinned: topics.map(topic => topic.id) },
    agentId: 'agent-assistant', topicId: 'mobile-writing', overlay: { kind: 'none' },
    searchOpen: false, search: '', homePane: 'tasks', searchTurnId: '', showArchived: false,
    newAgentName: '', newAgentDescription: '', newAgentInstructions: '',
    offline: scenario === 'agent-offline', confirming: scenario === 'agent-command-unknown',
    modelsAvailable: scenario !== 'agent-model-missing',
    defaultModel: modelKey('ark', 'doubao-seed-2.1-pro'), choices,
    formName: '',
    answerDraft: '', selectedTurnId: '', notice: '', error: '',
    actor: { id: CURRENT_ACTOR, label: '当前账号', generation: 1 },
    profileAgentId: '',
    resources: [
      { id: 'resource-terms', label: '我的术语表', ownerId: CURRENT_ACTOR, grantedActorIds: [],
        content: '# 我的术语表\n\nAgent：助手\nStation：站点\nTopic：话题\n' },
      { id: 'resource-shared', label: '共享词表', ownerId: 'actor-other-user', grantedActorIds: [CURRENT_ACTOR],
        content: '# 共享词表\n\n当前账号已获准读取这份团队词表。\n\n审批：对本次具体操作作出决定。\n' },
      { id: 'resource-private-other', label: '他人的私有资料', ownerId: 'actor-other-user', grantedActorIds: [],
        content: '不可向当前账号展示。' },
    ],
    tasks: [], retainedArtifacts: [], personalPreferences: '回答清楚、简洁，完成后给出可核对结果。', preferenceVersion: 1,
  };
  if (scenario === 'agent-tool-view' || scenario === 'agent-tool-view-loading') {
    const target = topics.find(item => item.id === model.topicId)!;
    target.draft = '保留查看前的草稿';
    target.turns[0].phase = 'complete';
    target.turns[0].processOrigin = 'sample';
    target.turns[0].process = [
      { id: 'sample-diff', kind: 'file-write', title: '更新调研摘要', status: 'complete', path: '摘要.md',
        unifiedDiff: '--- a/摘要.md\n+++ b/摘要.md\n@@ -1 +1 @@\n-旧摘要\n+补充原执行端权限边界',
        diffStats: { added: 1, deleted: 1 }, truncation: '差异仅保留本次已记录的片段，完整版本见本轮成果。' },
      { id: 'sample-browser', kind: 'browser', title: '查看网页快照', status: 'complete',
        sessionId: 'sample-browser-session', tabId: 'sample-tab', generation: '7', snapshotRef: 'g7',
        url: 'https://example.org/research', pageTitle: '移动端资料', text: '已记录的页面正文。\n此快照不是实时网页。',
        reason: '浏览器由原电脑执行。需要接管时，请回到原电脑。' },
      { id: 'sample-terminal', kind: 'terminal', title: '读取终端输出', status: 'failed',
        sessionId: 'sample-terminal-session', text: '检查失败：原执行端不可用。',
        reason: '电脑终端的实时输出保留在原设备。本记录可读，手机不能启动通用 shell。' },
    ];
    for (const entry of target.turns[0].process) {
      if (entry.kind === 'browser' || entry.kind === 'terminal') entry.source = {
        conversationId: target.id, turnId: target.turns[0].id, attemptId: 'sample-attempt',
        toolCallId: entry.id, sequence: entry.kind === 'browser' ? '2' : '3',
      };
    }
    if (scenario === 'agent-tool-view-loading') model.toolReadback = {
      ...target.turns[0].process[1].source!, phase: 'loading', error: '', facts: [],
    };
  }
  if (scenario.startsWith('agent-reminder-')) {
    model.page = 'reminders';
    model.tasks = scenario === 'agent-reminder-empty' || scenario === 'agent-reminder-loading' ? [] : [{
      id: 'sample-reminder', ownerId: CURRENT_ACTOR, title: '每日调研摘要',
      schedule: '每天 09:00 · Asia/Shanghai', nextRunAt: '2026-12-09T09:00:00+08:00', status: 'active', version: 3,
      source: { agentId: topics[1].agentId, conversationId: topics[1].id,
        prompt: '整理我的调研摘要', lastStatus: 'failed', lastError: '' },
    }];
    model.reminderReadback = {
      phase: scenario === 'agent-reminder-loading' ? 'loading' : scenario === 'agent-reminder-error' ? 'failed' : 'ready',
      error: scenario === 'agent-reminder-error' ? '提醒暂时无法读取，请重试。' : '',
      hasMore: scenario === 'agent-reminder-page',
      detail: {
        jobId: 'sample-reminder', phase: scenario === 'agent-reminder-detail-error' ? 'failed'
          : scenario === 'agent-reminder-detail-loading' ? 'loading' : 'ready',
        error: scenario === 'agent-reminder-detail-error' ? '执行记录暂时无法读取，请重试。' : '',
        hasMore: true,
        runs: [{
          id: 'sample-reminder-run', status: 'failed', time: '2026/12/7 09:00', error: '执行端暂时离线。',
          conversationId: topics[1].id, turnId: topics[1].turns[0].id,
        }],
      },
    };
  }
  if (scenario.startsWith('agent-search-')) {
    topics[1].turns[0].requestMessageId = 'sample-writing-request';
    topics[1].turns[0].answerMessageId = 'sample-writing-answer';
    model.page = 'home'; model.searchOpen = true; model.search = '调研';
    model.searchResults = {
      query: '调研', phase: scenario === 'agent-search-loading' ? 'loading' : scenario === 'agent-search-error' ? 'failed' : 'ready',
      error: scenario === 'agent-search-error' ? '搜索暂时不可用，请重试。' : '', hasMore: scenario === 'agent-search-page',
      items: scenario === 'agent-search-loading' ? [] : [{
        id: 'search-writing', kind: 'message', agentId: 'agent-assistant', agentName: '小派', agentVersion: 1,
        topicId: 'mobile-writing', topicTitle: '调研摘要与交付', archived: false, turnId: 'turn-writing',
        messageId: 'sample-writing-answer', snippet: '已整理好移动端的核心路径。调研摘要已更新。', source: '回答',
      }],
    };
    if (['agent-search-process', 'agent-search-request', 'agent-search-legacy'].includes(scenario)) {
      const target = topics[1].turns[0];
      topics[1].turns = [turn('before-search', 'complete'), target, turn('after-search', 'complete')];
      topics[1].turns[0].output = Array.from({ length: 15 }, () => '前面的原型对话内容，保持原工作阅读位置。').join('\n\n');
      const hit = model.searchResults.items[0];
      if (scenario === 'agent-search-request') {
        hit.messageId = target.requestMessageId!; hit.source = '请求';
      } else if (scenario === 'agent-search-process') {
        target.process.unshift({ id: 'sample-process-text', messageId: 'sample-process-message',
          kind: 'note', title: '过程说明', status: 'complete', text: '调研中间原文：先核对来源，再输出摘要。' });
        hit.messageId = 'sample-process-message'; hit.snippet = '调研中间原文：先核对来源，再输出摘要。';
      } else {
        target.id = 'sample-legacy-message'; target.messageOnly = true; target.request = '';
        target.requestMessageId = undefined; target.process = [];
        target.answerMessageId = 'sample-legacy-message';
        target.unavailableReason = '此旧消息没有 Turn，仅显示已保存的正文。';
        hit.messageId = target.id; hit.turnId = target.id;
      }
    }
  }
  if (['agent', 'agent-empty'].includes(scenario) || !scenario.startsWith('agent-')) {
    model.topicId = 'peer-welcome';
    model.topics = [{ id: 'peer-welcome', agentId: 'agent-assistant', title: '与小派一起工作', time: '刚刚', archived: false,
      updatedAt: Date.now(),
      modelId: '', draft: '', attachments: [], turns: [], queued: [] }, ...topics];
    model.taskOrder.unpinned.unshift('peer-welcome');
  }
  if (scenario === 'agent-empty') model.agents = model.agents.filter(agent => agent.systemOwned);
  if (['agent-approval', 'agent-expired'].includes(scenario)) {
    model.topicId = 'mobile-research';
    topics[0].turns[0].approvalExpired = scenario === 'agent-expired';
  }
  if (scenario === 'agent-clarification') { model.agentId = 'agent-reviewer'; model.topicId = 'mobile-clarify'; }
  if (scenario === 'agent-upload-error') {
    topics[1].draft = '请结合附件补充摘要。';
    topics[1].attachments = [{ id: 'failed-file', name: '调研参考资料.pdf', size: 824_000, status: 'failed' }];
  }
  if (scenario === 'agent-material-unknown') {
    model.page = 'conversation'; model.agentId = topics[1].agentId; model.topicId = topics[1].id;
    topics[1].draft = '请结合材料补充摘要。';
    topics[1].attachments = [{ id: 'unknown-file', name: '会议记录.txt', size: 824, status: 'unknown',
      reason: '上传结果尚未确认。确认只读取原结果。' }];
  }
  if (scenario === 'agent-artifact-native') {
    const source = topics.find(topic => topic.turns.some(turn => turn.artifacts.length));
    if (source) {
      model.topicId = source.id; model.agentId = source.agentId;
      for (const turn of source.turns) for (const artifact of turn.artifacts) artifact.native = {
        conversationId: source.id, versionId: `specimen-v${artifact.version}`, sourceTurnId: turn.id,
        state: 'ready', canOutput: true,
      };
    }
  }
  if (scenario === 'agent-profile-conflict' || scenario === 'agent-scope-denied') {
    const request = scenario === 'agent-profile-conflict' ? '把review-bot改成简短回答' : '修改其他用户的私有助手';
    const change = planManagementRequest(model, request);
    if (change) topics[1].turns = [{ ...turn('turn-management', 'approval'), request, output: '请核对本次改动。', change }];
    if (scenario === 'agent-profile-conflict') {
      const agent = model.agents.find(item => item.id === 'agent-reviewer');
      if (agent) {
        agent.version = 2;
        agent.instructions = '优先列出检查项；这是其他端刚更新的指令。';
      }
    }
  }
  if (scenario === 'agent-long-content') {
    topics[1].title = '移动端与桌面端 Agent 核心交互完整生命周期的调研摘要';
    for (const artifact of topics[1].turns[0].artifacts)
      artifact.name = '移动端与桌面端 Agent 交互完整生命周期调研摘要最终版本.md';
    topics[1].history = { hasOlder: true, hasNewer: false, loading: false, revision: 1 };
    topics[1].readingState = { turnId: 'turn-writing', expandedProcessIds: [] };
  }
  if (scenario === 'agent-material-snapshot' || scenario === 'agent-material-revoked') {
    const resource = model.resources.find(item => item.id === 'resource-shared')!;
    topics[1].turns[0].attachments = [{ id: 'submitted-shared', resourceId: resource.id, name: resource.label,
      size: resource.content.length, status: 'ready', contentSnapshot: resource.content }];
    resource.content = '# 共享词表\n\n这份资料后来已经更新。';
    model.agents[0].bindings = [resource.id];
    if (scenario === 'agent-material-revoked') resource.grantedActorIds = [];
  }
  if (scenario.startsWith('agent-desktop-')) {
    const source = topics[0];
    model.topicId = source.id;
    source.title = '电脑上的移动端交互调研';
    source.continuation = { taskId: 'task-desktop-research', conversationId: source.id,
      startedOn: 'desktop', revision: 4,
      placement: { kind: 'desktop', label: '我的 MacBook', ready: scenario !== 'agent-desktop-offline'
        && scenario !== 'agent-desktop-reconnect' },
      access: scenario === 'agent-desktop-readonly' ? 'read' : 'respond' };
    source.turns[0].directionBoundary = { attemptId: 'attempt-desktop-1', toolBatchId: 'batch-desktop-1',
      iteration: 2, state: 'running_tool' };
    source.draft = '补充：请保留桌面端完整工作台，手机集中处理待办。';
    if (scenario === 'agent-desktop-reconnect') source.turns[0].phase = 'waiting-device';
    if (scenario === 'agent-desktop-result' || scenario === 'agent-desktop-local-file') {
      source.turns[0] = { ...turn('turn-research', 'complete'), artifacts: reportArtifacts('turn-research')
        .map(artifact => ({ ...artifact, localOnly: scenario === 'agent-desktop-local-file' })) };
    }
  }
  if (model.page === 'conversation') {
    const selected = model.topics.find(item => item.id === model.topicId);
    if (selected) selected.lastOpenedAt = Date.now();
  }
  return model;
}
