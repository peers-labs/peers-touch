import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Text } from '@peers-touch/ui';

import { useMobileI18n } from '../../app/mobileI18n';
import type { MobileAuthSession } from '../../features/auth/mobileAuthIdentity';
import {
  messagingBackupStatus,
  messagingCreateOrRetryBackup,
  type MessagingBackupStatus,
} from '../../services/mobileCommands';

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

  useEffect(() => {
    const owner = ++generation.current;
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
    return () => { generation.current += 1; };
  }, [input]);

  const retry = status === 'pending_confirmation' || status === 'pending_keys';
  const run = async () => {
    if (busy || status === null) return;
    const owner = generation.current;
    setBusy(true);
    setFailure(null);
    try {
      const result = await messagingCreateOrRetryBackup(input, retry);
      if (owner === generation.current) setStatus(result.state);
    } catch (error) {
      if (owner === generation.current) setFailure(errorKey(error));
    } finally {
      if (owner === generation.current) setBusy(false);
    }
  };

  return (
    <section className="settings-section" data-product-surface="settings.recovery-backup">
      <h2 className="settings-section-title">{t('mobile.settings.backup.title')}</h2>
      <div className="settings-section-body">
        <div role="status">
          <Text tone="secondary">{t(failure ?? (busy
            ? 'mobile.settings.backup.working'
            : status === null ? 'mobile.settings.backup.checking' : statusKeys[status]))}</Text>
        </div>
        <Button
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
