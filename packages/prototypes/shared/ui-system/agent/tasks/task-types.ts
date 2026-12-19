/**
 * Task ledger view model for the 小派 AI-employee prototype.
 *
 * Vocabulary mirrors the proposed proto-first extension of
 * `model/domain/agent/task.proto` (goal / acceptance / input_request /
 * next_step / blocked_reason) but stays local and deterministic: the
 * prototype proves peers-ui composition and the supervision loop, not
 * Station persistence.
 */

export type TaskStatus =
  | 'waiting_user'
  | 'waiting_approval'
  | 'active'
  | 'blocked'
  | 'planned'
  | 'done'
  | 'cancelled';

/**
 * How much the Peer takes on for one "thing on your mind". The same item
 * model scales from a one-line reminder (light) to a multi-step supervised
 * delivery (heavy); the UI must not force progress chrome onto light items.
 */
export type MindDepth = 'light' | 'medium' | 'heavy';

/** Neutral life/work domain; the container is intentionally not job-only. */
export type MindCategory = 'life' | 'work' | 'social' | 'admin';

export type StepStatus = 'planned' | 'active' | 'done';

export interface TaskStep {
  id: string;
  title: string;
  status: StepStatus;
  detail?: string;
}

export interface TaskQuestion {
  id: string;
  prompt: string;
  context?: string;
  choices: string[];
  answer?: string;
  /** Static reminder framing for the prototype (no real scheduler). */
  reminderCount: number;
}

export interface TaskApproval {
  id: string;
  title: string;
  plan: string[];
  decision?: 'approved' | 'denied';
}

export type DelegationKind = 'station' | 'agent' | 'coding';

export interface TaskDelegation {
  id: string;
  name: string;
  kind: DelegationKind;
  status: 'running' | 'done' | 'idle';
}

export interface Artifact {
  id: string;
  title: string;
  kind: 'doc' | 'image' | 'code' | 'link';
  summary: string;
  updatedLabel: string;
}

export interface Task {
  id: string;
  /** Prototype-only owning agent scope for the work tree; not a Station contract. */
  agentId?: string;
  /** Bound working/execution directory (WORKSPACE_CHOICES id). Tasks require one. */
  workspaceId?: string;
  title: string;
  goal: string;
  acceptance: string;
  status: TaskStatus;
  /** Depth-adaptive presentation contract. */
  depth: MindDepth;
  category?: MindCategory;
  /** Short human due hint for light/medium items, e.g. “今天 20:30”. */
  dueLabel?: string;
  /** One calm line of context shown on light/medium cards. */
  hint?: string;
  progress: number;
  steps: TaskStep[];
  nextStep?: string;
  blockedReason?: string;
  question?: TaskQuestion;
  approval?: TaskApproval;
  delegation?: TaskDelegation;
  artifactIds: string[];
  createdAtLabel: string;
  updatedLabel: string;
  /** Newly created goals start as simulated runs. */
  origin?: 'seed' | 'user';
}

export type LedgerTab = 'all' | 'need' | 'doing' | 'art' | 'history';

export interface DeliveryState {
  id: string;
  label: string;
  tone: 'pending' | 'accepted' | 'failed';
}
