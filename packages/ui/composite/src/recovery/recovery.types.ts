import type { FeedbackChannel } from '@peers-touch/ui';

export const recoveryStages = [
  'prepare', 'upload', 'receipt', 'head', 'local_key', 'lease', 'prekeys', 'inventory', 'finalize',
] as const;

export type RecoveryStage = typeof recoveryStages[number];

export interface RecoveryIssue {
  stage: RecoveryStage;
  message: string;
}

export interface RecoveryPending {
  revisionId: string;
  recoveryEpoch: number;
  receiptVerified: boolean;
  issue?: RecoveryIssue | null;
}

export interface RecoveryProblem {
  operation: 'backup' | 'restore';
  message: string;
  stage?: RecoveryStage;
  revisionId?: string;
}

export interface RecoveryModel {
  identityReady: boolean;
  statusKnown: boolean;
  exists: boolean;
  latestTime?: number;
  /** The existing confirmed revision, not a locally generated completion token. */
  latestRevision?: string;
  protectionReady: boolean | null;
  pending: RecoveryPending | null;
  statusError: string | null;
  operationError: RecoveryProblem | null;
  /** A status read is in flight; only an unconfirmed initial read blocks commands. */
  loading: boolean;
  creating: boolean;
  restoring: boolean;
}

export interface RecoverySurfaceProps {
  model: RecoveryModel;
  locale?: string;
  /** The containing window owns the channel and its single FeedbackHost. */
  feedback: FeedbackChannel;
  words: readonly string[] | null;
  phraseSaved: boolean;
  generating: boolean;
  phraseError: string | null;
  restored: boolean;
  onGenerate: () => void;
  onSavedChange: (saved: boolean) => void;
  onCopy: () => void;
  onBackup: () => void;
  onRefresh: () => void | Promise<void>;
  onRestore: (phrase: string) => void;
  onRestoreInputChange: () => void;
}
