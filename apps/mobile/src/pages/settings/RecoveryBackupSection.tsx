import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Icon, Text } from '@peers-touch/ui';

import { useMobileI18n } from '../../app/mobileI18n';
import type { MobileAuthSession } from '../../features/auth/mobileAuthIdentity';
import {
  messagingBackupStatus,
  messagingCreateOrRetryBackup,
  type MessagingBackupInput,
  type MessagingBackupStatus,
} from '../../services/mobileCommands';

export interface SettingsBackupCompletion {
  operationId: string;
  lifecycleGeneration: number;
  result: MessagingBackupStatus;
}

const completionReader = Symbol('settings.backup.completion');
type BackupSectionElement = HTMLElement & {
  [completionReader]?: (scope: MessagingBackupInput) => SettingsBackupCompletion | null;
};

// Reads the mounted Settings operation. It never submits, retries or infers
// completion from the pending-reservation status query.
export function readSettingsBackupCompletion(
  scope: MessagingBackupInput,
): SettingsBackupCompletion | null {
  const sections = document.querySelectorAll<BackupSectionElement>(
    '[data-product-surface="settings.recovery-backup"]',
  );
  if (sections.length !== 1) return null;
  return sections[0][completionReader]?.(scope) ?? null;
}

const statusKeys: Record<MessagingBackupStatus['state'], string> = {
  no_pending_revision: 'mobile.settings.backup.description',
  pending_confirmation: 'mobile.settings.backup.pendingConfirmation',
  pending_keys: 'mobile.settings.backup.pendingKeys',
  superseded: 'mobile.settings.backup.superseded',
  ready: 'mobile.settings.backup.ready',
};

function errorKey(error: unknown): string | null {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? error.code : undefined;
  switch (code) {
    case 'MOBILE_SECURE_INPUT_CANCELLED': return null;
    case 'MOBILE_SECURE_INPUT_EXPIRED': return 'mobile.settings.backup.expired';
    case 'MOBILE_BACKUP_HEAD_BLOCKED': return 'mobile.settings.backup.blocked';
    case 'MOBILE_BACKUP_WORDS_MISMATCH': return 'mobile.settings.backup.wordsMismatch';
    default: return 'mobile.settings.backup.failed';
  }
}

export function RecoveryBackupSection({ session }: { session: MobileAuthSession }) {
  const { t } = useMobileI18n();
  const { stationPeerId, sessionId, deviceId, lifecycleGeneration } = session;
  const actorPtid = session.actorRef.ptid;
  const input = useMemo(() => (
    { stationPeerId, actorPtid, deviceId, sessionId, lifecycleGeneration }
  ), [stationPeerId, actorPtid, deviceId, sessionId, lifecycleGeneration]);
  const [status, setStatus] = useState<MessagingBackupStatus['state'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const generation = useRef(0);
  const operationOwner = useId();
  const operationSequence = useRef(0);
  const completion = useRef<{
    scope: MessagingBackupInput;
    generation: number;
    value: SettingsBackupCompletion;
  } | null>(null);

  useEffect(() => {
    const owner = ++generation.current;
    completion.current = null;
    setBusy(false);
    setStatus(null);
    setFailure(null);
    void messagingBackupStatus(input).then(result => {
      if (owner === generation.current) setStatus(result.state);
    }).catch(() => {
      if (owner === generation.current) {
        setStatus('no_pending_revision');
        setFailure('mobile.settings.backup.failed');
      }
    });
    return () => {
      generation.current += 1;
      completion.current = null;
    };
  }, [input]);

  const retry = status === 'pending_confirmation' || status === 'pending_keys';
  // `no_pending_revision` is the no-backup state (the panel shows the generic
  // explainer). Do not flag while the initial status query is unresolved.
  const backupMissing = status === 'no_pending_revision';
  const run = async () => {
    if (busy || status === null) return;
    const owner = generation.current;
    const operationId = `${operationOwner}/${++operationSequence.current}`;
    completion.current = null;
    setBusy(true);
    setFailure(null);
    try {
      const result = await messagingCreateOrRetryBackup(input, retry);
      if (owner === generation.current) {
        completion.current = {
          scope: input,
          generation: owner,
          value: {
            operationId,
            lifecycleGeneration,
            result: {
              state: result.state,
              revisionId: result.revisionId,
              recoveryEpoch: result.recoveryEpoch,
            },
          },
        };
        setStatus(result.state);
      }
    } catch (error) {
      if (owner === generation.current) setFailure(errorKey(error));
    } finally {
      if (owner === generation.current) setBusy(false);
    }
  };

  return (
    <section
      className="settings-section"
      data-product-surface="settings.recovery-backup"
      ref={(element: BackupSectionElement | null) => {
        if (!element) return;
        element[completionReader] = (scope) => {
          const observed = completion.current;
          if (!observed || observed.generation !== generation.current
            || (['stationPeerId', 'actorPtid', 'deviceId', 'sessionId', 'lifecycleGeneration'] as const)
              .some(key => observed.scope[key] !== scope[key])) return null;
          return {
            ...observed.value,
            result: { ...observed.value.result },
          };
        };
      }}
    >
      <div className="settings-section-body">
        <div className="settings-section-header">
          <Icon iconId="key-round" size={16} />
          <Text strong>{t('mobile.settings.backup.title')}</Text>
        </div>
        <div role="status">
          <Text tone="secondary">{t(failure ?? (busy
            ? 'mobile.settings.backup.working'
            : status === null ? 'mobile.settings.backup.checking' : statusKeys[status]))}</Text>
        </div>
        <Button
          className={backupMissing ? 'recovery-backup-create--missing' : undefined}
          execution={busy || status === null ? 'pending' : 'idle'}
          executionLabel={t(status === null ? 'mobile.settings.backup.checking' : 'mobile.settings.backup.working')}
          actionId={retry ? 'settings-backup-retry' : 'settings-backup-create'}
          onClick={() => void run()}
        >
          {t(retry ? 'mobile.settings.backup.retry' : 'mobile.settings.backup.create')}
        </Button>
      </div>
    </section>
  );
}
