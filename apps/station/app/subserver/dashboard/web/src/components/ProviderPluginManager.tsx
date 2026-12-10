import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Popconfirm, Progress, Spin, Tag, Tooltip, Upload } from 'antd';
import { RefreshCw, UploadCloud, Power, RotateCw, Trash2, KeyRound } from 'lucide-react';
import {
  providerPluginsApi,
  ProviderPluginErrorCategory,
  ProviderPluginStatus,
  type ProviderPluginGroup,
  type ProviderPluginInstallJob,
  type ProviderPluginVersionInfo,
} from '../api/providerPlugins';
import { t } from '../i18n';
import ProviderPluginEnrollment, {
  EnrollmentReasonText,
  EnrollmentStateTags,
} from './ProviderPluginEnrollment';
import './ProviderPluginManager.css';

const STATUS_COLOR: Partial<Record<ProviderPluginStatus, string>> = {
  [ProviderPluginStatus.Staged]: 'default',
  [ProviderPluginStatus.Probing]: 'processing',
  [ProviderPluginStatus.Active]: 'success',
  [ProviderPluginStatus.Degraded]: 'warning',
  [ProviderPluginStatus.Disabled]: 'default',
  [ProviderPluginStatus.Failed]: 'error',
};

// Legacy convergence count only covers live generations per design §8.1.
const LIVE_STATUSES = new Set<ProviderPluginStatus>([
  ProviderPluginStatus.Probing,
  ProviderPluginStatus.Active,
  ProviderPluginStatus.Degraded,
]);

function errorCategoryLabel(category: ProviderPluginErrorCategory | string): string {
  if (!category || category === ProviderPluginErrorCategory.None) return '';
  return t(`ai.plugins.error.${category}`);
}

function VersionRow({
  group,
  version,
  busyId,
  onAction,
}: {
  group: ProviderPluginGroup;
  version: ProviderPluginVersionInfo;
  busyId: string | null;
  onAction: (action: 'activate' | 'restart' | 'uninstall', group: ProviderPluginGroup, version: ProviderPluginVersionInfo) => void;
}) {
  const [enrollmentOpen, setEnrollmentOpen] = useState(false);
  const isActive = version.status === ProviderPluginStatus.Active || version.status === ProviderPluginStatus.Degraded;
  const actionKey = `${group.plugin_id}@${version.version}`;
  const isEnrollmentError = version.last_error === ProviderPluginErrorCategory.Enrollment;
  return (
    <div className="ppl-version-block">
      <div className="ppl-version-row">
        <div className="ppl-version-main">
          <div className="ppl-version-title">
            <span className="ppl-version-id">{version.version}</span>
            <Tag color={STATUS_COLOR[version.status] ?? 'default'}>{t(`ai.plugins.status.${version.status}`)}</Tag>
            <Tag>{t(`ai.plugins.kind.${version.kind}`)}</Tag>
            <EnrollmentStateTags version={version} />
            {version.restart_count > 0 && (
              <Tooltip title={t('ai.plugins.restartCountTitle')}>
                <Tag color="orange">{t('ai.plugins.restartCount', { count: version.restart_count })}</Tag>
              </Tooltip>
            )}
          </div>
          <div className="ppl-meta">
            <span>{version.name || group.plugin_id}</span>
            {version.capabilities?.length > 0 && (
              <span className="ppl-tags">
                {version.capabilities.map((c) => <Tag key={c} className="ppl-cap">{c}</Tag>)}
              </span>
            )}
            {isEnrollmentError ? (
              <EnrollmentReasonText reason={version.last_error_reason} />
            ) : version.last_error !== ProviderPluginErrorCategory.None && (
              <span className="ppl-error">{errorCategoryLabel(version.last_error)}</span>
            )}
          </div>
        </div>
        <div className="ppl-version-actions">
          <Button size="small" type="link" icon={<KeyRound size={13} />}
            aria-expanded={enrollmentOpen}
            onClick={() => setEnrollmentOpen((open) => !open)}>
            {t('providerPlugin.enrollment.toggle')}
          </Button>
          {!isActive && (
            <Button size="small" type="link" loading={busyId === actionKey}
              onClick={() => onAction('activate', group, version)}>
              {t('ai.plugins.activate')}
            </Button>
          )}
          {isActive && (
            <Button size="small" type="link" icon={<RotateCw size={13} />} loading={busyId === actionKey}
              onClick={() => onAction('restart', group, version)}>
              {t('ai.plugins.restart')}
            </Button>
          )}
          <Popconfirm
            title={t('ai.plugins.uninstallConfirm', { id: group.plugin_id, version: version.version })}
            okText={t('ai.plugins.uninstall')}
            cancelText={t('cancel')}
            okButtonProps={{ danger: true }}
            onConfirm={() => onAction('uninstall', group, version)}
          >
            <Button size="small" type="link" danger icon={<Trash2 size={13} />} loading={busyId === actionKey}>
              {t('ai.plugins.uninstall')}
            </Button>
          </Popconfirm>
        </div>
      </div>
      {enrollmentOpen && (
        <ProviderPluginEnrollment pluginId={group.plugin_id} version={version.version} />
      )}
    </div>
  );
}

export default function ProviderPluginManager() {
  const [groups, setGroups] = useState<ProviderPluginGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<ProviderPluginInstallJob | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      setGroups(await providerPluginsApi.list());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll the active install job until it reaches a terminal phase.
  useEffect(() => {
    if (!job) return;
    const terminal = job.phase === 'done' || job.phase === 'failed' || job.phase === 'staged';
    if (terminal) {
      if (job.phase === 'done' || job.phase === 'staged') void load(true);
      return;
    }
    pollRef.current = window.setInterval(() => {
      providerPluginsApi.job(job.job_id).then((next) => setJob(next)).catch(() => undefined);
    }, 1000);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [job, load]);

  // Light refresh while any plugin is degraded/restarting.
  useEffect(() => {
    const hasDegraded = groups.some((g) => g.versions.some((v) => v.status === ProviderPluginStatus.Degraded || v.status === ProviderPluginStatus.Probing));
    if (!hasDegraded) return;
    const timer = window.setInterval(() => void load(true), 4000);
    return () => window.clearInterval(timer);
  }, [groups, load]);

  const doUpload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const jobId = await providerPluginsApi.upload(file, true);
      setJob({ job_id: jobId, phase: 'received', progress_percent: 0, plugin_id: '', version: '', error: ProviderPluginErrorCategory.None, error_message: '' });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
    return false;
  };

  const onAction = async (
    action: 'activate' | 'restart' | 'uninstall',
    group: ProviderPluginGroup,
    version: ProviderPluginVersionInfo,
  ) => {
    const key = `${group.plugin_id}@${version.version}`;
    setBusyId(key);
    setError(null);
    try {
      if (action === 'activate') await providerPluginsApi.activate(group.plugin_id, version.version);
      if (action === 'restart') await providerPluginsApi.restart(group.plugin_id, version.version);
      if (action === 'uninstall') await providerPluginsApi.uninstall(group.plugin_id, version.version, false);
      await load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const onDeactivate = async (group: ProviderPluginGroup) => {
    setBusyId(`${group.plugin_id}:deactivate`);
    try {
      await providerPluginsApi.deactivate(group.plugin_id);
      await load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const jobFailed = job?.phase === 'failed';
  const jobDone = job?.phase === 'done' || job?.phase === 'staged';
  const liveLegacyCount = groups.reduce(
    (count, group) => count + group.versions.filter(
      (version) => version.enrollment_required === false && LIVE_STATUSES.has(version.status),
    ).length,
    0,
  );

  return (
    <Card className="ppl-card" size="small" title={t('ai.plugins.title')}
      extra={
        <Button size="small" icon={<RefreshCw size={13} />} onClick={() => void load()} loading={loading}>
          {t('refresh')}
        </Button>
      }>
      <p className="ppl-hint">{t('ai.plugins.hint')}</p>
      {liveLegacyCount > 0 && (
        <Alert className="ppl-alert" type="warning" showIcon
          message={t('providerPlugin.enrollment.legacyCount', { count: liveLegacyCount })} />
      )}
      {error && <Alert className="ppl-alert" type="error" showIcon message={error} />}
      {job && !jobDone && (
        <div className="ppl-job">
          <div className="ppl-job-head">
            <Spin size="small" />
            <span>{t(`ai.plugins.phase.${job.phase}`, { defaultValue: job.phase })}</span>
            {job.plugin_id && <span className="ppl-job-id">{job.plugin_id}@{job.version}</span>}
          </div>
          <Progress percent={job.progress_percent || 10} size="small" status="active" />
        </div>
      )}
      {jobFailed && job && (
        <Alert className="ppl-alert" type="error" showIcon
          message={t('ai.plugins.installFailed')}
          description={job.error_message || errorCategoryLabel(job.error)}
          closable onClose={() => setJob(null)} />
      )}
      {jobDone && job && (
        <Alert className="ppl-alert" type="success" showIcon
          message={t('ai.plugins.installDone')} closable onClose={() => setJob(null)} />
      )}

      <div className="ppl-upload-row">
        <Upload accept=".zip,application/zip" maxCount={1} showUploadList={false} beforeUpload={doUpload} disabled={uploading}>
          <Button type="primary" icon={<UploadCloud size={15} />} loading={uploading}>
            {t('ai.plugins.upload')}
          </Button>
        </Upload>
        <span className="ppl-upload-note">{t('ai.plugins.uploadNote')}</span>
      </div>

      {loading && groups.length === 0 ? (
        <div className="ppl-loading"><Spin /></div>
      ) : groups.length === 0 ? (
        <div className="ppl-empty">{t('ai.plugins.empty')}</div>
      ) : (
        <div className="ppl-groups">
          {groups.map((group) => (
            <div key={group.plugin_id} className="ppl-group">
              <div className="ppl-group-head">
                <span className="ppl-group-id">{group.plugin_id}</span>
                {group.active_version && <Tag color="success">{t('ai.plugins.activeVersion', { version: group.active_version })}</Tag>}
                <Button size="small" icon={<Power size={13} />}
                  loading={busyId === `${group.plugin_id}:deactivate`}
                  onClick={() => void onDeactivate(group)}>
                  {t('ai.plugins.deactivate')}
                </Button>
              </div>
              {group.versions.map((v) => (
                <VersionRow key={`${v.plugin_id}@${v.version}`} group={group} version={v} busyId={busyId} onAction={onAction} />
              ))}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
