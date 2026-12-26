
import type { ComposerModelChoice } from '../composer/composer-model-picker';

export type MobileAgentPhase = 'running' | 'waiting-device' | 'clarification' | 'approval' | 'stopping' | 'stopped' | 'complete' | 'failed';
/** Read-only presentation of the original TaskRun / Conversation and placement.
 * This is neither a mobile scheduler nor an execution capability grant. */
export interface MobileAgentContinuation {
  taskId: string;
  conversationId: string;
  startedOn: 'desktop' | 'mobile';
  revision: number;
  placement: { kind: 'desktop' | 'sandbox'; label: string; ready: boolean };
  access: 'respond' | 'read';
}
export interface MobileAgentIdentity {
  id: string;
  name: string;
  description: string;
  initial: string;
  enabled: boolean;
  systemOwned: boolean;
  soul: string;
  instructions: string;
  ownerId: string;
  visibility?: 'private' | 'workspace';
  version: number;
  bindings: string[];
}
export interface MobileAgentResource {
  id: string;
  label: string;
  ownerId: string;
  grantedActorIds: string[];
  content: string;
}
/** A sample of the original task owner projection, never a new task authority. */
export interface MobileAgentTaskProjection {
  id: string;
  ownerId: string;
  title: string;
  schedule: string;
  nextRunAt: string;
  status: 'active' | 'paused' | 'cancelled' | 'triggered';
  version: number;
  /** Original scheduled-job binding; absent for legacy prototype samples. */
  source?: { agentId: string; conversationId: string; prompt: string; lastStatus: string; lastError: string };
}
export type MobileAgentOperation =
  | { kind: 'create-agent'; name: string; description: string; instructions: string; resourceId?: string }
  | { kind: 'update-agent'; agentId: string; expectedVersion: number; instructions: string }
  | { kind: 'delete-agent'; agentId: string; expectedVersion: number }
  | { kind: 'bind-resource'; agentId: string; expectedVersion: number; resourceId: string }
  | { kind: 'update-preferences'; expectedVersion: number; value: string }
  | { kind: 'create-task'; title: string; schedule: string }
  | { kind: 'update-task'; taskId: string; expectedVersion: number; schedule: string }
  | { kind: 'pause-task' | 'resume-task' | 'cancel-task'; taskId: string; expectedVersion: number };
export interface MobileAgentChange {
  actorId: string;
  scopeGeneration: number;
  status: 'pending' | 'applied' | 'rejected' | 'conflict' | 'denied';
  operation: MobileAgentOperation;
  before?: string;
  reason?: string;
}
export interface MobileAgentReceipt {
  kind: 'agent' | 'task';
  id: string;
  label: string;
}
export interface MobileAgentArtifact {
  id: string;
  name: string;
  href: string;
  content: string;
  version: number;
  localOnly?: boolean;
  /** Native consumers read exact original IDs; no browser download URL. */
  native?: {
    conversationId: string;
    versionId: string;
    sourceTurnId: string;
    state: 'unread' | 'loading' | 'ready' | 'failed';
    reason?: string;
    binary?: boolean;
    busy?: boolean;
    canOutput: boolean;
  };
}
/** Ordered, already-authorized public execution records from the original owner.
 * No scheduler, tool invocation or hidden model reasoning is owned by this view. */
export type MobileAgentProcessRecord = {
  id: string;
  /** Original persisted assistant message associated with this public text. */
  messageId?: string;
  title: string;
  status: 'running' | 'waiting' | 'complete' | 'failed' | 'stopped';
  durationMs?: number;
  /** Only supplied when the execution owner recorded an actual batch. */
  batchLabel?: string;
  /** An explicit truncation notice; missing output is never inferred as success. */
  truncation?: string;
  /** Original event identity, retained across recovery; never an execution grant. */
  source?: { conversationId: string; turnId: string; attemptId: string; toolCallId: string;
    sequence: string; resultSequence?: string };
  reason?: string;
} & (
  | { kind: 'note'; text: string }
  | { kind: 'shell'; command: string; cwd?: string; exitCode?: number;
      lines: { id: string; stream: 'stdin' | 'stdout' | 'stderr' | 'system'; text: string }[] }
  | { kind: 'file-read'; path: string; content?: string; language?: string }
  | { kind: 'file-write'; path: string; before?: string; after?: string; unifiedDiff?: string;
      diffStats?: { added: number; deleted: number } }
  | { kind: 'browser'; sessionId: string; tabId?: string; url?: string; pageTitle?: string;
      generation?: string; snapshotRef?: string; text?: string; lease?: string }
  | { kind: 'terminal'; sessionId: string; text?: string; nextCursor?: string;
      exitCode?: number }
  | { kind: 'tool'; name: string; arguments?: string; result?: string;
      children?: MobileAgentProcessRecord[] }
);
export interface MobileAgentTurn {
  id: string;
  requestMessageId?: string;
  answerMessageId?: string;
  /** Eventless original message, including records without a Turn. */
  messageOnly?: boolean;
  request: string;
  phase: MobileAgentPhase;
  output: string;
  /** Deleting an answer retains its submitted request, process and artifacts. */
  answerDeleted?: boolean;
  process: MobileAgentProcessRecord[];
  /** Fixture provenance is visible inside the record, never execution proof. */
  processOrigin?: 'sample';
  seconds: number;
  artifacts: MobileAgentArtifact[];
  approvalExpired?: boolean;
  approval?: { toolCallId: string; title: string; arguments: string; pending?: boolean; reason?: string };
  question?: { toolCallId: string; prompt: string; choices: string[]; draft: string; pending?: boolean; reason?: string };
  answer?: string;
  attachments?: MobileAgentAttachment[];
  modelId?: string;
  change?: MobileAgentChange;
  /** Target captured with this submitted request, never read from a later draft. */
  managementTarget?: string;
  receipt?: MobileAgentReceipt;
  unavailableReason?: string;
  /** Original execution readback only; Mobile does not author direction commands. */
  directionBoundary?: { attemptId: string; toolBatchId: string; iteration: number; state: 'running_tool' | 'settled' | 'unavailable' };
  directions?: { text: string; attemptId: string; toolBatchId: string; iteration: number }[];
}
export interface MobileAgentAttachment {
  id: string;
  name: string;
  status: 'uploading' | 'ready' | 'failed' | 'unknown';
  size: number;
  resourceId?: string;
  contentSnapshot?: string;
  reading?: boolean;
  reason?: string;
  retryBlocked?: boolean;
}
export interface MobileAgentTopic {
  id: string;
  agentId: string;
  actorId?: string;
  title: string;
  time: string;
  updatedAt: number;
  lastOpenedAt?: number;
  archived: boolean;
  modelId: string;
  draft: string;
  attachments: MobileAgentAttachment[];
  turns: MobileAgentTurn[];
  /** Explicit target of the current authored draft; consumed on send. */
  managementTarget?: string;
  continuation?: MobileAgentContinuation;
  queued: { id: string; text: string; attachments: MobileAgentAttachment[]; modelId: string; managementTarget?: string }[];
  /** Sample acknowledgement identity, not a production cancellation protocol. */
  stopRequest?: { commandId: string; turnId: string; scope: 'current' | 'all'; actorId: string; generation: number };
  queuePaused?: boolean;
  queueExpanded?: boolean;
  /** Native reader checkpoint; restoring this never submits a read receipt. */
  readingState?: { turnId: string; messageId?: string; expandedProcessIds: string[] };
  /** A replaceable bounded history page supplied by the original cache owner. */
  history?: { hasOlder: boolean; hasNewer: boolean; loading: boolean; revision: number };
  /** Separate edit snapshot leaves the ordinary unsent composer draft intact. */
  queueEdit?: { id: string; draft: MobileAgentTopic['queued'][number]; wasPaused: boolean };
  origin?: { kind: 'fork' | 'forward'; topicId: string; turnId: string };
}
export interface MobileAgentMessageSelection {
  topicId: string;
  turnId: string;
  actorId: string;
  generation: number;
}
export type MobileAgentMessageIntent = 'regenerate' | 'continue' | 'fork' | 'forward' | 'delete';
export type MobileAgentOverlay =
  | { kind: 'none' | 'attachments' | 'rename' | 'delete-topic' | 'ai' | 'new-task' | 'new-agent' }
  | ({ kind: 'message-actions' | 'forward-message' | 'delete-message' | 'turn-details' } & MobileAgentMessageSelection)
  | ({ kind: 'process-details'; processId: string; returnTo?: 'turn-details' } & MobileAgentMessageSelection)
  | { kind: 'management'; purpose: 'create' | 'adjust' | 'task'; target?: string }
  | { kind: 'resource'; resourceId: string }
  | { kind: 'submitted-material'; topicId: string; turnId: string; fileId: string }
  | { kind: 'approval'; turnId: string; toolCallId?: string; selection?: MobileAgentMessageSelection }
  | { kind: 'task'; taskId: string }
  | { kind: 'artifact'; artifactId: string; version: number };
export interface MobileAgentLocation {
  page: 'home' | 'conversation' | 'profile' | 'topics' | 'files' | 'reminders' | 'outcomes';
  agentId: string;
  topicId: string;
  profileAgentId: string;
}
export interface MobileAgentModel extends MobileAgentLocation {
  toolReadback?: {
    toolCallId: string; conversationId: string; turnId: string; attemptId: string; sequence: string;
    phase: 'loading' | 'ready' | 'failed'; error: string; facts: string[];
    output?: { text: string; truncated: boolean; status: 'running' | 'exited' | 'killed' | 'unknown'; exitCode?: number };
  };
  navigation: MobileAgentLocation[];
  managementOrigin?: { location: MobileAgentLocation; navigation: MobileAgentLocation[] };
  managementDraft: string;
  agents: MobileAgentIdentity[];
  topics: MobileAgentTopic[];
  /** Reader-owned placement; turn updates never reorder these stable topic IDs. */
  taskOrder: { pinned: string[]; unpinned: string[] };
  agentId: string;
  topicId: string;
  overlay: MobileAgentOverlay;
  searchOpen: boolean;
  search: string;
  /** Original owner page; presence prevents projection-only fallback search. */
  searchResults?: {
    query: string; phase: 'idle' | 'loading' | 'ready' | 'failed'; error: string; hasMore: boolean;
    items: { id: string; kind: 'agent' | 'conversation' | 'message'; agentId: string; agentName: string;
      agentVersion: number; topicId: string; topicTitle: string; archived: boolean; turnId: string;
      messageId: string; snippet: string; source: '话题' | '请求' | '回答' }[];
  };
  homePane: 'tasks' | 'agents';
  attentionOnly?: boolean;
  searchTurnId: string;
  searchMessageId?: string;
  newAgentName: string;
  newAgentDescription: string;
  newAgentInstructions: string;
  showArchived: boolean;
  offline: boolean;
  confirming: boolean;
  modelsAvailable: boolean;
  defaultModel: string;
  choices: ComposerModelChoice[];
  formName: string;
  answerDraft: string;
  selectedTurnId: string;
  notice: string;
  error: string;
  actor: { id: string; label: string; generation: number };
  profileAgentId: string;
  resources: MobileAgentResource[];
  retainedArtifacts: { ownerId: string; topicTitle: string; artifact: MobileAgentArtifact }[];
  tasks: MobileAgentTaskProjection[];
  /** Read state of the original ScheduledJob inventory, never a scheduler. */
  reminderReadback?: {
    phase: 'idle' | 'loading' | 'ready' | 'failed'; error: string; hasMore: boolean;
    detail?: {
      jobId: string; phase: 'loading' | 'ready' | 'failed'; error: string; hasMore: boolean;
      runs: { id: string; status: 'pending' | 'running' | 'success' | 'failed';
        time: string; error: string; conversationId: string; turnId: string }[];
    };
  };
  personalPreferences: string;
  preferenceVersion: number;
}
export type MobileAgentAction =
  | ({ type: 'tool-view-read'; processId: string; mode: 'refresh' | 'next' } & MobileAgentMessageSelection)
  | { type: 'artifact-output'; artifactId: string; version: number; operation: 'download' | 'share';
      actorId: string; generation: number }
  | { type: 'reading-state'; topicId: string; turnId: string; messageId?: string; expandedProcessIds: string[]; actorId: string; generation: number }
  | { type: 'history-page'; direction: 'older' | 'newer' | 'latest' }
  | ({ type: 'message-action'; intent: MobileAgentMessageIntent; targetAgentId?: string } & MobileAgentMessageSelection)
  | { type: 'open-agent'; id: string }
  | { type: 'open-topic'; id: string; turnId?: string }
  | { type: 'home-pane'; value: 'tasks' | 'agents' }
  | { type: 'toggle-attention' }
  | { type: 'task-readback'; topicId: string; continuation: MobileAgentContinuation;
      turns: MobileAgentTurn[]; actorId: string; generation: number }
  | { type: 'pin-task'; id: string; pinned: boolean }
  | { type: 'reorder-tasks'; region: 'pinned' | 'unpinned'; ids: string[] }
  | { type: 'start-task'; agentId: string }
  | { type: 'create-agent' }
  | { type: 'back' | 'new-topic' | 'send' | 'renew-approval' | 'rename-topic' | 'archive-topic' | 'delete-topic' | 'restore-models' | 'recover' | 'confirm-command' | 'save-queued' | 'cancel-queue-edit' | 'toggle-queue' | 'toggle-queue-expanded' }
  | ({ type: 'answer-draft'; toolCallId: string; value: string } & MobileAgentMessageSelection)
  | ({ type: 'submit-answer'; toolCallId?: string } & Partial<MobileAgentMessageSelection>)
  | { type: 'stop'; topicId: string; turnId: string; scope: 'current' | 'all'; actorId: string; generation: number }
  | { type: 'start-queued'; topicId?: string; actorId?: string; generation?: number }
  | { type: 'run-queued-now'; id: string }
  | { type: 'reorder-queued'; ids: string[] }
  | { type: 'retry-turn'; id: string }
  | { type: 'open-profile'; id?: string }
  | { type: 'open-page'; page: 'topics' | 'files' | 'reminders' | 'outcomes' }
  | { type: 'prepare-management'; purpose: 'create' | 'adjust' | 'task'; target?: string }
  | { type: 'submit-management' | 'return-to-origin' }
  | { type: 'apply-change' | 'reject-change' | 'refresh-change'; turnId: string }
  | { type: 'ask-management'; request: string; target?: string; targetKind?: 'agent' | 'reminder'; isolated?: boolean }
  | { type: 'overlay'; value: MobileAgentOverlay }
  | { type: 'search'; value: string }
  | { type: 'open-search-hit'; id: string }
  | { type: 'next-search-page' | 'retry-search' }
  | { type: 'retry-reminders' | 'next-reminder-page' | 'retry-reminder-detail' | 'next-reminder-run-page' }
  | { type: 'open-reminder-origin'; jobId: string; runId?: string }
  | { type: 'toggle-search' | 'toggle-archived' }
  | { type: 'field'; field: 'formName' | 'answerDraft' | 'managementDraft' | 'newAgentName' | 'newAgentDescription' | 'newAgentInstructions'; value: string }
  | { type: 'draft' | 'model' | 'default-model'; value: string }
  | { type: 'advance'; topicId: string; turnId: string; actorId: string; generation: number }
  | { type: 'confirm-stop'; topicId: string; turnId: string; commandId: string; actorId: string; generation: number }
  | ({ type: 'approval'; turnId: string; allow: boolean; toolCallId?: string } & Partial<MobileAgentMessageSelection>)
  | { type: 'attach'; attachment: MobileAgentAttachment }
  | { type: 'attachment-ready'; topicId: string; id: string; actorId: string; generation: number; contentSnapshot?: string }
  | { type: 'retry-attachment' | 'remove-attachment'; id: string }
  | { type: 'remove-queued'; id: string }
  | { type: 'edit-queued'; id: string }
  | { type: 'select-message'; id: string }
  | { type: 'notice'; value: string };
