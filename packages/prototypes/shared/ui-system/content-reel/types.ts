/**
 * ContentReel — a site-agnostic "content playback" stream model.
 *
 * The reel renders an ordered sequence of generic content blocks. Agent
 * thinking / tool execution is only one possible producer; the component has
 * no agent, turn or tool semantics of its own. Hosts map their domain events
 * into these blocks and own labels, i18n and data sourcing.
 */
import type { ReactNode } from 'react';

export type ReelBlockKind =
  | 'narration' // streaming prose / reasoning / commentary
  | 'step' // an executed action / tool call
  | 'status' // quiet lifecycle line
  | 'artifact'; // a produced file / link / result chip

export type ReelBlockStatus = 'pending' | 'running' | 'done' | 'error';

export interface ReelBlock {
  id: string;
  kind: ReelBlockKind;
  status?: ReelBlockStatus;
  /** Primary label for structural blocks (e.g. action name). */
  title?: string;
  /** Body text: streamed narration delta or step summary. */
  body?: string;
  /** Optional expandable detail (arguments / raw output). */
  detail?: string;
  /** Trailing metadata (duration, source, etc). */
  meta?: string;
  /** True while `body` is still being appended. */
  streaming?: boolean;
  /** Start expanded (defaults to running steps expanded). */
  defaultOpen?: boolean;
}

export interface ContentReelLabels {
  headerLive?: string;
  headerDone?: string;
  narration?: string;
  step?: string;
  followLatest?: string;
  newContent?: string;
  collapse?: string;
  expand?: string;
  detail?: string;
}

export interface ContentReelProps {
  blocks: readonly ReelBlock[];
  /** Stream is active (spinner / live affordance). */
  live?: boolean;
  /** Header title; hosts own i18n. */
  title?: string;
  /** Optional elapsed / status node rendered in the header. */
  trailing?: ReactNode;
  labels?: ContentReelLabels;
  /** Expandable body max height (px or CSS length). */
  maxHeight?: number | string;
  /** Start with the body collapsed. */
  defaultCollapsed?: boolean;
  /** Auto-collapse to a one-line summary when `live` settles. */
  collapseOnDone?: boolean;
  /** One-line summary shown while collapsed (host owns copy). */
  summary?: ReactNode;
  /** Called when the user changes follow state (pin to latest). */
  onFollowChange?: (following: boolean) => void;
  className?: string;
  /** Force the component skin; defaults to inheriting `data-pt-theme`. */
  theme?: 'light' | 'dark';
}
