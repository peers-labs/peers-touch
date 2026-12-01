import { defaultCapabilities, defaultRequest, modelSelection, type AgentConfig, type AgentSnapshot, type Extension, type ExtensionKind, type Knowledge, type MemoryEntry, type ModelSelection, type ModelRequest } from './capabilities';
import { prototypeId } from './identity';
import type { HookReceipt } from './hooks';
import { newMemory, normalizeKnowledge } from './knowledgeMemory';
import type { QuestionField, QuestionRequest } from './questions';
import type { RunFailure } from './recovery';
import { defaultExecution, type ExecutionConfig, type PermissionGrant, type PermissionReceipt, type PermissionRequest } from './authority';
import type { BrowserSession, TerminalSession } from './runtimeObjects';
import type { ArtifactFile } from './artifacts';
import { goalEvent, type Goal, type GoalDraft } from './goals';
import { initialDiscovery, initialVoice, type DiscoveryState, type VoiceConfig, type VoiceDraft } from './dailyCapabilities';
import type { Schedule, ScheduleDraft } from './schedules';

export type Phase = 'empty' | 'question' | 'approval' | 'running' | 'review' | 'paused' | 'offline' | 'failed' | 'stopping' | 'reconcile';
export type ObjectKind = 'document' | 'diff' | 'terminal' | 'browser' | 'context' | 'source' | 'tools' | 'collaboration' | 'execution' | 'goal';
export type ToolCall = {
  id: string; turnId?: string; extensionId: string; owner: 'MCP' | 'Plugin'; name: string; kind: 'tool' | 'resource' | 'prompt';
  argumentsText: string; result?: string; error?: string; status: 'success' | 'failed'; location: string; revision: number; time: string; source?: string; version?: string;
};
export type Message = { id: string; role: 'user' | 'agent' | 'system'; text: string; turnId?: string };
export type ContextWindow = { summary?: string; messageIds: string[]; estimatedTokens: number };
export type Turn = {
  scheduleRunId?: string;
  id: string; startedAt: string; endedAt?: string; phase: Phase; snapshot: AgentSnapshot;
  sources: Source[]; context: ContextWindow; activities: string[]; version: number; result?: string;
  authority?: ExecutionConfig; files?: ArtifactFile[];
};
export type Compaction = { id: string; text: string; coveredMessageIds: string[]; createdAt: string; active: boolean };
export type Source = { id: string; name: string; text: string; consumed?: boolean; readStatus?: 'ready' | 'too-large' | 'unsupported'; origin?: string; revision?: number; imageSvg?: string };
export type Reference = { name: string; version: number; text: string };
export type Input = { id: string; text: string; reference?: Reference; scheduleRunId?: string };
export type Revision = { version: number; text: string; checked: boolean; accepted: boolean; criteria: string; sources: Source[]; files?: ArtifactFile[]; checks?: CheckResult[] };
export type PlanStep = { id: string; title: string; status: 'pending' | 'working' | 'done' | 'cancelled'; detail: string; output?: string;
  origin?: 'user' | 'agent'; assignee?: string; revision?: number; history?: { title: string; status: string; revision: number }[] };
export type CheckResult = { label: string; status: 'pass' | 'fail' | 'manual'; detail: string };
export type Brief = { people: string; budget: string; minutes: string; style: 'discussion' | 'relaxed' };
export type Steering = Input & { status: 'pending' | 'applied' | 'rejected' | 'stale' | 'cancelled' };
export type Task = {
  voiceInput?: VoiceDraft;
  goal?: Goal; goalDraft?: GoalDraft;
  files?: ArtifactFile[]; selectedFile?: string; editPath?: string;
  fileDraft?: { path: string; content: string }; artifactProblem?: string;
  terminals: TerminalSession[]; selectedTerminalId?: string; browser?: BrowserSession; runtimeProblem?: string;
  execution: ExecutionConfig; executionDraft?: ExecutionConfig; authority?: ExecutionConfig; fullAccessConfirmed?: boolean;
  permissionGrants: PermissionGrant[]; permissionReceipts: PermissionReceipt[]; pendingPermission?: PermissionRequest;
  failure?: RunFailure; queueHistory: (Input & { status: 'cancelled' | 'started' })[];
  question?: QuestionRequest; questionReceipts: QuestionRequest[]; questionDraft?: QuestionField[];
  todoDraft?: PlanStep; todoResults?: Record<string, string>;
  memoryExcludedIds: string[]; memoryCandidateDraft?: string;
  hookReceipts: HookReceipt[]; hookBlocked?: boolean; hookBypassIds?: string[];
  toolCalls: ToolCall[]; toolDraft?: { extensionId: string; name: string; kind: ToolCall['kind']; argumentsText: string; open?: boolean };
  workRoot: string; skillReceipts: { id: string; name: string; revision: number; version: string; files: string[] }[];
  turns: Turn[]; currentTurnId?: string; compactions: Compaction[]; compactionDraft?: string;
  archived?: boolean; forkedFrom?: { taskId: string; turnId: string };
  modelOverride?: ModelSelection; requestOverride?: ModelRequest; tags: string[];
  agentId: string; agentSnapshot?: AgentSnapshot;
  id: string; title: string; updatedAt?: string; pinned?: boolean; kind: 'general' | 'code' | 'writing'; phase: Phase; draft: string;
  messages: Message[]; queue: Input[]; sources: Source[]; notes: string[];
  version: number; checkedVersion?: number; acceptedVersion?: number; resultText?: string;
  versions: Revision[]; viewedVersion?: number; resultEdit?: string; editBase?: number; editing?: boolean;
  reference?: Reference; steering: Steering[]; inputMode: 'queue' | 'steer';
  progress: number; activities: string[]; supportsSteering: boolean; holdExecution?: boolean;
  queuePaused?: boolean; blockedOn?: 'question' | 'approval'; resumePhase?: Phase;
  openObject?: ObjectKind; sourceId?: string; objectOpen: boolean; scroll: number; objectScroll: number;
  answer: string; supplement: string; acceptance?: string; criteriaDraft?: string;
  criteriaHistory: { criteria: string; version: number; checked: boolean; accepted: boolean }[];
  usedMemory?: string;
  interruption?: 'subscription' | 'device' | 'station'; outcome?: 'executed' | 'not-executed' | 'unknown';
  human: boolean;
  runSources: Source[]; brief: Brief; briefWithoutMemory?: Brief; plan: PlanStep[]; checks: CheckResult[]; humanConfirmed?: boolean;
  instructions: string[]; inputApplied?: boolean; baseText?: string; templateText?: string; editOriginal?: string;
  revisionReference?: Reference; memoryExcluded?: boolean;
  queueEdit?: { id: string; text: string; open?: boolean }; sourceEdits?: Record<string, string>;
  codeScope: 'return' | 'return-refresh';
  budgetExhausted?: boolean; extraStepBudget?: number;
};
export type WorkspaceState = {
  discovery: DiscoveryState; voice: VoiceConfig; voiceDraft?: VoiceConfig;
  schedules: Schedule[]; scheduleDraft?: ScheduleDraft;
  hookTestReceipts: HookReceipt[];
  extensionDrafts?: Partial<Record<ExtensionKind, Extension>>;
  tasks: Task[]; selectedId: string; lastTaskIds?: Record<string, string>; memories: MemoryEntry[]; memoryDraft?: MemoryEntry; knowledgeDraft?: Knowledge;
  agents: AgentConfig[]; extensions: Extension[]; knowledge: Knowledge[]; agentDraft?: AgentConfig;
  defaultModel: ModelSelection; defaultModelRevision: number; defaultRequest: ModelRequest;
  modelDraft?: { selection: ModelSelection; request: ModelRequest };
};
export const STORAGE_KEY = 'peers.next-agent.prototype.06';
export const phaseLabel: Record<Phase, string> = {
  empty: '尚未开始', question: '等你回答', approval: '等你允许', running: '正在工作',
  review: '已回复', paused: '已暂停', offline: '连接中断', failed: '检查未通过',
  stopping: '正在停止', reconcile: '正在核对',
};
export function message(role: Message['role'], text: string): Message {
  return { id: prototypeId(), role, text };
}
export function newTask(kind: Task['kind'] = 'general', id: string = prototypeId()): Task {
  return {
    execution: defaultExecution(), permissionGrants: [], permissionReceipts: [], terminals: [],
    hookReceipts: [], memoryExcludedIds: [], questionReceipts: [], queueHistory: [],
    id, updatedAt: new Date().toISOString(), toolCalls: [], workRoot: '/workspace/peers-demo', skillReceipts: [], turns: [], compactions: [], tags: [], agentId: kind === 'general' ? 'daily' : kind, title: '新任务', kind, phase: 'empty', draft: '', messages: [], queue: [], sources: [], notes: [],
    version: 1, versions: [], steering: [], progress: 0, activities: [], supportsSteering: true,
    inputMode: 'queue', objectOpen: false, scroll: 0, objectScroll: 0, answer: 'desktop', supplement: '',
    criteriaHistory: [], human: false,
    runSources: [], brief: { people: '12', budget: '600', minutes: '120', style: 'discussion' },
    plan: [], checks: [], instructions: [], codeScope: 'return-refresh',
  };
}
export function initialWorkspace(): WorkspaceState {
  const start = newTask('general', 'start');
  return { ...defaultCapabilities(), tasks: [start], selectedId: start.id,
    discovery: initialDiscovery(), voice: initialVoice(), schedules: [],
    defaultModel: modelSelection('general'), defaultModelRevision: 1, defaultRequest: { ...defaultRequest },
    memories: [], hookTestReceipts: [] };
}
export function loadWorkspace(): WorkspaceState {
  try {
    const parsed: WorkspaceState & { memory?: string; memoryActive?: boolean } = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!parsed) return initialWorkspace();
    const { memory, memoryActive, ...saved } = parsed;
    if (!saved?.tasks?.length || !saved.tasks.some(t => t.id === saved.selectedId)) return initialWorkspace();
    return { ...saved, discovery: saved.discovery ?? initialDiscovery(), voice: saved.voice ?? initialVoice(),
      schedules: (saved.schedules ?? []).map(s => ({ ...s, enabled: false,
        runs: s.runs.map(r => r.status === 'running' ? { ...r, status: 'unknown', detail: '重新打开后需核对本次已有结果，不自动重跑。' } : r) })),
      memories: saved.memories ?? (memoryActive && memory ? [{ ...newMemory(), text: memory, status: 'confirmed', source: '我在旧原型确认的偏好' }] : []),
      knowledge: saved.knowledge.map(normalizeKnowledge), hookTestReceipts: saved.hookTestReceipts ?? [], agents: saved.agents.map(a => ({ ...a, mode: a.mode ?? 'execute', maxSteps: a.maxSteps ?? 12 })),
      agentDraft: saved.agentDraft ? { ...saved.agentDraft, mode: saved.agentDraft.mode ?? 'execute', maxSteps: saved.agentDraft.maxSteps ?? 12 } : undefined,
      defaultRequest: saved.defaultRequest ?? { ...defaultRequest }, tasks: saved.tasks.map(t => ({ ...t,
        goal: t.goal?.status === 'active' ? goalEvent(t.goal, 'paused', '重新打开后暂停，保留预算和同一上下文；继续前核对已有操作。', t) : t.goal,
        voiceInput: t.voiceInput?.status === 'recording' ? { ...t.voiceInput, status: 'interrupted' as const } : t.voiceInput,
        execution: t.execution ?? { ...defaultExecution(), root: t.workRoot ?? '/workspace/peers-demo' },
        terminals: (t.terminals ?? []).map(s => ({ ...s, attachment: 'detached' as const, status: s.status === 'running' ? 'unknown' as const : s.status })),
        browser: t.browser ? { ...t.browser, status: t.browser.status === 'active' ? 'unknown' as const : t.browser.status, lease: 'agent' as const,
          tabs: t.browser.tabs.map(tab => ({ ...tab, needsObservation: true })) } : undefined,
        permissionGrants: t.permissionGrants ?? [], permissionReceipts: t.permissionReceipts ?? [],
        queueHistory: t.queueHistory ?? [], questionReceipts: t.questionReceipts ?? [], hookReceipts: t.hookReceipts ?? [], memoryExcludedIds: t.memoryExcludedIds ?? [] })).map(t => ['running', 'stopping'].includes(t.phase)
      ? { ...t, toolCalls: t.toolCalls ?? [], workRoot: t.workRoot ?? '/workspace/peers-demo', skillReceipts: t.skillReceipts ?? [], turns: t.turns ?? [], compactions: t.compactions ?? [], phase: 'paused', queuePaused: true, human: false,
        steering: t.steering.map(s => s.status === 'pending' ? { ...s, status: 'stale' } : s),
        outcome: t.kind === 'code' && t.phase === 'running' ? 'unknown' : t.outcome,
        notes: [...t.notes, '重新打开后，演示工作已暂停。草稿和进展保留；代码操作需先核对结果。'] } : { ...t, toolCalls: t.toolCalls ?? [], workRoot: t.workRoot ?? '/workspace/peers-demo', skillReceipts: t.skillReceipts ?? [], turns: t.turns ?? [], compactions: t.compactions ?? [] }) };
  } catch { return initialWorkspace(); }
}
export function clubSource(): Source {
  return { id: prototypeId(), name: '读书会资料.txt', readStatus: 'ready',
    text: '周末读书会\n人数：12\n预算：600 元\n时长：120 分钟\n场地：社区阅览室，免费\n主题：每人带一本最近读过的书\n需要活动安排、费用明细和准备清单。' };
}
export function resultName(t: Task): string { return t.kind === 'code' ? '登录返回修复.md' : '周末读书会方案.md'; }
export function resultText(t: Task): string { return t.resultText ?? '本轮尚未生成成果。'; }
export function currentCriteria(t: Task): string {
  return t.acceptance ?? (t.kind === 'code' ? '修复返回问题，检查登录返回和刷新恢复。'
    : '人数、预算和时长与本次要求一致，保留资料来源；内容由我阅读确认。');
}
export function archiveCurrent(t: Task): Revision[] {
  if (t.progress < 3 || t.agentSnapshot?.mode === 'plan') return t.versions;
  return [...t.versions.filter(v => v.version !== t.version), { version: t.version, text: resultText(t),
    checked: t.checkedVersion === t.version, accepted: t.acceptedVersion === t.version, criteria: currentCriteria(t),
    sources: t.runSources.map(s => ({ ...s })), files: t.files ? structuredClone(t.files) : undefined, checks: structuredClone(t.checks) }];
}
