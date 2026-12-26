import { useCallback, useEffect, useState } from 'react';
import { Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Flex } from '@peers-touch/ui';
import { api } from '../../services/desktop_api';
import type { AgentToolGrantInfo } from '../../gen/proto/domain/agent/agent_config_pb';
import { log } from '../../utils/logger';
import { confirmRequest, notifyError, notifySuccess } from '../../ui/feedback';

export interface RememberedGrantsModalProps {
  open: boolean;
  onClose: () => void;
  /** When omitted the modal lists every grant on the current device. */
  conversationId?: string;
}

const SCOPE_LABEL_KEY: Record<string, string> = {
  SESSION: 'chat.input.workspace.grants.scopeSession',
  WORKSPACE: 'chat.input.workspace.grants.scopeWorkspace',
};

function unixSecondsToDate(value: bigint): Date | null {
  if (value <= 0n) return null;
  return new Date(Number(value) * 1000);
}

export function RememberedGrantsModal({
  open,
  onClose,
  conversationId,
}: RememberedGrantsModalProps) {
  const { t, i18n } = useTranslation(['chat', 'common']);
  const language = i18n?.language;
  const [grants, setGrants] = useState<AgentToolGrantInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const items = await api.listToolGrants({
        conversationId,
        activeOnly: true,
      });
      setGrants(items);
    } catch (error) {
      log.warn('workspace', 'load remembered grants failed', { error: String(error) });
      setLoadFailed(true);
      setGrants([]);
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [open, load]);

  const formatTime = useCallback((value: bigint) => {
    const date = unixSecondsToDate(value);
    if (!date) return t('chat.input.workspace.grants.unknownTime');
    try {
      return date.toLocaleString(language, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return date.toISOString();
    }
  }, [language, t]);

  const revokeOne = useCallback(async (grant: AgentToolGrantInfo) => {
    setRevokingId(grant.id);
    try {
      await api.revokeToolGrant(grant.id);
      setGrants((current) => current.filter((item) => item.id !== grant.id));
      notifySuccess(t('chat.input.workspace.grants.revoked'));
    } catch (error) {
      log.warn('workspace', 'revoke tool grant failed', { error: String(error) });
      notifyError(t('chat.input.workspace.grants.revokeFailed'));
    } finally {
      setRevokingId(null);
    }
  }, [t]);

  // No bulk backend exists: revoke all by looping the single-grant endpoint.
  const revokeAll = useCallback(async () => {
    if (grants.length === 0) return;
    const confirmed = await confirmRequest({
      title: t('chat.input.workspace.grants.revokeAllConfirmTitle'),
      description: t('chat.input.workspace.grants.revokeAllConfirmBody', { count: grants.length }),
      confirmLabel: t('chat.input.workspace.grants.revokeAll'),
      cancelLabel: t('common:common.action.cancel'),
      tone: 'danger',
    });
    if (!confirmed) return;
    setRevokingAll(true);
    const remaining = [...grants];
    const failures: AgentToolGrantInfo[] = [];
    for (const grant of remaining) {
      try {
        await api.revokeToolGrant(grant.id);
      } catch (error) {
        log.warn('workspace', 'bulk revoke failed', { error: String(error) });
        failures.push(grant);
      }
    }
    setGrants(failures);
    setRevokingAll(false);
    if (failures.length === 0) {
      notifySuccess(t('chat.input.workspace.grants.revokedAll'));
    } else {
      notifyError(t('chat.input.workspace.grants.revokeSomeFailed', { count: failures.length }));
    }
  }, [grants, t]);

  return (
    <Dialog
      open={open}
      title={(
        <Flex direction="row" align="center" gap={8}>
          <ShieldCheck size={16} />
          <span>{t('chat.input.workspace.grants.title')}</span>
        </Flex>
      )}
      onDismiss={onClose}
      width={520}
      data-pt-remembered-grants-modal
      footer={(
        <Flex direction="row" align="center" justify="space-between" gap={8}>
          <Button
            actionId="grants.revoke-all"
            tone="danger"
            emphasis="secondary"
            leading={<Trash2 size={14} />}
            availability={grants.length === 0 || loading || revokingAll
              ? { kind: 'disabled', reason: t('chat.input.workspace.grants.revokeAll') }
              : undefined}
            execution={revokingAll ? 'pending' : 'idle'}
            data-pt-grant-revoke-all
            onActivate={() => void revokeAll()}
          >
            {t('chat.input.workspace.grants.revokeAll')}
          </Button>
          <Button actionId="grants.close" emphasis="secondary" onActivate={onClose}>
            {t('chat.input.workspace.grants.close')}
          </Button>
        </Flex>
      )}
    >
      <p
        style={{
          margin: '0 0 12px',
          fontSize: 12,
          lineHeight: 1.5,
          color: 'var(--pt-secondary)',
        }}
      >
        {t('chat.input.workspace.grants.privacyNote')}
      </p>

      {loading ? (
        <Flex direction="row" align="center" justify="center" gap={8} style={{ padding: '28px 0' }}>
          <Loader2 size={16} className="spin" />
          <span style={{ fontSize: 13, color: 'var(--pt-secondary)' }}>
            {t('chat.input.workspace.grants.loading')}
          </span>
        </Flex>
      ) : loadFailed ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
            padding: '24px 0',
          }}
        >
          <span style={{ fontSize: 13, color: 'var(--pt-danger)' }}>
            {t('chat.input.workspace.grants.loadFailed')}
          </span>
          <Button actionId="grants.retry" emphasis="secondary" density="compact" onActivate={() => void load()}>
            {t('chat.input.workspace.grants.retry')}
          </Button>
        </div>
      ) : grants.length === 0 ? (
        <div
          style={{
            padding: '24px 0',
            textAlign: 'center',
            fontSize: 13,
            color: 'var(--pt-muted)',
          }}
          data-pt-grants-empty
        >
          {t('chat.input.workspace.grants.empty')}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-pt-grant-list>
          {grants.map((grant) => {
            const scopeKey = SCOPE_LABEL_KEY[grant.scope]
              ?? 'chat.input.workspace.grants.scopeUnknown';
            const expiry = unixSecondsToDate(grant.expiresAtUnix);
            return (
              <div
                key={grant.id}
                data-pt-grant-row={grant.id}
                style={{
                  border: '1px solid var(--pt-border)',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: 'var(--pt-subtle)',
                }}
              >
                <Flex direction="row" align="center" justify="space-between" gap={8}>
                  <Flex direction="row" align="center" gap={6} style={{ minWidth: 0 }}>
                    <span
                      style={{
                        flexShrink: 0,
                        fontSize: 11,
                        fontWeight: 600,
                        color: 'var(--pt-primary)',
                        background: 'var(--pt-primarySubtle)',
                        borderRadius: 6,
                        padding: '1px 7px',
                      }}
                    >
                      {t(scopeKey)}
                    </span>
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={grant.capability}
                    >
                      {grant.capability || t('chat.input.workspace.grants.unknownCapability')}
                    </span>
                  </Flex>
                  <Button
                    actionId={`grant.revoke.${grant.id}`}
                    tone="danger"
                    emphasis="quiet"
                    density="compact"
                    leading={<Trash2 size={13} />}
                    execution={revokingId === grant.id ? 'pending' : 'idle'}
                    data-pt-grant-revoke={grant.id}
                    onActivate={() => void revokeOne(grant)}
                  >
                    {t('chat.input.workspace.grants.revoke')}
                  </Button>
                </Flex>
                <Flex direction="row" gap={12} style={{ marginTop: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11, color: 'var(--pt-muted)' }}>
                    {t('chat.input.workspace.grants.resourceLabel')}:
                    <code style={{ marginLeft: 4 }}>{grant.resourceLabel || '—'}</code>
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--pt-muted)' }}>
                    {t('chat.input.workspace.grants.createdAt')}: {formatTime(grant.createdAtUnix)}
                  </span>
                  {expiry && (
                    <span style={{ fontSize: 11, color: 'var(--pt-muted)' }}>
                      {t('chat.input.workspace.grants.expiresAt')}: {formatTime(grant.expiresAtUnix)}
                    </span>
                  )}
                </Flex>
              </div>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}
