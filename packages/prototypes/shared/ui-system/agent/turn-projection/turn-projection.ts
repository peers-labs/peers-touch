/**
 * Canonical turn-execution projection contract (frontend view model).
 *
 * This is the transport- and runtime-neutral interface that Desktop and Mobile
 * render against. It normalizes TWO provider execution modes into one event
 * stream:
 *
 *  - `direct_model` (DM): Station/host calls the model provider directly and
 *    executes tools on the host. The frontend receives model stream events.
 *  - `external_agent_cli` (CLI): an agentic CLI/runtime (Claude Code, Codex,
 *    OpenCode, ...) owns its agent loop and often executes tools itself.
 *    Adapters normalize its JSONL/stream-json/ACP events into this contract.
 *
 * It is informed by `model/domain/agent/turn_stream.proto`, OpenCode's
 * `SessionEvent`/`SessionMessage` (text|reasoning|tool parts, permission and
 * artifact events) and LobeHub's heterogeneous-agent normalization
 * (DM SSE vs AgentRuntime events vs CLI adapter events -> one UIChatMessage).
 *
 * Design rules (see docs/.../turn-projection-contract.md):
 *  - reasoning -> answer boundary is EVENT-DRIVEN (block start/end), never
 *    "first text chunk ends thinking".
 *  - deltas are ephemeral; started/ended + seq are durable and idempotent.
 *  - terminal events are idempotent per turnId; snapshots replay by seq.
 */

export type ProjectionRuntime = 'direct_model' | 'external_agent_cli';

/** Who executes a tool call. Critical for DM vs CLI parity. */
export type ToolExecutionOwner = 'host' | 'provider_runtime';

export type TurnStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type ToolState =
  | 'input_streaming' // arguments JSON is still arriving
  | 'pending' // call established, not yet started
  | 'awaiting_approval'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type BlockKind = 'reasoning' | 'text' | 'tool' | 'step' | 'artifact' | 'notice';

export interface EventEnvelope {
  /** Monotonic per turn; gaps trigger snapshot/catchup. */
  seq: number;
  eventId?: string;
  occurredAt?: string;
  turnId: string;
  conversationId?: string;
  agentId?: string;
  attemptId?: string;
  runtime: ProjectionRuntime;
  /** Provenance for CLI adapters / provider telemetry; UI must not branch on it. */
  source?: {
    provider?: string;
    adapterId?: string;
    sourceEventType?: string;
  };
}

interface EventBase extends EventEnvelope {
  type: string;
}

// ---- Run / step lifecycle -------------------------------------------------

export interface RunStartedEvent extends EventBase {
  type: 'run.started';
  runtime: ProjectionRuntime;
  model?: string;
}
export interface StepStartedEvent extends EventBase {
  type: 'step.started';
  stepId: string;
  ordinal: number;
  phase?: string;
}
export interface StepEndedEvent extends EventBase {
  type: 'step.ended';
  stepId: string;
  llmCalls?: number;
  tokens?: number;
  cost?: number;
}
export interface RunFinishedEvent extends EventBase {
  type: 'run.completed' | 'run.cancelled' | 'run.failed';
  terminalReason?: string;
  error?: ProjectionError;
  followUps?: string[];
  usage?: Usage;
}

// ---- Content blocks (reasoning vs answer are explicit, never inferred) -----

export interface BlockStartedEvent extends EventBase {
  type: 'reasoning.started' | 'text.started';
  blockId: string;
  ordinal: number;
}
export interface BlockDeltaEvent extends EventBase {
  type: 'reasoning.delta' | 'text.delta';
  blockId: string;
  delta: string;
}
export interface BlockEndedEvent extends EventBase {
  type: 'reasoning.ended' | 'text.ended';
  blockId: string;
  /** Final authoritative text (durable) when the delta stream was ephemeral. */
  text?: string;
  durationMs?: number;
}

// ---- Tools ----------------------------------------------------------------

export interface ToolInputDeltaEvent extends EventBase {
  type: 'tool.input_delta';
  toolCallId: string;
  delta: string;
}
export interface ToolCallStartedEvent extends EventBase {
  type: 'tool.started';
  toolCallId: string;
  name: string;
  /** Raw or parsed arguments; adapters may stream them via input_delta. */
  arguments?: string;
  owner: ToolExecutionOwner;
  /** CLI/provider-native payload passthrough (e.g. parent_tool_use_id). */
  native?: unknown;
}
export interface ToolProgressEvent extends EventBase {
  type: 'tool.progress';
  toolCallId: string;
  /** Convention metadata: terminal lines, diff files, todos, shell pid... */
  progress?: ToolProgress;
}
export interface ToolApprovalRequiredEvent extends EventBase {
  type: 'tool.approval_required';
  approvalId: string;
  toolCallId: string;
  toolName: string;
  arguments: string;
  decisionRevision?: number;
  expiresAt?: string;
  payloadHash?: string;
  context?: string;
}
export interface ToolApprovalDecisionEvent extends EventBase {
  type: 'tool.approval_decision';
  approvalId: string;
  toolCallId: string;
  approved: boolean;
  decisionRevision?: number;
  /** once | always | reject semantics from opencode; UI maps to buttons. */
  decision?: 'once' | 'always' | 'reject';
}
export interface ToolFinishedEvent extends EventBase {
  type: 'tool.completed' | 'tool.failed' | 'tool.cancelled';
  toolCallId: string;
  result?: string;
  error?: ProjectionError;
  /** Structured projections (terminal/diff/read/todos) keyed by convention. */
  resultView?: ToolResultView;
  owner: ToolExecutionOwner;
}

// ---- Artifacts / files / usage --------------------------------------------

export interface ArtifactUpdatedEvent extends EventBase {
  type: 'artifact.updated';
  artifact: ArtifactRef;
}
export interface UsageUpdatedEvent extends EventBase {
  type: 'usage.updated';
  usage: Usage;
}
export interface NoticeEvent extends EventBase {
  type: 'notice';
  tone: 'info' | 'warning';
  text: string;
}
export interface SnapshotEvent extends EventBase {
  type: 'snapshot';
  snapshot: TurnProjection;
}

export type TurnProjectionEvent =
  | RunStartedEvent
  | StepStartedEvent
  | StepEndedEvent
  | RunFinishedEvent
  | BlockStartedEvent
  | BlockDeltaEvent
  | BlockEndedEvent
  | ToolInputDeltaEvent
  | ToolCallStartedEvent
  | ToolProgressEvent
  | ToolApprovalRequiredEvent
  | ToolApprovalDecisionEvent
  | ToolFinishedEvent
  | ArtifactUpdatedEvent
  | UsageUpdatedEvent
  | NoticeEvent
  | SnapshotEvent;

// ---- View model ------------------------------------------------------------

export interface ProjectionError {
  type?: string;
  message: string;
  localeKey?: string;
  retryable?: boolean;
  terminal?: boolean;
}

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cost?: number;
}

export interface ToolProgress {
  kind?: 'shell' | 'diff' | 'read' | 'todo' | 'generic';
  stage?: string;
  lines?: Array<{ stream: 'stdin' | 'stdout' | 'stderr' | 'system'; text: string }>;
  files?: Array<{ path: string; patch?: string; additions?: number; deletions?: number; status?: string }>;
  todos?: Array<{ id: string; content: string; status: string }>;
  [key: string]: unknown;
}

export interface ToolResultView {
  kind?: ToolProgress['kind'];
  text?: string;
  truncated?: boolean;
  exitCode?: number;
  durationMs?: number;
  [key: string]: unknown;
}

export interface ArtifactRef {
  id: string;
  title: string;
  /** Reference only; bytes are fetched on demand (lazy projection). */
  url?: string;
  path?: string;
  mime?: string;
  sizeLabel?: string;
  presentation?: 'text' | 'markdown' | 'code' | 'image' | 'audio' | 'video' | 'html' | 'data' | 'download';
  visibility?: string;
  inaccessible?: boolean;
}

export interface ReasoningBlock {
  id: string;
  kind: 'reasoning';
  ordinal: number;
  text: string;
  status: 'streaming' | 'done';
  durationMs?: number;
}
export interface TextBlock {
  id: string;
  kind: 'text';
  ordinal: number;
  text: string;
  status: 'streaming' | 'done';
}
export interface ToolBlock {
  id: string;
  kind: 'tool';
  ordinal: number;
  toolCallId: string;
  name: string;
  argumentsText: string;
  state: ToolState;
  owner: ToolExecutionOwner;
  progress?: ToolProgress;
  result?: ToolResultView;
  error?: ProjectionError;
  approval?: {
    approvalId: string;
    revision?: number;
    expiresAt?: string;
  };
  native?: unknown;
  startedAt?: string;
  endedAt?: string;
}
export interface StepBlock {
  id: string;
  kind: 'step';
  ordinal: number;
  phase?: string;
  status: 'running' | 'done';
  llmCalls?: number;
}
export interface ArtifactBlock {
  id: string;
  kind: 'artifact';
  ordinal: number;
  artifact: ArtifactRef;
}
export interface NoticeBlock {
  id: string;
  kind: 'notice';
  ordinal: number;
  tone: 'info' | 'warning';
  text: string;
}

export type TurnBlock =
  | ReasoningBlock
  | TextBlock
  | ToolBlock
  | StepBlock
  | ArtifactBlock
  | NoticeBlock;

export interface TurnProjection {
  turnId: string;
  conversationId?: string;
  agentId?: string;
  runtime: ProjectionRuntime;
  status: TurnStatus;
  blocks: TurnBlock[];
  artifacts: ArtifactRef[];
  usage?: Usage;
  followUps: string[];
  error?: ProjectionError;
  lastSeq: number;
  /** Set when a terminal event has been applied; later terminal events are ignored. */
  terminal: boolean;
}

export function createEmptyProjection(turnId: string, runtime: ProjectionRuntime = 'direct_model'): TurnProjection {
  return {
    turnId, runtime, status: 'queued', blocks: [], artifacts: [], followUps: [],
    lastSeq: 0, terminal: false,
  };
}

function blockIndex(p: TurnProjection, id: string): number {
  return p.blocks.findIndex(b => b.id === id);
}

function upsertBlock(p: TurnProjection, block: TurnBlock): TurnBlock[] {
  const next = [...p.blocks];
  const idx = next.findIndex(b => b.id === block.id);
  if (idx >= 0) next[idx] = { ...next[idx], ...block };
  else next.push(block);
  return next;
}

/**
 * Pure fold: apply one normalized event to a projection.
 * - seq ordering is monotonic; older/duplicate events are ignored.
 * - terminal events are idempotent.
 * - reasoning/text boundaries come only from start/end events.
 */
export function foldTurnEvent(previous: TurnProjection, event: TurnProjectionEvent): TurnProjection {
  // Snapshot carries the authoritative full projection (and its own turnId).
  if (event.type === 'snapshot') return { ...event.snapshot };
  if (event.turnId !== previous.turnId) return previous;
  if (event.seq && event.seq <= previous.lastSeq) return previous;
  if (previous.terminal && event.type.startsWith('run.')) return previous;

  let p: TurnProjection = { ...previous, lastSeq: Math.max(previous.lastSeq, event.seq ?? 0) };

  switch (event.type) {
    case 'run.started':
      return { ...p, status: 'running', runtime: event.runtime };

    case 'step.started': {
      const block: StepBlock = { id: event.stepId, kind: 'step', ordinal: event.ordinal, phase: event.phase, status: 'running' };
      return { ...p, blocks: upsertBlock(p, block) };
    }
    case 'step.ended':
      return { ...p, blocks: upsertBlock(p, {
        id: event.stepId, kind: 'step', ordinal: 0, status: 'done', llmCalls: event.llmCalls,
      } as StepBlock) };

    case 'reasoning.started':
    case 'text.started': {
      const kind = event.type === 'reasoning.started' ? 'reasoning' : 'text';
      const block = kind === 'reasoning'
        ? { id: event.blockId, kind, ordinal: event.ordinal, text: '', status: 'streaming' } as ReasoningBlock
        : { id: event.blockId, kind, ordinal: event.ordinal, text: '', status: 'streaming' } as TextBlock;
      return { ...p, blocks: upsertBlock(p, block), status: 'running' };
    }

    case 'reasoning.delta':
    case 'text.delta': {
      const idx = blockIndex(p, event.blockId);
      if (idx < 0) return p; // delta before start: ignore (adapter must send start)
      const b = p.blocks[idx];
      if (b.kind !== 'reasoning' && b.kind !== 'text') return p;
      const merged = { ...b, text: b.text + event.delta };
      const blocks = [...p.blocks]; blocks[idx] = merged;
      return { ...p, blocks };
    }

    case 'reasoning.ended':
    case 'text.ended': {
      const idx = blockIndex(p, event.blockId);
      if (idx < 0) return p;
      const b = p.blocks[idx];
      if (b.kind !== 'reasoning' && b.kind !== 'text') return p;
      const blocks = [...p.blocks];
      blocks[idx] = {
        ...b,
        status: 'done',
        ...(event.text !== undefined ? { text: event.text } : {}),
        ...(b.kind === 'reasoning' && event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
      } as ReasoningBlock | TextBlock;
      return { ...p, blocks };
    }

    case 'tool.input_delta': {
      const existing = p.blocks.find(b => b.kind === 'tool' && b.toolCallId === event.toolCallId) as ToolBlock | undefined;
      if (!existing) {
        // Argument deltas may arrive before tool.started in some CLIs; create a placeholder.
        const block: ToolBlock = {
          id: `tool:${event.toolCallId}`, kind: 'tool', ordinal: p.blocks.length,
          toolCallId: event.toolCallId, name: '', argumentsText: event.delta,
          state: 'input_streaming', owner: 'provider_runtime',
        };
        return { ...p, blocks: upsertBlock(p, block) };
      }
      const blocks = p.blocks.map(b => b.id === existing.id && b.kind === 'tool'
        ? { ...b, argumentsText: b.argumentsText + event.delta, state: b.state === 'pending' ? 'input_streaming' : b.state }
        : b);
      return { ...p, blocks };
    }

    case 'tool.started': {
      const id = `tool:${event.toolCallId}`;
      const existing = p.blocks.find(b => b.id === id) as ToolBlock | undefined;
      const block: ToolBlock = {
        id, kind: 'tool', ordinal: existing?.ordinal ?? p.blocks.length,
        toolCallId: event.toolCallId, name: event.name || existing?.name || '',
        argumentsText: event.arguments ?? existing?.argumentsText ?? '',
        state: 'running', owner: event.owner, native: event.native ?? existing?.native,
        startedAt: event.occurredAt,
      };
      return { ...p, blocks: upsertBlock(p, block), status: 'running' };
    }

    case 'tool.progress': {
      const id = `tool:${event.toolCallId}`;
      const blocks = p.blocks.map(b => b.kind === 'tool' && b.toolCallId === event.toolCallId
        ? { ...b, progress: event.progress ?? b.progress, state: b.state === 'awaiting_approval' ? b.state : 'running' }
        : b);
      return { ...p, blocks };
    }

    case 'tool.approval_required': {
      const id = `tool:${event.toolCallId}`;
      const existing = p.blocks.find(b => b.id === id) as ToolBlock | undefined;
      const block: ToolBlock = {
        id, kind: 'tool', ordinal: existing?.ordinal ?? p.blocks.length,
        toolCallId: event.toolCallId, name: event.toolName || existing?.name || '',
        argumentsText: event.arguments || existing?.argumentsText || '',
        state: 'awaiting_approval', owner: existing?.owner ?? 'host',
        approval: { approvalId: event.approvalId, revision: event.decisionRevision, expiresAt: event.expiresAt },
      };
      return { ...p, blocks: upsertBlock(p, block), status: 'awaiting_approval' };
    }

    case 'tool.approval_decision': {
      const blocks = p.blocks.map(b => b.kind === 'tool' && b.toolCallId === event.toolCallId
        ? { ...b, state: event.approved ? 'running' as ToolState : 'cancelled' as ToolState,
            approval: b.approval ? { ...b.approval } : undefined }
        : b);
      return { ...p, blocks, status: event.approved ? 'running' : p.status };
    }

    case 'tool.completed':
    case 'tool.failed':
    case 'tool.cancelled': {
      const state: ToolState = event.type === 'tool.completed' ? 'completed'
        : event.type === 'tool.failed' ? 'failed' : 'cancelled';
      const blocks = p.blocks.map(b => b.kind === 'tool' && b.toolCallId === event.toolCallId
        ? { ...b, state, result: event.resultView ?? (event.result !== undefined ? { text: event.result } : b.result),
            error: event.error ?? b.error, endedAt: event.occurredAt }
        : b);
      return { ...p, blocks };
    }

    case 'artifact.updated':
      return { ...p, artifacts: [...p.artifacts.filter(a => a.id !== event.artifact.id), event.artifact] };

    case 'usage.updated':
      return { ...p, usage: event.usage };

    case 'notice': {
      const block: NoticeBlock = {
        id: `notice:${event.seq ?? p.blocks.length}`, kind: 'notice', ordinal: p.blocks.length,
        tone: event.tone, text: event.text,
      };
      return { ...p, blocks: [...p.blocks, block] };
    }

    case 'run.completed':
      return { ...p, status: 'completed', terminal: true, followUps: event.followUps ?? p.followUps,
        usage: event.usage ?? p.usage };
    case 'run.cancelled':
      return { ...p, status: 'cancelled', terminal: true, error: event.error ?? p.error };
    case 'run.failed':
      return { ...p, status: 'failed', terminal: true, error: event.error ?? { message: event.terminalReason ?? 'turn failed' } };

    default:
      return p;
  }
}
