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

export interface RecoveryLocalState {
  /** This profile/account has generated a phrase at least once. */
  phraseGenerated: boolean;
  phraseGeneratedAt?: number;
  /** An encrypted backup file has been saved at least once, anywhere. */
  backupFileSaved: boolean;
  backupFileSavedAt?: number;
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
  /** Desktop file-export progress; optional for hosts without file export. */
  exporting?: boolean;
  /** Local-only phrase/file markers; null until the first status read. */
  local?: RecoveryLocalState | null;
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
  /** Export the current encrypted envelope to a user-chosen local file (desktop). */
  onExportFile?: () => void;
  onRefresh: () => void | Promise<void>;
  onRestore: (phrase: string) => void;
  onRestoreInputChange: () => void;
}
