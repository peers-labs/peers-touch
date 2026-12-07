import type { ReactNode } from 'react';
// Facts and action callbacks supplied by the original host owners.

export interface ToolCallAction {
  kind: 'approve' | 'continue-without-tool' | 'reconnect-executor' | 'request-again';
  label: string;
  disabledReason?: string;
  busy?: boolean;
  activate(): void;
}

export interface ToolCallSurfaceModel {
  id: string;
  name: string;
  title: string;
  status: string;
  statusLabel: string;
  statusTone?: 'muted' | 'warning' | 'danger';
  summary?: string;
  path?: string;
  changes?: { added?: number; removed?: number };
  running?: boolean;
  pending?: boolean;
  receiptId?: string;
  progressSummary?: string;
  animateNumbers?: boolean;
  turnId?: string;
  messageId?: string;
  single?: boolean;
  question?: boolean;
  approvalContext?: string;
  expiresAtLabel?: string;
  actorLabel?: string;
  technicalDetailsLabel: string;
  expiresLabel: string;
  contextLabel: string;
  technicalRows?: readonly { label: string; value: string }[];
  error?: { code?: string; text: string; hint?: string };
}

export interface ToolCallSurfaceProps {
  model: ToolCallSurfaceModel;
  open: boolean;
  locked?: boolean;
  onOpenChange(open: boolean): void;
  /** The host retains original receipt-bound location navigation. */
  onTitleActivate?: () => void;
  actions?: readonly ToolCallAction[];
  /** Existing original tool/result readers retain their data and action owners. */
  content?: ReactNode;
  result?: ReactNode;
}
