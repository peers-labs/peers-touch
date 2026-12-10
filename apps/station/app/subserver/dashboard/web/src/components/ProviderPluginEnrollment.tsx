import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Input, Modal, Popconfirm, Spin, Tag, Tooltip } from 'antd';
import { Check, Copy, KeyRound, RefreshCw, RotateCw, Trash2 } from 'lucide-react';
import {
  enrollmentReasonKey,
  isEnrollmentConflict,
  ProviderPluginEnrollmentState,
  type ProviderPluginEnrollmentTokenInfo,
  type ProviderPluginVersionInfo,
} from '@peers-touch/ui-composite/ai-provider-settings';
import { providerPluginsApi } from '../api/providerPlugins';
import { t } from '../i18n';
import { formatTime } from '../utils/format';
import './ProviderPluginManager.css';

const STATE_COLOR: Partial<Record<ProviderPluginEnrollmentState, string>> = {
  [ProviderPluginEnrollmentState.Legacy]: 'default',
  [ProviderPluginEnrollmentState.Pending]: 'processing',
  [ProviderPluginEnrollmentState.Enrolled]: 'success',
  [ProviderPluginEnrollmentState.Revoked]: 'error',
};

const TOKEN_STATUS_COLOR: Record<string, string> = {
  active: 'success',
  rotated: 'warning',
  revoked: 'default',
};

// Protojson emits int64 fields as decimal strings. The *_unix fields are
// seconds; accept both seconds and milliseconds defensively.
function unixToDate(value: number | string | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return new Date(numeric > 1e12 ? numeric : numeric * 1000);
}

function formatUnix(value: number | string | null | undefined): string {
  const date = unixToDate(value);
  return date ? formatTime(date) : t('providerPlugin.enrollment.notSet');
}

function isGraceExpired(token: ProviderPluginEnrollmentTokenInfo): boolean {
  if (token.status !== 'rotated') return false;
  const grace = unixToDate(token.grace_until_unix);
  return grace !== null && grace.getTime() < Date.now();
}

function errorMessage(error: unknown, fallbackKey: string): string {
  const response = (error as { response?: { data?: { message?: string; error?: string } } } | null)
    ?.response;
  return response?.data?.message || response?.data?.error || t(fallbackKey);
}

// Version-row badges: the derived enrollment state plus the explicit
// enrollment_required mode tag. Legacy is driven by enrollment_required===false
// per design §5.4/§8.1, even if the state enum is missing on an older server.
export function EnrollmentStateTags({ version }: { version: ProviderPluginVersionInfo }) {
  const state = version.enrollment_state;
  return (
    <>
      {state && state !== ProviderPluginEnrollmentState.Unspecified && (
        <Tag color={STATE_COLOR[state] ?? 'default'}>
          {t(`providerPlugin.enrollment.state.${state}`)}
        </Tag>
      )}
      {version.enrollment_required === false && (
        <Tooltip title={t('providerPlugin.enrollment.legacyHint')}>
          <Tag className="ppe-legacy-tag">{t('providerPlugin.enrollment.badgeLegacy')}</Tag>
        </Tooltip>
      )}
      {version.enrollment_required === true && (
        <Tag color="blue">{t('providerPlugin.enrollment.badgeRequired')}</Tag>
      )}
    </>
  );
}

// Actionable copy for the bounded last_error_reason kind. Never renders the
// raw reason string, token material, hashes or plugin stderr.
export function EnrollmentReasonText({ reason }: { reason?: string | null }) {
  if (!reason) return null;
  return <span className="ppl-error">{t(enrollmentReasonKey(reason))}</span>;
}

interface RevealState {
  plaintext: string;
  mode: 'issue' | 'rotate';
}

export interface ProviderPluginEnrollmentProps {
  pluginId: string;
  version: string;
  // Explicit unambiguous generation locator when the caller knows it.
  installationId?: string;
}

export default function ProviderPluginEnrollment({
  pluginId,
  version,
  installationId,
}: ProviderPluginEnrollmentProps) {
  const [tokens, setTokens] = useState<ProviderPluginEnrollmentTokenInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reveal, setReveal] = useState<RevealState | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const locator = installationId
    ? { installation_id: installationId }
    : { plugin_id: pluginId, version };

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setListError(null);
      try {
        const next = await providerPluginsApi.enrollmentList({
          ...locator,
          include_rotated: true,
        });
        setTokens(next);
      } catch (error) {
        setListError(errorMessage(error, 'providerPlugin.enrollment.loadFailed'));
      } finally {
        setLoading(false);
      }
      // locator is derived from props only; stable per mounted generation.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [pluginId, version, installationId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const hasActive = tokens.some((token) => token.status === 'active');
  const generationInstallationId = installationId || tokens.find((token) => token.installation_id)?.installation_id;
  const targetLabel = `${pluginId}@${version}`;

  const closeReveal = useCallback(() => {
    // Drop the plaintext from component memory as soon as the dialog closes.
    setReveal(null);
    setCopied(false);
    setCopyFailed(false);
  }, []);

  const runIssue = async () => {
    setBusy('issue');
    setActionError(null);
    setConflict(false);
    try {
      const result = await providerPluginsApi.enrollmentIssue(locator);
      setReveal({ plaintext: result.plaintext_token, mode: 'issue' });
      setCopied(false);
      setCopyFailed(false);
      await load(true);
    } catch (error) {
      if (isEnrollmentConflict(error)) {
        setConflict(true);
      } else {
        setActionError(errorMessage(error, 'providerPlugin.enrollment.actionFailed'));
      }
    } finally {
      setBusy(null);
    }
  };

  const runRotate = async () => {
    setBusy('rotate');
    setActionError(null);
    setConflict(false);
    try {
      const result = await providerPluginsApi.enrollmentRotate(locator);
      setReveal({ plaintext: result.plaintext_token, mode: 'rotate' });
      setCopied(false);
      setCopyFailed(false);
      await load(true);
    } catch (error) {
      setActionError(errorMessage(error, 'providerPlugin.enrollment.actionFailed'));
    } finally {
      setBusy(null);
    }
  };

  const runRevokeToken = async (tokenId: string) => {
    setBusy(`revoke:${tokenId}`);
    setActionError(null);
    try {
      await providerPluginsApi.enrollmentRevoke({ token_id: tokenId });
      await load(true);
    } catch (error) {
      setActionError(errorMessage(error, 'providerPlugin.enrollment.actionFailed'));
    } finally {
      setBusy(null);
    }
  };

  const runRevokeGeneration = async () => {
    if (!generationInstallationId) return;
    setBusy('revoke-generation');
    setActionError(null);
    try {
      await providerPluginsApi.enrollmentRevoke({ installation_id: generationInstallationId });
      await load(true);
    } catch (error) {
      setActionError(errorMessage(error, 'providerPlugin.enrollment.actionFailed'));
    } finally {
      setBusy(null);
    }
  };

  const copyPlaintext = async () => {
    if (!reveal) return;
    let succeeded = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(reveal.plaintext);
        succeeded = true;
      }
    } catch {
      succeeded = false;
    }
    if (!succeeded) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = reveal.plaintext;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        succeeded = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        succeeded = false;
      }
    }
    setCopied(succeeded);
    setCopyFailed(!succeeded);
  };

  return (
    <div className="ppe-panel" data-testid="provider-plugin-enrollment">
      <div className="ppe-head">
        <span className="ppe-title">
          <KeyRound size={14} />
          {t('providerPlugin.enrollment.title')}
        </span>
        <span className="ppe-locator">{targetLabel}</span>
        <span className="ppe-head-actions">
          <Tooltip title={hasActive ? t('providerPlugin.enrollment.issueDisabledActive') : ''}>
            <span className="ppe-disabled-wrap">
              <Button size="small" icon={<KeyRound size={13} />} loading={busy === 'issue'}
                disabled={hasActive || busy !== null}
                onClick={() => void runIssue()}>
                {t('providerPlugin.enrollment.issue')}
              </Button>
            </span>
          </Tooltip>
          <Button size="small" icon={<RotateCw size={13} />} loading={busy === 'rotate'}
            disabled={busy !== null}
            onClick={() => void runRotate()}>
            {t('providerPlugin.enrollment.rotate')}
          </Button>
          <Popconfirm
            title={t('providerPlugin.enrollment.revokeAllConfirm', { target: targetLabel })}
            okText={t('providerPlugin.enrollment.revoke')}
            cancelText={t('cancel')}
            okButtonProps={{ danger: true, loading: busy === 'revoke-generation' }}
            disabled={!generationInstallationId}
            onConfirm={() => void runRevokeGeneration()}
          >
            <Button size="small" danger icon={<Trash2 size={13} />}
              loading={busy === 'revoke-generation'}
              disabled={!generationInstallationId || busy !== null}>
              {t('providerPlugin.enrollment.revokeAll')}
            </Button>
          </Popconfirm>
          <Button size="small" icon={<RefreshCw size={13} />}
            loading={loading} onClick={() => void load()}>
            {t('providerPlugin.enrollment.refresh')}
          </Button>
        </span>
      </div>

      <p className="ppe-hint">{t('providerPlugin.enrollment.hint')}</p>

      {listError && <Alert className="ppl-alert" type="error" showIcon message={listError} />}
      {actionError && <Alert className="ppl-alert" type="error" showIcon message={actionError} />}
      {conflict && (
        <Alert className="ppl-alert" type="warning" showIcon
          message={t('providerPlugin.enrollment.issueConflict')}
          action={
            <Button size="small" type="primary" icon={<RotateCw size={13} />}
              loading={busy === 'rotate'} onClick={() => void runRotate()}>
              {t('providerPlugin.enrollment.rotateInstead')}
            </Button>
          } />
      )}

      {loading && tokens.length === 0 ? (
        <div className="ppl-loading"><Spin size="small" /></div>
      ) : tokens.length === 0 ? (
        <div className="ppe-empty">{t('providerPlugin.enrollment.empty')}</div>
      ) : (
        <div className="ppe-tokens">
          {tokens.map((token) => {
            const graceExpired = isGraceExpired(token);
            return (
              <div className="ppe-token-row" key={token.token_id} data-token-id={token.token_id}>
                <div className="ppe-token-main">
                  <div className="ppe-token-title">
                    <span className="ppe-token-prefix">{token.token_prefix || token.token_id}</span>
                    <Tag color={TOKEN_STATUS_COLOR[token.status] ?? 'default'}>
                      {t(`providerPlugin.enrollment.tokenStatus.${token.status}`)}
                    </Tag>
                    {graceExpired && <Tag color="default">{t('providerPlugin.enrollment.expired')}</Tag>}
                  </div>
                  <div className="ppe-token-meta">
                    <span>{t('providerPlugin.enrollment.columns.created')}: {formatUnix(token.created_at_unix)}</span>
                    <span>{t('providerPlugin.enrollment.columns.lastUsed')}: {token.last_used_at_unix && Number(token.last_used_at_unix) > 0 ? formatUnix(token.last_used_at_unix) : t('providerPlugin.enrollment.neverUsed')}</span>
                    <span>{t('providerPlugin.enrollment.columns.graceUntil')}: {formatUnix(token.grace_until_unix)}</span>
                    <span>{t('providerPlugin.enrollment.columns.revokedAt')}: {formatUnix(token.revoked_at_unix)}</span>
                  </div>
                </div>
                <div className="ppe-token-actions">
                  <Popconfirm
                    title={t('providerPlugin.enrollment.revokeTokenConfirm', { id: token.token_id })}
                    okText={t('providerPlugin.enrollment.revoke')}
                    cancelText={t('cancel')}
                    okButtonProps={{ danger: true, loading: busy === `revoke:${token.token_id}` }}
                    onConfirm={() => void runRevokeToken(token.token_id)}
                  >
                    <Button size="small" type="link" danger icon={<Trash2 size={13} />}
                      loading={busy === `revoke:${token.token_id}`}>
                      {t('providerPlugin.enrollment.revoke')}
                    </Button>
                  </Popconfirm>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={reveal !== null}
        title={t('providerPlugin.enrollment.revealTitle')}
        onCancel={closeReveal}
        mask={{ closable: false }}
        destroyOnHidden
        width={620}
        footer={
          <span className="ppe-reveal-footer">
            <Button onClick={closeReveal}>{t('providerPlugin.enrollment.close')}</Button>
            <Button type="primary" icon={copied ? <Check size={14} /> : <Copy size={14} />}
              onClick={() => void copyPlaintext()}>
              {copied ? t('providerPlugin.enrollment.copied') : t('providerPlugin.enrollment.copy')}
            </Button>
          </span>
        }
      >
        <Alert className="ppe-reveal-warning" type="warning" showIcon
          message={t('providerPlugin.enrollment.revealWarning')} />
        {reveal?.mode === 'rotate' && (
          <Alert className="ppe-reveal-warning" type="info" showIcon
            message={t('providerPlugin.enrollment.revealRotateNote')} />
        )}
        <Input readOnly value={reveal?.plaintext ?? ''} className="ppe-plaintext"
          aria-label={t('providerPlugin.enrollment.revealTitle')} />
        {copyFailed && (
          <Alert className="ppe-reveal-warning" type="error" showIcon
            message={t('providerPlugin.enrollment.copyFailed')} />
        )}
      </Modal>
    </div>
  );
}
