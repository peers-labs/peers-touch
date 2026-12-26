import { useState } from 'react';
import { Alert, Button, Card, ConfirmAction, FilePickButton, LoadingLine, Progress, Spin, Tag, Tooltip, UIProvider } from '@peers-touch/ui';
import {
  ProviderPluginEnrollmentState, ProviderPluginErrorCategory, ProviderPluginStatus,
  enrollmentReasonKey,
  type ProviderPluginEnrollmentAccessory, type ProviderPluginGroup,
  type ProviderPluginManagerActions, type ProviderPluginManagerState,
  type ProviderPluginVersionInfo,
} from './provider-plugin.types';
import './provider-plugin.css';

type Translate = (key: string, values?: Record<string, string | number>) => string;
type SurfaceTheme = 'light' | 'dark' | 'system';

const STATUS_TONE = {
  [ProviderPluginStatus.Staged]: 'neutral',
  [ProviderPluginStatus.Probing]: 'info',
  [ProviderPluginStatus.Active]: 'success',
  [ProviderPluginStatus.Degraded]: 'warning',
  [ProviderPluginStatus.Disabled]: 'neutral',
  [ProviderPluginStatus.Failed]: 'danger',
} as const;

const ENROLLMENT_STATE_TONE = {
  [ProviderPluginEnrollmentState.Legacy]: 'neutral',
  [ProviderPluginEnrollmentState.Pending]: 'info',
  [ProviderPluginEnrollmentState.Enrolled]: 'success',
  [ProviderPluginEnrollmentState.Revoked]: 'danger',
} as const;

// Legacy convergence count only covers live generations per design §8.1.
const LIVE_STATUSES = new Set<ProviderPluginStatus>([
  ProviderPluginStatus.Probing,
  ProviderPluginStatus.Active,
  ProviderPluginStatus.Degraded,
]);

function liveLegacyGenerationCount(groups: ProviderPluginGroup[]): number {
  return groups.reduce(
    (count, group) => count + group.versions.filter(version =>
      version.enrollment_required === false && LIVE_STATUSES.has(version.status)).length,
    0,
  );
}

function categoryLabel(category: string, t: Translate): string {
  if (!category || category === ProviderPluginErrorCategory.None) return '';
  return t(`ai.plugins.error.${category}`);
}

// Version-row badges: the derived enrollment state plus the explicit
// enrollment_required mode tag. Legacy is driven by enrollment_required===false
// per design §5.4/§8.1, even if the state enum is missing on an older server.
function EnrollmentStateTags({ version, t }: { version: ProviderPluginVersionInfo; t: Translate }) {
  const state = version.enrollment_state;
  return <>
    {state && state !== ProviderPluginEnrollmentState.Unspecified && (
      <Tag tone={ENROLLMENT_STATE_TONE[state] ?? 'neutral'}>
        {t(`providerPlugin.enrollment.state.${state}`)}
      </Tag>
    )}
    {version.enrollment_required === false && (
      <Tooltip label={t('providerPlugin.enrollment.legacyHint')}>
        <Tag tone="warning" className="ptc-provider-plugins-legacy-tag">
          {t('providerPlugin.enrollment.badgeLegacy')}
        </Tag>
      </Tooltip>
    )}
    {version.enrollment_required === true && (
      <Tag tone="info">{t('providerPlugin.enrollment.badgeRequired')}</Tag>
    )}
  </>;
}

// Actionable copy for the bounded last_error_reason kind. Never renders the
// raw reason string, token material, hashes or plugin stderr.
function VersionError({ version, t }: { version: ProviderPluginVersionInfo; t: Translate }) {
  if (version.last_error === ProviderPluginErrorCategory.Enrollment) {
    if (!version.last_error_reason) return null;
    return <span className="ptc-provider-plugins-error">{t(enrollmentReasonKey(version.last_error_reason))}</span>;
  }
  const label = categoryLabel(version.last_error, t);
  return label ? <span className="ptc-provider-plugins-error">{label}</span> : null;
}

interface VersionRowProps {
  group: ProviderPluginGroup;
  version: ProviderPluginVersionInfo;
  busyId: string | null;
  actions: ProviderPluginManagerActions;
  t: Translate;
  EnrollmentPanel?: ProviderPluginEnrollmentAccessory;
}

function VersionRow({ group, version, busyId, actions, t, EnrollmentPanel }: VersionRowProps) {
  const [enrollmentOpen, setEnrollmentOpen] = useState(false);
  const key = `${group.plugin_id}@${version.version}`;
  const active = version.status === ProviderPluginStatus.Active || version.status === ProviderPluginStatus.Degraded;
  return <div className="ptc-provider-plugins-version-block">
    <div className="ptc-provider-plugins-version">
      <div className="ptc-provider-plugins-version-main">
        <div className="ptc-provider-plugins-tags">
          <strong className="ptc-provider-plugins-id">{version.version}</strong>
          <Tag tone={STATUS_TONE[version.status as keyof typeof STATUS_TONE] ?? 'neutral'}>
            {t(`ai.plugins.status.${version.status}`)}
          </Tag>
          <Tag>{t(`ai.plugins.kind.${version.kind}`)}</Tag>
          <EnrollmentStateTags version={version} t={t} />
          {version.restart_count > 0 && (
            <Tooltip label={t('ai.plugins.restartCountTitle')}>
              <Tag tone="warning">{t('ai.plugins.restartCount', { count: version.restart_count })}</Tag>
            </Tooltip>
          )}
        </div>
        <div className="ptc-provider-plugins-meta">
          <span>{version.name || group.plugin_id}</span>
          {version.capabilities?.map(capability => <Tag key={capability}>{capability}</Tag>)}
          <VersionError version={version} t={t} />
        </div>
      </div>
      <div className="ptc-provider-plugins-actions">
        {EnrollmentPanel && (
          <Button actionId={`ai.plugins.enrollment.toggle.${key}`} density="compact" emphasis="quiet"
            aria-expanded={enrollmentOpen}
            onActivate={() => setEnrollmentOpen(open => !open)}>
            {t('providerPlugin.enrollment.toggle')}
          </Button>
        )}
        <Button actionId={`ai.plugins.${active ? 'restart' : 'activate'}.${key}`} density="compact" emphasis="quiet"
          availability={busyId ? { kind: 'disabled' as const, reason: t('ai.pending') } : undefined}
          execution={busyId === key ? 'pending' : 'idle'}
          executionLabel={t('ai.pending')}
          onActivate={() => void actions.act(active ? 'restart' : 'activate', group, version)}>
          {t(active ? 'ai.plugins.restart' : 'ai.plugins.activate')}
        </Button>
        <ConfirmAction actionId={`ai.plugins.uninstall.confirm.${key}`}
          title={t('ai.plugins.uninstallConfirm', { id: group.plugin_id, version: version.version })}
          confirmLabel={t('ai.plugins.uninstall')} cancelLabel={t('cancel')} closeLabel={t('cancel')}
          onConfirm={() => actions.act('uninstall', group, version)}>
          <Button actionId={`ai.plugins.uninstall.${key}`} density="compact" emphasis="quiet" tone="danger"
            availability={busyId ? { kind: 'disabled' as const, reason: t('ai.pending') } : undefined}
            execution={busyId === key ? 'pending' : 'idle'}
            executionLabel={t('ai.pending')}>{t('ai.plugins.uninstall')}</Button>
        </ConfirmAction>
      </div>
    </div>
    {enrollmentOpen && EnrollmentPanel && (
      <div className="ptc-provider-plugins-enrollment-slot" data-enrollment-for={key}>
        <EnrollmentPanel pluginId={group.plugin_id} version={version.version} />
      </div>
    )}
  </div>;
}

/** The whole operator panel. Runtime/auth/request lifetime belongs to its host. */
function ProviderPluginManagerPanel({ state, actions, t, EnrollmentPanel }: {
  state: ProviderPluginManagerState;
  actions: ProviderPluginManagerActions;
  t: Translate;
  EnrollmentPanel?: ProviderPluginEnrollmentAccessory;
}) {
  const { groups, loading, error, job, uploading, busyId } = state;
  const failed = job?.phase === 'failed';
  const done = job?.phase === 'done' || job?.phase === 'staged';
  const pending = Boolean(job && !failed && !done);
  const legacyCount = liveLegacyGenerationCount(groups);
  const unavailable = (disabled: boolean) => disabled ? { kind: 'disabled' as const, reason: t('ai.pending') } : undefined;
  return <section className="ptc-provider-plugins"><Card appearance="plain" heading={t('ai.plugins.title')}
    actions={<Button actionId="ai.plugins.refresh" density="compact" execution={loading ? 'pending' : 'idle'}
      executionLabel={t('ai.pending')} onActivate={actions.refresh}>{t('refresh')}</Button>}>
    <p className="ptc-provider-plugins-hint">{t('ai.plugins.hint')}</p>
    {legacyCount > 0 && (
      <Alert tone="warning" title={t('providerPlugin.enrollment.legacyCount', { count: legacyCount })} />
    )}
    <div className="ptc-provider-plugins-feedback" aria-live="polite">
      {error && <Alert tone="danger" title={error} />}
      {pending && job && <div className="ptc-provider-plugins-job" data-job-id={job.job_id}>
        <Spin size="small" label={t(`ai.plugins.phase.${job.phase}`, { defaultValue: job.phase })} />
        {job.plugin_id && <span className="ptc-provider-plugins-id">{job.plugin_id}@{job.version}</span>}
        <Progress value={job.progress_percent} label={t(`ai.plugins.phase.${job.phase}`)} tone="info" />
      </div>}
      {failed && job && <Alert tone="danger" title={t('ai.plugins.installFailed')}
        description={job.error_message || categoryLabel(job.error, t)}
        dismissLabel={t('cancel')} onDismiss={actions.dismissJob} />}
      {done && <Alert tone="success" title={t('ai.plugins.installDone')}
        dismissLabel={t('cancel')} onDismiss={actions.dismissJob} />}
    </div>
    <div className="ptc-provider-plugins-upload">
      <FilePickButton actionId="ai.plugins.upload" accept=".zip,application/zip" emphasis="primary"
        execution={uploading ? 'pending' : 'idle'} executionLabel={t('ai.pending')}
        availability={unavailable(uploading)} onFiles={files => { if (files[0]) actions.upload(files[0]); }}>
        {t('ai.plugins.upload')}
      </FilePickButton>
      <span>{t('ai.plugins.uploadNote')}</span>
    </div>
    <div className="ptc-provider-plugins-groups">
      {loading && !groups.length ? <LoadingLine label={t('ai.pending')} /> : !groups.length
        ? <p className="ptc-provider-plugins-empty">{t('ai.plugins.empty')}</p>
        : groups.map(group => <section className="ptc-provider-plugins-group" key={group.plugin_id}
          aria-label={group.plugin_id}>
          <div className="ptc-provider-plugins-group-head">
            <strong className="ptc-provider-plugins-id">{group.plugin_id}</strong>
            {group.active_version && <Tag tone="success">{t('ai.plugins.activeVersion', { version: group.active_version })}</Tag>}
            <Button actionId={`ai.plugins.deactivate.${group.plugin_id}`} density="compact"
              availability={unavailable(Boolean(busyId))}
              execution={busyId === `${group.plugin_id}:deactivate` ? 'pending' : 'idle'}
              executionLabel={t('ai.pending')} onActivate={() => actions.deactivate(group)}>
              {t('ai.plugins.deactivate')}
            </Button>
          </div>
          {group.versions.map(version => (
            <VersionRow key={`${group.plugin_id}@${version.version}`} group={group} version={version}
              busyId={busyId} actions={actions} t={t} EnrollmentPanel={EnrollmentPanel} />
          ))}
        </section>)}
    </div>
  </Card></section>;
}

/**
 * The composite owns its overlay host so any host that mounts the panel
 * directly (the Station Dashboard adapter) gets working confirmation dialogs
 * and tooltips. Hosts that already render UIProvider may nest this boundary;
 * the nearest provider owns the panel's portals.
 */
export function ProviderPluginManagerSurface({ state, actions, t, enrollmentPanel, uiTheme = 'light' }: {
  state: ProviderPluginManagerState;
  actions: ProviderPluginManagerActions;
  t: Translate;
  enrollmentPanel?: ProviderPluginEnrollmentAccessory;
  uiTheme?: SurfaceTheme;
}) {
  return <UIProvider theme={uiTheme}>
    <ProviderPluginManagerPanel state={state} actions={actions} t={t} EnrollmentPanel={enrollmentPanel} />
  </UIProvider>;
}
