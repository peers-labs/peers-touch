import type { ComposerDraft } from './composer-state';
import type { ImageProps } from '@peers-touch/ui';

/**
 * Conversation view models for the Agent prototype.
 *
 * The vocabulary mirrors the production ChatMessage / ToolCallInfo /
 * TurnAttribution contracts (store/chat.ts + messages/*) but stays local:
 * the prototype proves peers-ui completeness, not Station wiring.
 */

export type MessageStatus =
  | 'queued'
  | 'streaming'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type ToolKind =
  | 'shell'
  | 'file-write'
  | 'file-read'
  | 'web-fetch'
  | 'todo'
  | 'clarification'
  | 'delegation'
  | 'mcp';

export type ToolStatus =
  | 'running'
  | 'approval_required'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface TerminalLineView {
  id: string;
  stream: 'stdin' | 'stdout' | 'stderr' | 'system';
  text: string;
}

export interface AttachmentView {
  id: string;
  name: string;
  kind: 'image' | 'file';
  sizeLabel: string;
  source?: 'upload' | 'workspace' | 'artifact';
  path?: string;
  sourceSelection?: {
    sourceId: string;
    side: 'before' | 'after' | 'base' | 'worktree';
    startLine: number;
    endLine: number;
    body: string;
    digest?: string;
  };
}

export type SourceFeedbackAction = (attachment: AttachmentView, comment: string) => void;

export interface ClarificationView {
  prompt: string;
  choices: string[];
  answer?: string;
}

export interface ToolCallView {
  scheduledWake?: {
    name: string; schedule?: string; timezone?: string; prompt?: string; conversation?: string;
    action?: 'create' | 'update' | 'cancel' | 'trigger';
  };
  id: string;
  kind: ToolKind;
  title: string;
  status: ToolStatus;
  approvalContext?: string;
  approvalId?: string;
  decisionRevision?: string;
  expiresAtLabel?: string;
  /** shell execution */
  command?: string;
  cwd?: string;
  exitCode?: number;
  durationMs?: number;
  lines?: TerminalLineView[];
  stdoutTruncated?: boolean;
  stderrTruncated?: boolean;
  /** file operations */
  changeType?: string;
  path?: string;
  beforeDigest?: string;
  afterDigest?: string;
  diffBefore?: string;
  diffAfter?: string;
  diffTruncated?: boolean;
  /** Immutable read receipt; current-location navigation resolves separately. */
  readContent?: string;
  bytesRead?: number;
  readTruncated?: boolean;
  readMissing?: boolean;
  /** Generic text and bound resources share the existing output renderer. */
  resultText?: string;
  resources?: OutputView[];
  /** clarification */
  clarification?: ClarificationView;
  /** delegation */
  delegationSummary?: string;
  childExecution?: {
    conversationId: string;
    turnId: string;
    toolset: string[];
    iterations: number;
    messages: ConversationMessage[];
  };
  /** failure / cancellation */
  errorType?: string;
  errorTitle?: string;
  errorText?: string;
  resolutionLabel?: string;
  recoveryPrompt?: string;
}

export type AttributionKind =
  | 'skill'
  | 'profile'
  | 'memory'
  | 'knowledge'
  | 'attachment'
  | 'tool';

export type AttributionState = 'included' | 'truncated' | 'omitted' | 'denied';

export interface AttributionView {
  id: string;
  kind: AttributionKind;
  label: string;
  state: AttributionState;
}

export interface TypedErrorView {
  errorType: string;
  text: string;
  resolutionLabel: string;
}

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  status: MessageStatus;
  content?: string;
  timestamp: string;
  model?: string;
  /** User turn merged into the still-open Turn. */
  amended?: boolean;
  thinking?: string;
  thinkingDone?: boolean;
  queuePosition?: number;
  attachments?: AttachmentView[];
  tools?: ToolCallView[];
  attribution?: AttributionView[];
  typedError?: TypedErrorView;
  followUps?: string[];
  turnId: string;
  /** Send-time context, retained for editable forks rather than current settings. */
  requestDraft?: ComposerDraft;
  /** Browser-local prototype feedback. */
  feedback?: 'up' | 'down';
  /** Set when this message was forwarded from another topic; labels the source. */
  forwardedFrom?: string;
  /** Only recorded order is shown as a timeline; legacy flat messages keep their old view. */
  parts?: TurnPartView[];
  outputs?: OutputView[];
  /** Total turn working time in milliseconds; the turn header shows it as duration. */
  turnDurationMs?: number;
}

export type TurnPartView =
  | { id: string; kind: 'text'; text: string; phase: 'progress' | 'answer' }
  | { id: string; kind: 'thought'; text: string; done: boolean }
  | { id: string; kind: 'references'; entries: AttributionView[] }
  | { id: string; kind: 'tool'; tool: ToolCallView }
  | { id: string; kind: 'native'; title: string; status: string; detail?: string;
      outputs?: OutputView[]; pending?: boolean }
  | { id: string; kind: 'notice'; text: string; tone: 'info' | 'warning' };

export interface OutputView {
  id: string;
  name: string;
  path: string;
  mime: string;
  sizeLabel: string;
  /** Resource state is independent of the enclosing Turn's completion. */
  resource: ImageProps['resource'];
  body?: string;
  /** Prototype fixture reference only; original dependency bytes are not view state. */
  originalBundleId?: string;
  presentation: 'text' | 'markdown' | 'code' | 'diagram' | 'data'
    | 'image' | 'audio' | 'video' | 'html' | 'download';
  /** Prototype-only re-fetch fixture. No URL renewal or backend write is implied. */
  recoveryBody?: string;
}
