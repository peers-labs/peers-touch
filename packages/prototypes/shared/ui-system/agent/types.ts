/**
 * Agent prototype view models (frontend-eles · desktop · agent).
 *
 * These are prototype-local shapes seeded in agent-data.ts. They mirror the
 * production domain vocabulary (Agent roster → Topic → Turn → workbench)
 * without importing any runtime store: the prototype trains peers-ui
 * composition, not the Station wire.
 */

export type AgentStatus = 'active' | 'disabled';
export type AvatarMode = 'initial' | 'emoji' | 'image';

export interface AgentRecord {
  id: string;
  name: string;
  description: string;
  avatarMode: AvatarMode;
  avatarValue: string;
  status: AgentStatus;
  topicCount: number;
  pinned?: boolean;
  /** Production keeps the built-in assistant undeletable. */
  systemOwned?: boolean;
  /** Epoch ms of the most recent task creation/use; drives recency ranking. */
  lastUsedAt?: number;
}

export interface TopicRecord {
  id: string;
  agentId: string;
  title: string;
  pinned?: boolean;
  /** ISO timestamp; date groups derive from this, never from a label. */
  updatedAt: string;
  createdAt?: string;
  sortOrder?: string;
  messageCount: number;
  draft: string;
  /** Independent conversation ancestry; never a sub-agent or superseded leg. */
  fork?: {
    sourceTopicId: string;
    sourceTitle: string;
    beforeMessageId?: string;
    afterMessageId?: string;
    prompt: string;
    rootTopicId: string;
    createdAt: string;
  };
}

/** Right work-area tools. `tasks` is the proposed AI-employee ledger (proto). */
export type WorkbenchToolId =
  | 'tasks'
  | 'summary'
  | 'file'
  | 'output'
  | 'browser'
  | 'terminal'
  | 'memory'
  | 'branches'
  | 'schedule';

export type AgentSurface = 'chat' | 'profile' | 'create-profile';

export interface AgentNavigationRequest {
  nonce: number;
  kind: 'agent' | 'topic' | 'profile' | 'create';
  agentId?: string;
  topicId?: string;
  /** When opening a profile, land on the identity or extensions tab. */
  profileTab?: 'identity' | 'extensions';
  /** Optional stable selector of the element to breathe-highlight after landing. */
  highlightSelector?: string;
}

/** Read-only projection for shell commands; writable state stays in AgentFeature. */
export type AgentCommandCatalog = {
  agents: readonly Pick<AgentRecord, 'id' | 'name' | 'description'>[];
  topics: readonly Pick<TopicRecord, 'id' | 'agentId' | 'title' | 'updatedAt'>[];
};

/** Mirrors deriveAgentWorkbenchLayout breakpoints (900 / 560). */
export const NARROW_WIDTH = 900;
export const ULTRA_NARROW_WIDTH = 560;

/* Left rails yield to the reading floor. Workbench width is an independent
   overlay preference and never consumes this layout budget. */
export const ROSTER_WIDTH = 230;
export const ROSTER_COLLAPSED_WIDTH = 48;
export const TOPIC_WIDTH = 238;
export const TOPIC_COLLAPSED_WIDTH = 48;
export const WORKBENCH_PANEL_WIDTH = 420;
export const CONVERSATION_FLOOR_WIDTH = 400;

export type RailState = 'expanded' | 'collapsed' | 'hidden';

export interface WorkbenchLayout {
  narrow: boolean;
  ultraNarrow: boolean;
  agentRail: RailState;
  topicRail: RailState;
  /** The workbench component is mounted (floating rail entry always exists). */
  workbenchVisible: boolean;
}
