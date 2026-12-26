import type { ReactNode } from 'react';

/**
 * ContentReel — site-agnostic streaming content playback model.
 *
 * The reel renders an ordered sequence of generic blocks. Agent thinking and
 * tool execution are producers; the primitive owns the viewport, follow
 * behavior and optional collapse, while hosts own block content and i18n.
 */
export type ContentReelBlockKind =
  | 'narration'
  | 'step'
  | 'status'
  | 'artifact';

export type ContentReelBlockStatus = 'pending' | 'running' | 'done' | 'error';

export interface ContentReelBlock {
  id: string;
  kind: ContentReelBlockKind;
  status?: ContentReelBlockStatus;
  title?: string;
  body?: string;
  detail?: string;
  meta?: string;
  streaming?: boolean;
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
}

export interface ReelViewportProps {
  children: ReactNode;
  /** Stream active: keep following the latest content. */
  live?: boolean;
  /** Max viewport height (px or CSS length). */
  maxHeight?: number | string;
  className?: string;
  /** Pinned-to-bottom changes (e.g. to show a host "jump to latest"). */
  onFollowChange?: (following: boolean) => void;
  /** Imperative handle for host-driven scroll-to-latest. */
  viewportRef?: React.Ref<HTMLDivElement>;
}

export interface ContentReelProps {
  blocks: readonly ContentReelBlock[];
  live?: boolean;
  title?: string;
  trailing?: ReactNode;
  labels?: ContentReelLabels;
  maxHeight?: number | string;
  defaultCollapsed?: boolean;
  /** Auto-collapse to the one-line summary when live settles. */
  collapseOnDone?: boolean;
  /** One-line summary shown while collapsed (host owns i18n). */
  summary?: ReactNode;
  /** Override per-block rendering to reuse rich host cards. */
  renderBlock?: (block: ContentReelBlock) => ReactNode;
  /** Extra content rendered after blocks inside the viewport. */
  footer?: ReactNode;
  onFollowChange?: (following: boolean) => void;
  className?: string;
  theme?: 'light' | 'dark';
}
