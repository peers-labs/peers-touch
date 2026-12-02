import { useEffect, useRef, useState } from 'react';
import { archiveCurrent, currentCriteria, initialWorkspace, loadWorkspace, message, newTask, resultName, resultText,
  clubSource, STORAGE_KEY, type ObjectKind, type Reference, type Task } from './state';
import { advance, briefFromSources, checkArtifact, consumeSteering, generate, planFor, prepareInput, rebaseDraft } from './engine';
import { agentProblem, findModel, modelProblemFor, requestProblem, type AgentConfig, type AgentSnapshot, type Extension, type MemoryEntry } from './capabilities';
import { prototypeId } from './identity';
import { contextWindow, recordTurn } from './sessionHistory';
import { loadedSkills, skillConfig } from './skills';
import { mcpConfig, mcpConnectionProblem, mcpResult } from './mcp';
import { pluginConfig, pluginConnectionProblem, pluginResult } from './plugins';
import { runHooks } from './hooks';
import { newMemory, recalledMemories, revisedMemory } from './knowledgeMemory';
import { questionErrors, questionsFor, questionSummary } from './questions';
import { recoveryPrerequisite, simulatedFailure, type RunFailure } from './recovery';
import { authorize, grantPermission, permissionDecision, permissionRequest, receipt, rootProblem, type PermissionAction, type PermissionGrant } from './authority';
import { performRuntime, runtimePermissionContinuation, type RuntimeOperation } from './runtimeObjects';
import { artifactFiles, commitFiles, editFile, fileProblem, restoreFiles } from './artifacts';
import { goalEvent, goalProblem, newGoal, syncGoal } from './goals';
import { discoveryCatalog } from './dailyCapabilities';
import { nextDue, scheduleProblem, type ScheduleRun } from './schedules';

const activePhases = ['question', 'approval', 'running', 'offline', 'paused', 'stopping', 'reconcile'];
export function useWorkspace() {
  const [state, setState] = useState(loadWorkspace);
  const [unavailable, setUnavailable] = useState(false);
  const [notice, setNotice] = useState('');
  const [clock, setClock] = useState(Date.now);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const task = state.tasks.find(t => t.id === state.selectedId)!;
  const agent = state.agents.find(a => a.id === task.agentId);
  const selectedModel = findModel(task.modelOverride ?? state.defaultModel);
  const modelProblem = modelProblemFor(task.kind, task.modelOverride ?? state.defaultModel);
  const request = task.requestOverride ?? state.defaultRequest;
  const availableMemories = agent?.memoryEnabled ? recalledMemories(state.memories, task.agentId, task.workRoot, task.draft || task.title) : [];
  const capabilityProblem = agentProblem(agent, state.extensions) ?? modelProblem ?? requestProblem(request, selectedModel);
  const update = (id: string, mutate: (t: Task) => Task) =>
    setState(s => ({ ...s, tasks: s.tasks.map(t => {
      if (t.id !== id) return t;
      const next = mutate(t);
      return recordTurn({ ...next, updatedAt: next.messages.length !== t.messages.length ? new Date().toISOString() : next.updatedAt,
        messages: next.messages.map(m => m.turnId || t.messages.some(old => old.id === m.id)
        ? m : { ...m, turnId: next.currentTurnId }) });
    }) }));
  const patch = (values: Partial<Task>) => update(task.id, t => ({ ...t, ...values }));
  const notify = (text: string) => setNotice(text);
  const clearTimer = (id: string) => {
    const pending = timers.current.get(id);
    if (pending) clearTimeout(pending);
    timers.current.delete(id);
  };
  useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }, [state]);
  useEffect(() => { const id = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(id); }, []);
  useEffect(() => {
    for (const schedule of state.schedules) {
      if (schedule.enabled && schedule.nextDue && schedule.nextDue <= clock) fireSchedule(schedule.id);
      for (const run of schedule.runs.filter(r => ['queued', 'running', 'failed', 'unknown'].includes(r.status))) {
        const owner = state.tasks.find(t => t.id === run.taskId);
        const turn = owner?.turns.find(t => t.scheduleRunId === run.id);
        const queued = owner?.queue.some(q => q.scheduleRunId === run.id);
        const cancelled = owner?.queueHistory.some(q => q.scheduleRunId === run.id && q.status === 'cancelled');
        const status: ScheduleRun['status'] = cancelled ? 'cancelled' : owner?.outcome === 'unknown' && turn?.id === owner.currentTurnId ? 'unknown'
          : owner?.phase === 'failed' && turn?.id === owner.currentTurnId ? 'failed'
            : turn?.endedAt && turn.phase === 'review' ? 'replied' : turn && !turn.endedAt ? 'running' : queued ? 'queued' : run.status;
        if (status !== run.status) setState(s => ({ ...s, schedules: s.schedules.map(x => x.id !== schedule.id ? x : { ...x,
          runs: x.runs.map(r => r.id !== run.id ? r : { ...r, status, turnId: turn?.id, version: turn?.version,
            detail: status === 'replied' ? '本轮已回复（模拟），成果仍需检查。' : status === 'cancelled' ? '已取消待处理要求，未开始执行。'
              : status === 'unknown' ? '本轮结果未知，需先核对，不能重放。' : status === 'failed' ? owner?.failure?.detail ?? '本轮失败。' : '在目标任务的同一上下文中执行（模拟）。' }) }) }));
      }
    }
  }, [state.schedules, state.tasks, clock]);
  useEffect(() => () => { for (const id of timers.current.values()) clearTimeout(id); }, []);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    for (const t of state.tasks) {
      const synced = syncGoal(t);
      if (synced !== t) { update(t.id, syncGoal); continue; }
      if (!unavailable && !t.archived && t.phase === 'running' && !t.holdExecution && !t.human && !timers.current.has(t.id)) {
        timers.current.set(t.id, setTimeout(() => {
          timers.current.delete(t.id);
          update(t.id, current => {
            if (current.kind === 'general') return { ...current, phase: 'review', progress: 3,
              messages: [...current.messages, message('agent', '可以一起完成资料整理或代码修复。这个原型能实际演示读书会方案与登录返回修复；自由问答还没有连接真实模型。')] };
            return advance(current);
          });
        }, 3500));
      }
      if (!unavailable && !t.archived && t.phase === 'review' && t.queue.length && !t.queuePaused && !t.blockedOn && !t.queueEdit) admitNext(t.id);
      else if (!unavailable && !t.archived && t.goal?.status === 'active' && (t.phase === 'review' || t.phase === 'empty')
        && !t.queue.length && !t.blockedOn && !t.queueEdit && t.resultEdit === undefined) continueGoal(t.id);
    }
  }, [state.tasks, unavailable]);
  function begin(t: Task, text: string, reference?: Reference, scheduleRunId?: string): Task {
    t = recordTurn(t);
    t = { ...t, workRoot: t.execution.root };
    const config = state.agents.find(a => a.id === t.agentId);
    if (!config || agentProblem(config, state.extensions)) return t;
    const bound = state.extensions.filter(e => config.extensionIds.includes(e.id));
    const loaded = loadedSkills(bound, text, t.workRoot);
    if (loaded.problem) { notify(loaded.problem); return t; }
    const extensions = [...bound.filter(e => e.kind !== 'Skill' && e.enabled), ...loaded.skills].map(e => structuredClone(e));
    const turnId = prototypeId();
    const hooks = runHooks(extensions, 'input.before', text, { turnId, plan: config.mode === 'plan' });
    if (hooks.blocked) {
      notify('输入前 Hook 阻止本次开始。草稿保留，修复或停用规则后重新发送。');
      return { ...t, hookReceipts: [...t.hookReceipts, ...hooks.receipts], notes: [...t.notes, '输入前 Hook 失败，未开始新一轮；输入和资料保留。'] };
    }
    const boundKnowledge = state.knowledge.filter(k => config.knowledgeIds.includes(k.id));
    const knowledge = boundKnowledge.filter(k => k.status === 'ready' && (k.scope === 'personal' || k.root === t.workRoot))
      .map(k => ({ id: `knowledge:${k.id}`, name: `${k.name} · v${k.revision}`, text: k.text, origin: k.source, revision: k.revision, readStatus: 'ready' as const, consumed: true }));
    const memories = config.memoryEnabled && !t.memoryExcluded
      ? recalledMemories(state.memories, config.id, t.workRoot, text, t.memoryExcludedIds) : [];
    const selection = t.modelOverride ?? state.defaultModel;
    const model = findModel(selection);
    if (!model) return t;
    if (t.sources.some(s => s.imageSvg) && !model.images) { notify('已选资料包含图像，本任务模型不支持图片。选择视觉模型后继续，原图像与草稿保留。'); return t; }
    const kind = t.phase === 'empty' && t.kind === 'general'
      ? /修复|代码|bug|登录/i.test(text) ? 'code' : t.sources.length || /整理|资料|建议|访谈|写/.test(text) ? 'writing' : 'general'
      : t.kind;
    const request = t.requestOverride ?? state.defaultRequest;
    const problem = modelProblemFor(kind, selection) ?? requestProblem(request, model);
    if (problem) { notify(problem); return t; }
    if (t.outcome === 'unknown' || t.failure?.delivery === 'unknown') { notify('上次执行结果未知，先核对已有变化。新输入和模型选择已保留。'); return t; }
    const hasResult = t.progress >= 3 && t.kind !== 'general' && t.agentSnapshot?.mode !== 'plan';
    const cited = reference ? `\n\n引用 ${reference.name} · v${reference.version}\n> ${reference.text}` : '';
    const runSources = [...t.sources.filter(s => !s.readStatus || s.readStatus === 'ready').map(s => ({ ...s, consumed: true })), ...knowledge];
    const sourcesChanged = JSON.stringify(runSources.map(s => [s.id, s.text])) !== JSON.stringify(t.runSources.map(s => [s.id, s.text]));
    const brief = hasResult && !t.agentSnapshot?.memories?.length && !sourcesChanged ? t.brief
      : briefFromSources(runSources, t.briefWithoutMemory ?? t.brief);
    const baseInstructions = [config.instructions, ...extensions.filter(e => e.kind === 'Skill').flatMap(e =>
      [e.config, ...skillConfig(e).resources.map(r => r.text)]), ...hooks.rules].filter(Boolean);
    const briefWithoutMemory = prepareInput({ ...t, kind, brief, instructions: [...baseInstructions, text], inputApplied: false }).brief;
    const snapshot: AgentSnapshot = { id: config.id, name: config.name, revision: config.revision,
      model: model.name, modelSelection: { ...selection }, modelSource: t.modelOverride ? 'topic' : 'account',
      request: { ...request }, requestSource: t.requestOverride ? 'topic' : 'account',
      mode: config.mode, maxSteps: config.maxSteps,
      soul: config.soul, instructions: config.instructions, extensions, knowledgeIds: [...config.knowledgeIds], memoryEnabled: config.memoryEnabled, memories: structuredClone(memories) };
    const authority = structuredClone(t.execution);
    const begun = recordTurn(prepareInput({ ...t, kind, agentSnapshot: snapshot, currentTurnId: turnId, authority, pendingPermission: undefined,
      goal: t.goal?.status === 'active' ? { ...t.goal, turnIds: [...t.goal.turnIds, turnId] } : t.goal,
      permissionGrants: t.permissionGrants.filter(g => g.scope === 'task'),
      turns: [...t.turns.map(turn => turn.endedAt ? turn : { ...turn, endedAt: new Date().toISOString() }),
        { id: turnId, scheduleRunId, startedAt: new Date().toISOString(), phase: 'running', snapshot: structuredClone(snapshot),
          sources: structuredClone(runSources), context: contextWindow(t), authority: structuredClone(authority), activities: [], version: t.version }],
      title: t.phase === 'empty' ? text.slice(0, 24) : t.title, draft: '', reference: undefined,
      phase: !hasResult && kind !== 'general' ? 'question' : 'running', progress: 1, versions: archiveCurrent(t),
      version: hasResult ? t.version + 1 : t.version, checkedVersion: undefined, acceptedVersion: undefined,
      viewedVersion: undefined, baseText: hasResult ? resultText(t) : undefined,
      resultText: hasResult ? resultText(t) : undefined, revisionReference: reference,
      runSources, brief, briefWithoutMemory,
      skillReceipts: loaded.skills.map(e => ({ id: e.id, name: e.name, revision: e.revision ?? 1, version: skillConfig(e).version,
        files: ['SKILL.md', ...skillConfig(e).resources.map(r => r.path)] })),
      hookReceipts: [...t.hookReceipts, ...hooks.receipts], hookBlocked: false, hookBypassIds: [],
      // The bounded amendment parser is not a model prompt. Identity stays in the typed snapshot.
      instructions: [...baseInstructions, ...memories.map(m => m.text), text], inputApplied: false,
      checks: [], humanConfirmed: false, plan: t.plan.filter(p => p.origin === 'user'), question: undefined, blockedOn: undefined,
      budgetExhausted: false, extraStepBudget: 0, failure: undefined, outcome: undefined,
      usedMemory: memories.map(m => `${m.text}（记忆 v${m.revision} · ${m.source}）`).join('\n') || undefined,
      activities: [`采用我的助手 ${config.name} · v${config.revision} · ${model.name}（模拟）`,
        `模型 ${selection.providerId}/${selection.modelId} · ${selection.variant ?? '标准'} · 最大输出 ${request.maxOutputTokens}（模拟）`,
        ...extensions.filter(e => e.kind === 'Skill')
          .map(e => `Skill「${e.name}」 ${skillConfig(e).version} · SKILL.md 与 ${skillConfig(e).resources.length} 个资源已加载（模拟）`),
        ...hooks.receipts.map(r => `${r.name} · ${r.status} · ${r.detail}`),
        ...memories.map(m => `采用已确认记忆 v${m.revision} · ${m.source}（触发词模拟）`),
        ...boundKnowledge.filter(k => k.status !== 'ready' || (k.scope === 'root' && k.root !== t.workRoot))
          .map(k => `未采用知识 ${k.name}：${k.status !== 'ready' ? k.problem ?? '尚未索引' : '不在本任务工作根范围'}。配置和正文保留。`),
        ...(kind === 'code' ? ['已选择 peers-demo 的返回文件与登录验证页（示例）']
          : runSources.map(s => `已读取 ${s.name}，保留本轮快照（场景模拟）`))],
      messages: [...t.messages, { ...message('user', text + cited), turnId }, { ...message('agent', kind === 'code'
        ? '我会先确认复现位置，再检查相关代码。'
        : reference ? `我会根据你对这段的要求生成新版本，保留 v${reference.version}。`
          : kind === 'writing' ? hasResult ? '继续修改当前稿，保留你已经写入的内容。'
            : `已读 ${runSources.length} 份资料。先确认人数、预算和活动方式，再安排方案。` : '我来想一想。'), turnId }] }));
    return begun.phase === 'question' ? { ...begun, question: questionsFor(begun) } : begun;
  }
  function send() {
    const text = task.draft.trim();
    if (!text) return;
    if (task.archived) { notify('先在会话管理恢复任务，再发送。草稿保留。'); return; }
    if (unavailable || capabilityProblem) { notify(capabilityProblem ?? '助手暂时无法连接，文字和资料已保留。'); return; }
    if (activePhases.includes(task.phase)) {
      const input = { id: prototypeId(), text, reference: task.reference };
      if (task.inputMode === 'steer' && task.phase === 'running' && task.supportsSteering && !task.human) {
        patch({ draft: '', reference: undefined, steering: [...task.steering, { ...input, status: 'pending' }] });
      } else {
        patch({ draft: '', reference: undefined, queue: [...task.queue, input] });
      }
      return;
    }
    update(task.id, t => begin(t, text, task.reference));
  }
  function admitNext(id: string) {
    update(id, t => {
      if (unavailable || agentProblem(state.agents.find(a => a.id === t.agentId), state.extensions)
        || modelProblemFor(t.kind, t.modelOverride ?? state.defaultModel)
        || requestProblem(t.requestOverride ?? state.defaultRequest, findModel(t.modelOverride ?? state.defaultModel))
        || t.blockedOn || t.phase !== 'review' || t.queueEdit || !t.queue.length) return t;
      const [next, ...rest] = t.queue;
      const begun = begin(t, next.text, next.reference, next.scheduleRunId);
      if (begun.currentTurnId === t.currentTurnId) return { ...t, queuePaused: true };
      return { ...begun, draft: t.draft, reference: t.reference, queue: rest, queuePaused: false,
        queueHistory: [...t.queueHistory, { ...next, status: 'started' }],
        phase: 'running' };
    });
  }
  function startNew(kind: Task['kind'] = 'general', agentId?: string) {
    const selected = state.agents.find(a => a.id === agentId);
    const t = { ...newTask(selected?.kind ?? kind), ...(agentId ? { agentId } : {}) };
    setState(s => ({ ...s, selectedId: t.id, tasks: [t, ...s.tasks], lastTaskIds: {
      ...s.lastTaskIds, [task.agentId]: task.id, [t.agentId]: t.id,
    } }));
  }
  function selectTask(id: string) {
    setState(s => {
      const next = s.tasks.find(t => t.id === id);
      const current = s.tasks.find(t => t.id === s.selectedId);
      return next ? { ...s, selectedId: id, lastTaskIds: {
        ...s.lastTaskIds, ...(current ? { [current.agentId]: current.id } : {}), [next.agentId]: id,
      } } : s;
    });
  }
  function selectAgent(id: string) {
    setState(s => {
      const agent = s.agents.find(a => a.id === id);
      if (!agent) return s;
      const current = s.tasks.find(t => t.id === s.selectedId);
      const next = s.tasks.find(t => t.id === s.lastTaskIds?.[id] && t.agentId === id)
        ?? s.tasks.find(t => t.agentId === id && !t.archived);
      const fresh = next ?? { ...newTask(agent.kind), agentId: id };
      return { ...s, selectedId: fresh.id, tasks: next ? s.tasks : [fresh, ...s.tasks], lastTaskIds: {
        ...s.lastTaskIds, ...(current ? { [current.agentId]: current.id } : {}), [id]: fresh.id,
      } };
    });
  }
  function saveGoal() {
    const d = task.goalDraft;
    if (!d || goalProblem(d) || activePhases.includes(task.phase)) return;
    patch({ goal: task.goal ? goalEvent({ ...task.goal, ...d, completedVersion: undefined }, 'paused', '目标条件已调整，需要重新检查当前版。', task) : newGoal(d),
      goalDraft: undefined, acceptance: d.criteria, checkedVersion: undefined, acceptedVersion: undefined, humanConfirmed: false, checks: [] });
  }
  function installDiscovery(id: string) {
    setState(s => {
      const extension = discoveryCatalog.find(e => e.id === id);
      if (!extension || s.extensions.some(e => e.id === id)) return s;
      if (s.discovery.fixture === 'offline') return { ...s, discovery: { ...s.discovery, problem: '目录连接失败（模拟）。没有安装；搜索与原任务保留。恢复连接后重试。',
        receipts: [...s.discovery.receipts, `${extension.name} · 安装失败 · 未写入目录`] } };
      return { ...s, extensions: [...s.extensions, structuredClone(extension)],
        discovery: { ...s.discovery, problem: undefined, receipts: [...s.discovery.receipts, `${extension.name} · 1.0.0 · 已保存到个人 ${extension.kind} 目录（模拟），尚未绑定`] } };
    });
  }
  function saveSchedule() {
    const d = state.scheduleDraft;
    if (!d || scheduleProblem(d) || state.tasks.find(t => t.id === d.taskId)?.agentId !== d.agentId) return;
    setState(s => {
      const old = s.schedules.find(x => x.id === d.id);
      const next = { ...d, removed: false, revision: (old?.revision ?? 0) + 1, nextDue: nextDue(d), runs: old?.runs ?? [] };
      return { ...s, scheduleDraft: undefined, schedules: old ? s.schedules.map(x => x.id === d.id ? next : x) : [...s.schedules, next] };
    });
  }
  function toggleSchedule(id: string) {
    setState(s => ({ ...s, schedules: s.schedules.map(x => {
      if (x.id !== id) return x;
      if (!x.enabled && scheduleProblem(x)) { notify(scheduleProblem(x)!); return x; }
      return { ...x, enabled: !x.enabled, nextDue: x.enabled ? x.nextDue : nextDue(x) };
    }) }));
  }
  function fireSchedule(id: string, manual = false, retryId?: string) {
    setState(s => {
      const schedule = s.schedules.find(x => x.id === id);
      if (!schedule || schedule.removed || (!manual && !schedule.enabled)) return s;
      const oldRun = retryId ? schedule.runs.find(r => r.id === retryId) : undefined;
      const slot = oldRun?.slot ?? (manual ? Math.floor(Date.now() / 60000) * 60000 : schedule.nextDue!);
      if ((!manual && slot > Date.now()) || (!retryId && schedule.runs.some(r => r.slot === slot))) { notify('这个时段已有运行记录，未重复发送。'); return s; }
      const t = s.tasks.find(t => t.id === schedule.taskId);
      if (oldRun?.turnId) { notify('本次已开始过。在原任务恢复或读取结果，不创建重复轮次。'); return s; }
      const problem = !t || t.archived ? '目标任务不可用或已归档，请先恢复。'
        : t.agentId !== schedule.agentId ? '目标任务助手已改变，请更新定时配置。'
          : t.outcome === 'unknown' ? '目标任务结果未知，先核对已有操作。'
            : unavailable ? '助手连接不可用，定时要求保留。'
              : agentProblem(s.agents.find(a => a.id === schedule.agentId), s.extensions)
                ?? modelProblemFor(t.kind, t.modelOverride ?? s.defaultModel)
                ?? requestProblem(t.requestOverride ?? s.defaultRequest, findModel(t.modelOverride ?? s.defaultModel));
      if (oldRun && (!['failed', 'unknown'].includes(oldRun.status) || (t && activePhases.includes(t.phase)))) {
        notify('先在原任务核对并完成恢复，不重放未知或进行中的轮次。'); return s;
      }
      const run: ScheduleRun = { id: prototypeId(), slot, time: new Date().toISOString(), taskId: schedule.taskId,
        status: problem ? 'failed' : 'queued', detail: problem ?? '已进入目标任务准入，草稿与资料保留（模拟）。' };
      let updated = t;
      if (!problem && t) {
        if (activePhases.includes(t.phase) || t.queue.length || t.queueEdit) updated = { ...t, queue: [...t.queue, { id: prototypeId(), text: schedule.prompt, scheduleRunId: run.id }] };
        else {
          const begun = begin(t, schedule.prompt, undefined, run.id);
          if (begun.currentTurnId === t.currentTurnId) { run.status = 'failed'; run.detail = '输入准入失败，请检查能力或 Hook 后重试；原要求保留。'; }
          else { updated = { ...begun, draft: t.draft, reference: t.reference }; run.status = 'running'; run.turnId = begun.currentTurnId; }
        }
      }
      const next = !manual ? schedule.mode === 'once' ? undefined : nextDue(schedule) : schedule.nextDue;
      return { ...s, tasks: s.tasks.map(x => x.id === updated?.id ? updated! : x), schedules: s.schedules.map(x => x.id === id
        ? { ...x, enabled: !manual && schedule.mode === 'once' ? false : x.enabled, nextDue: next, runs: [...x.runs, run] } : x) };
    });
  }
  function removeSchedule(id: string) {
    setState(s => {
      const scheduled = new Set(s.schedules.find(x => x.id === id)?.runs.map(r => r.id));
      return { ...s, schedules: s.schedules.map(x => x.id === id ? { ...x, enabled: false, removed: true, nextDue: undefined } : x),
        tasks: s.tasks.map(t => ({ ...t, queue: t.queue.filter(q => !q.scheduleRunId || !scheduled.has(q.scheduleRunId)),
          queueHistory: [...t.queueHistory, ...t.queue.filter(q => q.scheduleRunId && scheduled.has(q.scheduleRunId)).map(q => ({ ...q, status: 'cancelled' as const }))] })) };
    });
    notify('定时项已删除，未开始的要求已取消；已运行轮次与历史保留。');
  }
  function continueGoal(id: string) {
    update(id, t => {
      const g = t.goal;
      if (!g || g.status !== 'active' || !['empty', 'review'].includes(t.phase)) return t;
      if (g.turnIds.length >= g.maxRounds) return { ...t, goal: goalEvent(g, 'paused', '轮数预算已用完，等待追加或确认成果。', t) };
      const begun = begin(t, `持续目标：${g.title}\n完成条件：${g.criteria}\n继续核查尚未完成的部分，沿用本任务上下文。`);
      if (begun.currentTurnId === t.currentTurnId) return { ...t, goal: goalEvent(g, 'blocked', '新轮未开始。检查模型、能力、输入前规则或未知结果后继续。', t) };
      return { ...begun, draft: t.draft, reference: t.reference };
    });
  }
  function resumeGoal() {
    const g = task.goal;
    if (!g || activePhases.includes(task.phase) || unavailable || capabilityProblem || task.outcome === 'unknown'
      || task.phase === 'failed' || g.turnIds.length >= g.maxRounds || task.archived) return;
    patch({ goal: goalEvent(g, 'active', '用户继续目标，下一轮沿用原任务上下文。', task) });
  }
  function pauseGoal() {
    if (!task.goal) return;
    if (activePhases.includes(task.phase)) stop();
    patch({ goal: goalEvent(task.goal, 'paused', '用户暂停，目标、预算、草稿和队列保留。', task), queuePaused: true });
  }
  function completeGoal() {
    const g = task.goal;
    if (!g || activePhases.includes(task.phase) || task.checkedVersion !== task.version || task.acceptedVersion !== task.version || task.acceptance !== g.criteria) return;
    patch({ goal: goalEvent({ ...g, completedVersion: task.version }, 'complete', '用户检查、阅读并采用当前版后确认达成（原型）。', task), queuePaused: true });
  }
  function forkSession(turnId: string) {
    const index = task.turns.findIndex(turn => turn.id === turnId && turn.endedAt);
    if (index < 0) return;
    const turn = task.turns[index];
    const turns = task.turns.slice(0, index + 1);
    const ids = new Set(turns.map(turn => turn.id));
    const messages = task.messages.filter(m => m.turnId && ids.has(m.turnId));
    const t: Task = { ...newTask(task.kind), title: `${task.title} · 分叉`, agentId: task.agentId, phase: 'review',
      modelOverride: task.modelOverride, requestOverride: task.requestOverride,
      turns: structuredClone(turns), messages: structuredClone(messages), sources: structuredClone(turn.sources),
      compactions: task.compactions.filter(c => c.coveredMessageIds.every(id => messages.some(m => m.id === id))),
      forkedFrom: { taskId: task.id, turnId }, notes: ['从指定轮次复制会话。没有回滚文件，也没有重放工具（模拟）。'] };
    const revision = task.versions.find(v => v.version === turn.version);
    const files = turn.files ?? revision?.files ?? (turn.version === task.version ? task.files : undefined);
    if (files) { t.files = structuredClone(files); t.resultText = revision?.text ?? turn.result; t.baseText = t.resultText; t.progress = 3; }
    setState(s => ({ ...s, selectedId: t.id, tasks: [t, ...s.tasks] }));
  }
  function stop() {
    clearTimer(task.id);
    patch({ phase: 'stopping', queuePaused: true, resumePhase: task.phase, holdExecution: false, human: false,
      blockedOn: task.phase === 'question' ? 'question' : task.phase === 'approval' ? 'approval' : task.blockedOn,
      steering: task.steering.map(s => s.status === 'pending' ? { ...s, status: 'stale' } : s) });
    timers.current.set(task.id, setTimeout(() => {
      timers.current.delete(task.id);
      update(task.id, t => {
        const hooks = runHooks(t.agentSnapshot?.extensions ?? [], 'run.stop', t.title, { turnId: t.currentTurnId });
        return { ...t, phase: 'paused', hookReceipts: [...t.hookReceipts, ...hooks.receipts], notes: [...t.notes, '已停止（模拟）。后续输入保留，不会自动继续。'] };
      });
    }, 350));
  }
  function resume() {
    if (unavailable || capabilityProblem) { notify(capabilityProblem ?? '助手仍无法连接，任务已保留。'); return; }
    if (task.budgetExhausted) { notify('本轮步骤预算已用完。可在暂停卡追加预算后继续，原进展保留。'); return; }
    if (task.failure && task.failure.kind !== 'check' && task.failure.delivery !== 'unknown') { patch({ phase: 'failed' }); return; }
    if (task.hookBlocked) { notify('本轮 Hook 已失败。可明确跳过失败规则后继续，或保留本轮并在下一轮使用更新配置。'); return; }
    if (task.outcome === 'unknown') { patch({ phase: 'reconcile' }); return; }
    if (task.blockedOn) { patch({ phase: task.blockedOn, ...(task.blockedOn === 'question' ? { question: task.question
      ? { ...task.question, status: 'pending', errors: {} } : questionsFor(task) } : {}) }); return; }
    // Finish the interrupted turn before admitting any queued input.
    patch({ phase: task.progress >= 3 ? 'review' : 'running', queuePaused: false, holdExecution: false,
      steering: task.steering.map(s => s.status === 'stale' ? { ...s, status: 'pending' } : s) });
  }
  function extendBudget() {
    if (!task.budgetExhausted || unavailable) return;
    patch({ extraStepBudget: (task.extraStepBudget ?? 0) + 5, budgetExhausted: false, phase: 'running', queuePaused: false,
      notes: [...task.notes, '你为本轮追加了 5 步预算；Profile 默认与原采用快照保持不变（模拟）。'] });
  }
  function moveQueue(id: string, direction: -1 | 1) {
    update(task.id, t => {
      const i = t.queue.findIndex(q => q.id === id), j = i + direction;
      if (i < 0 || j < 0 || j >= t.queue.length) return t;
      const queue = [...t.queue]; [queue[i], queue[j]] = [queue[j], queue[i]];
      return { ...t, queue };
    });
  }
  function cancelQueue(id: string) {
    update(task.id, t => {
      const q = t.queue.find(q => q.id === id);
      return !q ? t : { ...t, queue: t.queue.filter(q => q.id !== id), queueHistory: [...t.queueHistory, { ...q, status: 'cancelled' }],
        queueEdit: t.queueEdit?.id === id ? undefined : t.queueEdit };
    });
  }
  function recoverDraft() {
    const original = task.messages.find(m => m.role === 'user' && m.turnId === task.currentTurnId)?.text;
    if (!original) { notify('原请求在会话中保留；当前轮没有可复制的请求。'); return; }
    patch({ draft: task.draft ? `${task.draft}\n\n${original}` : original });
  }
  function retryRun() {
    const f = task.failure;
    if (!f || unavailable || f.delivery === 'unknown' || f.kind === 'authentication' || recoveryPrerequisite(task)
      || f.attempt >= f.maxAttempts || (f.notBefore ?? 0) > Date.now()) return;
    patch({ phase: f.kind === 'check' ? 'running' : f.resumePhase, holdExecution: false, queuePaused: true,
      progress: f.kind === 'check' ? 1 : task.progress,
      ...(f.kind === 'check' ? { versions: archiveCurrent(task), version: task.version + 1, checkedVersion: undefined, acceptedVersion: undefined } : {}),
      failure: { ...f, attempt: f.attempt + 1, notBefore: undefined },
      notes: [...task.notes, `重试未完成部分 ${f.attempt + 1}/${f.maxAttempts}，沿用本轮模型与已完成操作；后续输入仍暂停（模拟）。`] });
  }
  function answer() {
    if (task.phase !== 'question' || unavailable) return;
    const q = task.question ?? questionsFor(task), errors = questionErrors(q);
    if (Object.keys(errors).length) { patch({ question: { ...q, errors } }); return; }
    const values = q.values;
    const summary = questionSummary(q);
    const next: Task = { ...task, question: { ...q, status: 'answered' }, questionReceipts: [...task.questionReceipts, { ...q, status: 'answered' }],
      ...(q.purpose === 'brief' ? { brief: { people: String(values.people), budget: String(values.budget), minutes: String(values.minutes), style: values.style as Task['brief']['style'] } }
        : q.purpose === 'code' ? { answer: String(values.platform), supplement: String(values.details ?? ''),
          codeScope: (Array.isArray(values.scope) && values.scope.includes('refresh') ? 'return-refresh' : 'return') as Task['codeScope'] } : {}),
      phase: q.purpose === 'custom' ? q.resumePhase : 'running',
      blockedOn: undefined, holdExecution: false,
      sources: q.purpose === 'custom' ? [...task.sources, { id: `answer:${q.id}`, name: q.title, text: summary, readStatus: 'ready' }] : task.sources,
      messages: [...task.messages, message('user', summary), message('agent', '答案已返回本轮，继续采用填写的要求（模拟）。')] };
    const planned = { ...next, plan: planFor(next) };
    patch(q.purpose === 'code' ? advance(planned) : planned);
  }
  function cancelQuestion(feedback: boolean) {
    const q = task.question;
    if (!q || q.status !== 'pending' || (feedback && !q.cancelMessage?.trim())) return;
    const receipt = { ...q, status: 'cancelled' as const };
    patch({ question: receipt, questionReceipts: [...task.questionReceipts, receipt], phase: feedback ? q.resumePhase : 'paused', queuePaused: !feedback,
      blockedOn: feedback ? undefined : 'question', messages: [...task.messages, message('system', feedback
        ? `问题未回答，反馈已返回助手：${q.cancelMessage}（模拟）。` : '提问已取消，本轮暂停。已填答案与后续输入保留。')] });
  }
  function askCustom() {
    const fields = task.questionDraft;
    if (!fields?.length || fields.some(f => !f.title.trim()) || activePhases.includes(task.phase)) return;
    patch({ question: { id: prototypeId(), title: '补充本任务的要求', purpose: 'custom', fields: structuredClone(fields), values: {}, errors: {},
      status: 'pending', resumePhase: task.phase, turnId: task.currentTurnId }, phase: 'question', objectOpen: false });
  }
  function saveTodo() {
    const draft = task.todoDraft;
    if (!draft?.title.trim()) return;
    const old = task.plan.find(p => p.id === draft.id);
    const next = { ...draft, origin: 'user' as const, revision: (old?.revision ?? 0) + 1,
      history: old ? [...old.history ?? [], { title: old.title, status: old.status, revision: old.revision ?? 1 }] : [] };
    patch({ todoDraft: undefined, plan: old ? task.plan.map(p => p.id === next.id ? next : p) : [...task.plan, next] });
  }
  function receiveTodo(id: string) {
    const p = task.plan.find(p => p.id === id), output = task.todoResults?.[id]?.trim();
    if (!p?.assignee || !output) return;
    patch({ plan: task.plan.map(x => x.id === id ? { ...x, status: 'done', output, revision: (x.revision ?? 1) + 1 } : x),
      sources: [...task.sources.filter(s => s.id !== `todo:${id}`), { id: `todo:${id}`, name: `协作结果 · ${p.title}`, text: output, origin: p.assignee, readStatus: 'ready' }],
      notes: [...task.notes, `协作结果「${p.title}」已回到本任务，可供下一轮读取；成果仍需检查（模拟）。`] });
  }
  function saveExecution() {
    const config = task.executionDraft;
    if (!config || rootProblem(config.root) || config.rules.some(r => !r.resource.trim())
      || (config.mode === 'full-access' && !task.fullAccessConfirmed)) return;
    patch({ execution: { ...structuredClone(config), revision: task.execution.revision + 1 }, executionDraft: undefined,
      ...(!task.currentTurnId ? { workRoot: config.root } : {}),
      notes: [...task.notes, '工作根与权限已保存。下一轮采用；更严格的策略和离线状态立即生效，已有回执保留。'] });
  }
  function approve(allowed: boolean, scope: PermissionGrant['scope'] = 'once') {
    if (!task.pendingPermission || unavailable) return;
    update(task.id, t => {
      const request = t.pendingPermission!;
      if (!allowed) return { ...receipt(t, request, 'rejected', '你拒绝了这项请求，输入与参数保留；没有执行。'),
        pendingPermission: request, phase: 'paused', blockedOn: 'approval', queuePaused: true };
      if (permissionDecision(t, request).effect === 'deny') return t;
      let next: Task = { ...grantPermission(t, scope), phase: request.resumePhase, blockedOn: undefined };
      if (request.continuation === 'code') next = advance({ ...next, phase: 'running' });
      if (request.continuation === 'tool') next = performTool(next, request.toolDraft);
      if (request.continuation === 'terminal' || request.continuation === 'browser') next = runtimePermissionContinuation(next, request);
      return next;
    });
  }
  function openObject(kind: ObjectKind, sourceId?: string) {
    update(task.id, t => {
      const next = { ...t, openObject: kind, objectOpen: true, sourceId, objectScroll: t.openObject === kind && t.sourceId === sourceId ? t.objectScroll : 0 };
      return kind === 'terminal' && !t.terminals.length ? performRuntime(next, { kind: 'terminal-open' })
        : kind === 'browser' && !t.browser ? performRuntime(next, { kind: 'browser-open', url: 'http://peers-demo.local/login' }) : next;
    });
  }
  function runtime(op: RuntimeOperation) {
    if (unavailable || task.archived) { notify('任务归档或连接不可用，操作草稿保留。'); return; }
    update(task.id, t => performRuntime(t, op));
  }
  function quote(text: string, version: number, name = resultName(task)) {
    patch({ reference: { name, version, text }, inputMode: 'queue' });
    notify('选段已放到输入区，写下希望怎么改。');
  }
  function saveRevision() {
    if (task.editBase !== task.version) { notify('原稿已有新版本，修订草稿已保留，请先核对。'); return; }
    update(task.id, t => editFile(t, t.resultEdit ?? resultText(t)));
    notify('新版本已保存，检查需要重新进行。');
  }
  function saveCriteria() {
    patch({ criteriaHistory: [...task.criteriaHistory, { criteria: currentCriteria(task), version: task.version,
      checked: task.checkedVersion === task.version, accepted: task.acceptedVersion === task.version }],
      acceptance: task.criteriaDraft ?? currentCriteria(task), criteriaDraft: undefined,
      checkedVersion: undefined, acceptedVersion: undefined, humanConfirmed: false, checks: [] });
  }
  function proposeMemory() {
    const text = task.memoryCandidateDraft?.trim();
    if (!text) return;
    setState(s => ({ ...s, memories: [...s.memories, { ...newMemory(), text, scope: 'agent', agentId: task.agentId,
      source: `任务「${task.title}」中提出`, sourceTaskId: task.id, sourceTurnId: task.currentTurnId }] }));
    patch({ memoryCandidateDraft: undefined });
    notify('已保存记忆候选，确认后才可召回。');
  }
  function setMemoryStatus(id: string, status: MemoryEntry['status']) {
    setState(s => ({ ...s, memories: s.memories.map(m => m.id === id ? revisedMemory(m, { ...m, status }) : m) }));
    notify(status === 'confirmed' ? '已确认，下一轮按范围和触发词参考。旧轮保持原依据。'
      : status === 'forgotten' ? '新一轮不再参考，旧轮采用记录仍保留。' : '已拒绝，候选不会进入任务。');
  }
  function loadExample(kind: 'writing' | 'code') {
    patch({ kind, agentId: ['daily', 'writing', 'code'].includes(task.agentId) ? kind : task.agentId,
      draft: kind === 'writing' ? '根据这份资料，安排周末读书会，给我活动流程、费用明细和准备清单。'
      : '登录成功后点返回，又回到登录页。帮我修好，并检查刷新恢复。',
      sources: kind === 'writing' ? [clubSource()] : [], runSources: [], objectOpen: false });
  }
  function check() { update(task.id, checkArtifact); }
  function resolveEdit(mode: 'merge' | 'draft' | 'discard') {
    if (mode === 'discard') { patch({ editing: false, resultEdit: undefined, editBase: undefined, editOriginal: undefined, editPath: undefined }); return; }
    if (mode === 'draft') {
      update(task.id, t => editFile(t, t.resultEdit ?? ''));
      notify('以你的草稿保存新版本，助手版本保留在历史中。'); return;
    }
    const latest = artifactFiles(task).find(f => f.path === (task.editPath ?? resultName(task)))?.content ?? resultText(task);
    const merged = rebaseDraft(task.editOriginal ?? '', latest, task.resultEdit ?? '');
    if (merged.conflicts) { notify(`${merged.conflicts} 段同时被修改。两份内容保留，请核对后选择以草稿另存。`); return; }
    patch({ resultEdit: merged.text, editOriginal: latest, editBase: task.version, editing: true, selectedFile: task.editPath });
    notify('已将你的修订合入当前稿，请阅读后保存。');
  }
  function addArtifact() {
    const draft = task.fileDraft;
    const problem = !draft ? '先填写文件。' : fileProblem(draft.path) ?? (artifactFiles(task).some(f => f.path === draft.path.trim()) ? '文件已存在，请打开后修订。' : undefined);
    if (problem || activePhases.includes(task.phase)) { patch({ artifactProblem: problem ?? '先结束当前轮，文件草稿保留。' }); return; }
    update(task.id, t => ({ ...commitFiles(t, [...artifactFiles(t), { path: draft!.path.trim(), content: draft!.content,
      origin: 'import', time: new Date().toISOString() }], '导入文本成果，新建版本。没有写入真实工作根。'), fileDraft: undefined, selectedFile: draft!.path.trim(), artifactProblem: undefined }));
  }
  function restoreArtifact(version: number) {
    if (activePhases.includes(task.phase) || task.resultEdit !== undefined || task.outcome === 'unknown') return;
    update(task.id, t => restoreFiles(t, version));
  }
  function removeSource(id: string) {
    patch({ sources: task.sources.filter(s => s.id !== id) });
    notify(task.runSources.some(s => s.id === id) ? '已从下一轮资料中移除，本轮采用的资料快照仍保留。' : '已移除尚未读取的资料。');
  }
  function reviseBrief() {
    const next = { ...task, versions: archiveCurrent(task), version: task.version + 1, phase: 'question' as const,
      progress: 1, baseText: resultText(task), checks: [], checkedVersion: undefined, acceptedVersion: undefined,
      humanConfirmed: false, instructions: [], plan: [] };
    patch({ ...next, question: questionsFor(next) });
  }
  function saveAgent(config: AgentConfig) {
    const problem = !config.name.trim() ? '请给助手起一个名字。' : agentProblem(config, state.extensions);
    if (problem && config.enabled) { notify(problem); return false; }
    if (!config.name.trim()) { notify('请给助手起一个名字。'); return false; }
    setState(s => ({ ...s, agentDraft: undefined, agents: s.agents.some(a => a.id === config.id)
      ? s.agents.map(a => a.id === config.id ? { ...config, revision: a.revision + 1 } : a) : [...s.agents, config] }));
    notify('Agent Profile 已保存。下一轮采用新规则，当前轮保留原快照。模型仍由任务选择。');
    return true;
  }
  function saveExtension(extension: Extension) {
    setState(s => {
      const old = s.extensions.find(e => e.id === extension.id);
      const next = { ...structuredClone(extension), revision: (old?.revision ?? (old ? 1 : 0)) + 1,
        history: old ? [...old.history ?? [], { revision: old.revision ?? 1, config: old.config, version: old.skill?.version ?? old.plugin?.version }] : [] };
      return { ...s, extensionDrafts: { ...s.extensionDrafts, [extension.kind]: undefined },
        extensions: old ? s.extensions.map(e => e.id === next.id ? next : e) : [...s.extensions, next] };
    });
    notify('校验通过，已保存到个人目录。返回 Profile 绑定后在下一轮采用；旧轮快照保留。');
  }
  function performTool(t: Task, draft = t.toolDraft): Task {
    const owner = state.agents.find(a => a.id === t.agentId);
    if (!draft || draft.open === false) return t;
    if (t.archived || unavailable) { notify('任务归档或连接不可用。调用参数保留。'); return t; }
    if (owner?.mode === 'plan' || (t.agentSnapshot?.mode === 'plan' && activePhases.includes(t.phase))) { notify('这个助手只做计划，改为执行模式后再调用工具。'); return t; }
    const e = state.extensions.find(e => e.id === draft.extensionId && (e.kind === 'MCP' || e.kind === 'Plugin'));
    if (!e || !owner?.extensionIds.includes(e.id)) { notify('这个能力已删除或未绑定，参数保留。'); return t; }
    const plugin = e.kind === 'Plugin' ? pluginConfig(e) : undefined;
    const config = mcpConfig(e), catalog = plugin?.catalog ?? config.catalog;
    const item = catalog.find(item => item.name === draft.name && item.kind === draft.kind);
    const pluginItem = plugin?.catalog.find(item => item.name === draft.name);
    let problem = plugin ? pluginConnectionProblem(e) ?? (pluginItem && !plugin.granted.includes(pluginItem.permission)
      ? `插件工具需要 ${pluginItem.permission} 权限。未执行；Hook 不能授予权限。` : undefined) : mcpConnectionProblem(e);
    let args: Record<string, unknown> = {};
    try { args = JSON.parse(draft.argumentsText); } catch { /* The tool returns the precise JSON error. */ }
    const action: PermissionAction = pluginItem?.permission === 'network' ? 'browser' : pluginItem?.permission ?? 'read';
    const request = permissionRequest(t, { key: `tool:${e.id}:${draft.name}:${draft.argumentsText}`, action,
      resource: typeof args?.path === 'string' ? args.path : `${e.kind.toLowerCase()}://${e.id}/${draft.name}`,
      location: plugin ? 'station' : config.location, label: `调用 ${e.name} / ${draft.name}`, continuation: 'tool', toolDraft: structuredClone(draft) });
    if (!activePhases.includes(t.phase) && !t.pendingPermission) request.turnId = undefined;
    if (!problem) {
      const decision = permissionDecision(t, request);
      if (decision.effect === 'ask') return { ...t, pendingPermission: { ...request, reason: decision.reason }, phase: 'approval', queuePaused: true };
      if (decision.effect === 'deny') { problem = decision.reason; t = receipt(t, request, 'blocked', problem); }
    }
    const extensions = activePhases.includes(t.phase) ? t.agentSnapshot?.extensions ?? [] : state.extensions.filter(x => owner.extensionIds.includes(x.id));
    const before = runHooks(extensions, 'tool.before', draft.name, { turnId: t.currentTurnId, denied: !!problem });
    const response = problem ? { error: problem } : before.blocked ? { error: '工具执行前 Hook 阻止本次调用，未执行；参数保留。' } : !item ? { error: '目录项已变化，先重新发现 / 激活贡献项；原参数保留。' }
      : plugin && pluginItem ? pluginResult(plugin, pluginItem, draft.argumentsText) : mcpResult(config, item, draft.argumentsText);
    if (!problem && !before.blocked && item) t = authorize(t, request).task;
    const after = runHooks(extensions, response.error ? 'tool.error' : 'tool.after', draft.name, { turnId: t.currentTurnId, denied: !!problem || before.blocked });
    const call = { ...draft, id: prototypeId(), turnId: request.turnId, owner: e.kind as 'MCP' | 'Plugin', status: response.error ? 'failed' as const : 'success' as const,
      ...response, revision: e.revision ?? 1, location: plugin ? 'station' : config.location, time: new Date().toISOString(),
      ...(plugin ? { source: plugin.source, version: plugin.version } : {}) };
    return { ...t, pendingPermission: undefined, toolCalls: [...t.toolCalls, call], hookReceipts: [...t.hookReceipts, ...before.receipts, ...after.receipts], messages: [...t.messages,
      { ...message('system', `${e.kind} ${draft.name}：${response.error ? response.error : '结果已回到工具工作对象，尚未加入下一轮资料'}（模拟）。`), turnId: request.turnId ?? 'manual' }] };
  }
  function callTool() { update(task.id, t => performTool(t)); }
  function setExtensionEnabled(id: string, enabled: boolean) {
    setState(s => ({ ...s, extensions: s.extensions.map(e => e.id === id ? { ...e, enabled } : e) }));
    notify(enabled ? '已启用，下一轮可按需调用。' : '已停用，下一轮不再加载；旧轮记录保留。');
  }
  function removeExtension(id: string) {
    setState(s => ({ ...s, extensions: s.extensions.filter(e => e.id !== id),
      agents: s.agents.map(a => a.extensionIds.includes(id) ? { ...a, revision: a.revision + 1, extensionIds: a.extensionIds.filter(x => x !== id) } : a),
      agentDraft: s.agentDraft ? { ...s.agentDraft, extensionIds: s.agentDraft.extensionIds.filter(x => x !== id) } : undefined }));
    notify('已从个人目录和角色绑定移除。历史采用记录保留。');
  }
  function scenario(name: string) {
    if (name === 'empty' || name === 'code' || name === 'writing') {
      for (const id of timers.current.keys()) clearTimer(id);
      if (name === 'empty') setState(initialWorkspace());
      else {
        let t = begin({ ...newTask(name), sources: name === 'writing' ? [clubSource()] : [] },
          name === 'writing' ? '安排周末读书会，给我活动流程、费用明细和准备清单。' : '修复登录返回，并检查刷新恢复。');
        if (name === 'writing') t = recordTurn({ ...generate({ ...t, plan: planFor(t) }), phase: 'review', progress: 3 });
        setState(s => ({ ...s, selectedId: t.id, tasks: [t, ...s.tasks.filter(other => other.id !== t.id)] }));
      }
      setUnavailable(false); return;
    }
    clearTimer(task.id);
    if (name === 'long') patch({ phase: 'running', progress: 1, holdExecution: true, queuePaused: false });
    if (name === 'finish') patch({ holdExecution: false });
    if (name === 'offline' || name === 'device' || name === 'station')
      patch({ phase: 'offline', resumePhase: task.phase, outcome: 'unknown', queuePaused: true, interruption: name === 'offline' ? 'subscription' : name });
    if (['rate-limit', 'network', 'authentication', 'context', 'tool'].includes(name)) {
      const failure = simulatedFailure(task, name as RunFailure['kind']);
      patch({ failure, phase: 'failed', queuePaused: true, outcome: failure.delivery });
    }
    if (name === 'fail') {
      const hooks = runHooks(task.agentSnapshot?.extensions ?? [], 'run.error', task.title, { turnId: task.currentTurnId });
      patch({ phase: 'failed', progress: 3, checkedVersion: undefined, acceptedVersion: undefined, failure: simulatedFailure(task, 'check'),
        hookReceipts: [...task.hookReceipts, ...hooks.receipts] });
    }
    if (name === 'availability') {
      if (!unavailable && task.phase === 'running') patch({ phase: 'paused', queuePaused: true });
      setUnavailable(!unavailable);
    }
    if (name === 'control') patch({ supportsSteering: !task.supportsSteering, inputMode: 'queue' });
    if (name === 'executed' || name === 'not-executed') patch({ outcome: name, failure: task.failure ? { ...task.failure, delivery: name } : undefined });
    if (name === 'applied') update(task.id, t => t.phase === 'running' ? consumeSteering(t) : t);
    if (name === 'rejected' || name === 'stale') patch({
      steering: task.steering.map(s => s.status === 'pending' ? { ...s, status: name } : s) });
  }
  return { state, task, agent, selectedModel, modelProblem, capabilityProblem, unavailable, notice, availableMemories, active: activePhases.includes(task.phase), setState, patch, update, saveAgent, saveExtension, setExtensionEnabled, removeExtension,
    notify, send, startNew, selectTask, selectAgent, forkSession, callTool, stop, resume, extendBudget, moveQueue, cancelQueue, recoverDraft, retryRun, answer, cancelQuestion, askCustom, saveTodo, receiveTodo, approve, openObject, quote, saveRevision, saveCriteria,
    runtime, saveExecution, saveGoal, resumeGoal, pauseGoal, completeGoal, installDiscovery, saveSchedule, toggleSchedule, fireSchedule, removeSchedule,
    addArtifact, restoreArtifact, proposeMemory, setMemoryStatus, scenario, clearTimer, loadExample, check, resolveEdit, removeSource, reviseBrief };
}
export type Workspace = ReturnType<typeof useWorkspace>;
