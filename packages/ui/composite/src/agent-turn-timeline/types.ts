import type { ReactNode } from 'react';

/**
 * Neutral row shape the timeline surface needs to project the acceptance
 * data hooks. The host's richer ordered-reading row is structurally assignable.
 */
export interface AgentTurnTimelineRow {
  kind: string;
  sequence: number;
  lastSequence?: number;
  callId?: string;
  messageId?: string;
}

export interface AgentTurnTimelineGroupCounts {
  tools: number;
  activities: number;
  succeeded: number;
  running: number;
  failed: number;
  approval: number;
}

export interface AgentTurnTimelineGroup<R extends AgentTurnTimelineRow = AgentTurnTimelineRow> {
  kind: 'group';
  id: string;
  category: string;
  rows: R[];
  counts: AgentTurnTimelineGroupCounts;
  /** Failure/approval attention forces the body open. */
  forceExpanded: boolean;
  /** Read/search runs start folded. */
  defaultCollapsed: boolean;
}

export type AgentTurnTimelineBlock<R extends AgentTurnTimelineRow = AgentTurnTimelineRow> =
  | { kind: 'text'; id: string; row: R }
  | AgentTurnTimelineGroup<R>;

export interface AgentTurnTimelineLabels {
  /** Neutral category/object label for a group header. */
  groupLabel: (group: AgentTurnTimelineGroup) => string;
  /** "Used N tools/activities" count text. */
  usedCount: (count: number) => string;
  runningTitle: string;
  failedTitle: string;
  approvalTitle: string;
}

export interface AgentTurnTimelineIcons {
  reading: ReactNode;
  files: ReactNode;
  command: ReactNode;
  activity: ReactNode;
}

export interface AgentTurnTimelineSurfaceProps<R extends AgentTurnTimelineRow = AgentTurnTimelineRow> {
  blocks: readonly AgentTurnTimelineBlock<R>[];
  ariaLabel: string;
  /** Render the concrete row content (tool card / markdown / activity). */
  renderRow: (row: R) => ReactNode;
  labels: AgentTurnTimelineLabels;
  icons: AgentTurnTimelineIcons;
  className?: string;
}
