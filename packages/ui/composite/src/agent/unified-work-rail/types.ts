/**
 * Framework-neutral view contract for the unified agent work rail.
 *
 * The prototype and the production Desktop rail both map their own domain
 * records onto these shapes; the presentational components never import a
 * host app's types.
 */

import type { ReactNode } from 'react';

export type UnifiedWorkKind = 'task' | 'topic';

/** Status tone driving the row dot / hover-card status color. */
export type UnifiedWorkTone = 'blocked' | 'waiting' | 'active' | 'done' | string;

/** Minimal agent identity needed by an avatar + label. */
export interface UnifiedAgentRef {
  id: string;
  name: string;
  avatarMode?: string;
  avatarValue?: string;
  status?: string;
}

/**
 * One homogeneous work item (a todo task or a conversation/topic). Every
 * action uses the stable `key` (`task:<id>` / `topic:<id>`), never an index.
 */
export interface UnifiedWorkItem {
  key: string;
  kind: UnifiedWorkKind;
  id: string;
  title: string;
  agentId: string;
  agent: UnifiedAgentRef;
  done: boolean;
  tone: UnifiedWorkTone;
  /** Raw task status for precise labels (tasks only). */
  taskStatus?: string;
  /** Lower sorts first; mirrors taskStatusRank for tasks. */
  rank: number;
  /** Recency sort key (epoch ms when available; negative seed index otherwise). */
  time: number;
  progress?: number;
  workspaceId?: string;
  workspaceLabel?: string;
  workspaceDetail?: string;
  updatedLabel?: string;
  messageCount?: number;
  /** Plain-text excerpt of the newest substantive activity (hover card). */
  latestPreview?: string;
  /** True while the underlying conversation/task is actively running. */
  latestRunning?: boolean;
  /** Parent topic id for a delegated sub-session node. */
  parentId?: string;
  /** Number of direct delegated child sessions. */
  childCount?: number;
  /** Durable execution-step counts for the topic's chat run. */
  stepCount?: number;
  completedSteps?: number;
  runningSteps?: number;
  /** Derived execution state: idle | running | completed | failed. */
  executionState?: string;
}

/** Minimal agent root record needed by the Agents-perspective tree. */
export interface UnifiedAgentNode {
  id: string;
  name: string;
  avatarMode?: string;
  avatarValue?: string;
  status?: string;
  /** System-owned Peer (小派): fixed first, no pin/delete. */
  systemOwned?: boolean;
  pinned?: boolean;
}

/**
 * Translator injection. Host apps supply their own i18n function; composite
 * never embeds user-facing strings. Keys are the stable `agent.*` dictionary
 * keys shared with the prototype.
 */
export type UnifiedWorkRailTranslate = (
  key: string,
  vars?: Record<string, string | number>,
) => string;

/** Avatar renderer injected by the host (prototype AgentMark / production tile). */
export type RenderAgentAvatar = (agent: UnifiedAgentRef, size: number) => ReactNode;
