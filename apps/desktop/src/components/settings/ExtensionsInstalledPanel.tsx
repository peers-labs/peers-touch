import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Play, SlidersHorizontal } from 'lucide-react';

import { Alert, Button, Icon, Tag } from '@peers-touch/ui';

import { extensibilityApi, type InstalledRecord, type InstallState, type RuntimeInstall } from '../../extensibility/api';
import { syncUeaApplets } from '../../extensibility/ueaAppletBridge';
import { useInstalledPlugins } from '../../extensibility/useInstalledPlugins';
import { usePageContext } from '../../kernel/usePageContext';
import { useAppletsStore } from '../../store/applets';
import { useAppletReturn } from '../../store/appletReturn';
import { useAgentStore } from '../../store/agent';
import { useMCPStore } from '../../store/mcp';
import { useSkillStore } from '../../store/skill';
import { InstalledExtensionsBrowser, InstalledSearchField } from './InstalledExtensionsBrowser';
import {
  EXTENSION_TYPE_ICONS,
  extensionRowIconKey,
  isMarketRecord,
  mergeBuiltinApplets,
  projectDomainRows,
  type InstalledExtensionRow,
} from './installedGroups';
import { SettingsSection } from './SettingsLayout';

/**
 * Only UI-bearing applet/storefront installs can be launched through the
 * legacy applet runtime. Skill/command/backend packages have no surface.
 *
 * Install lands in the `installed` state and is never implicitly enabled, so
 * an install is not launchable until the user explicitly enables it. Both
 * `installed` and `disabled` therefore hide Open; only `enabled` launches.
 */
export function isLaunchableApplet(record: InstalledRecord): boolean {
  return (record.plugin_type === 'applet' || record.plugin_type === 'storefront')
    && record.state === 'enabled';
}

/**
 * Select the independently-hosted backend runtime of an install. UI/Lynx and
 * agent-package runtimes are not supervised processes and must not show a
 * start/stop control. D17 topologies (local-process/sidecar/remote) all model
 * a process-kind runtime today.
 */
export function backendRuntime(record: InstalledRecord): RuntimeInstall | undefined {
  return record.runtimes?.find(
    (runtime) => runtime.kind === 'process' || runtime.kind === 'backend',
  );
}

/**
 * Map a native registration failure to a safe, actionable localized message.
 * Raw Rust/diagnostic strings (error codes, engine ids) must never reach the
 * user; only the stable condition token is matched here.
 */
export function registrationFailureText(
  t: (key: string) => string,
  cause: unknown,
): string {
  const detail = cause instanceof Error ? cause.message : String(cause ?? '');
  if (/DESIGN_AMENDMENT_REQUIRED|actor-device engine|session is not ready/i.test(detail)) {
    return t('settings.extensions.registerStationUnavailable');
  }
  return t('settings.extensions.registerStationFailed');
}

/**
 * Pure presentational list of native installs. Kept separate from the data
 * hook so it is render-to-string testable without Tauri/effects.
 */
export function InstalledList({
  records,
  running,
  busyId,
  registeringId,
  registeredId,
  openingId,
  lifecycleId,
  confirmUninstallId,
  onStart,
  onStop,
  onRegister,
  onOpenApplet,
  onSetState,
  onToggleDomain,
  onConfigureDomain,
  onRequestUninstall,
  onConfirmUninstall,
  onCancelUninstall,
}: {
  readonly records: readonly InstalledExtensionRow[];
  readonly running: ReadonlySet<string>;
  readonly busyId: string | null;
  readonly registeringId: string | null;
  readonly registeredId: string | null;
  readonly openingId?: string | null;
  readonly lifecycleId?: string | null;
  readonly confirmUninstallId?: string | null;
  readonly onStart: (pluginId: string, runtimeId: string) => void;
  readonly onStop: (pluginId: string, runtimeId: string) => void;
  readonly onRegister: (pluginId: string) => void;
  readonly onOpenApplet?: (pluginId: string) => void;
  readonly onSetState?: (pluginId: string, state: InstallState) => void;
  readonly onToggleDomain?: (record: InstalledExtensionRow, state: InstallState) => void;
  readonly onConfigureDomain?: (record: InstalledExtensionRow) => void;
  readonly onRequestUninstall?: (pluginId: string) => void;
  readonly onConfirmUninstall?: (pluginId: string) => void;
  readonly onCancelUninstall?: () => void;
}) {
  const { t } = useTranslation('settings');
  if (records.length === 0) {
    return (
      <p data-pt-installed-empty style={{ margin: '4px 8px 12px', opacity: 0.65, fontSize: 13 }}>
        {t('settings.extensions.installedEmpty')}
      </p>
    );
  }
  return (
    <div data-pt-installed-list>
      {records.map((record) => {
        const backend = backendRuntime(record);
        const runtimeId = backend?.runtime_id;
        const sessionKey = runtimeId ? `${record.id}/${runtimeId}` : null;
        const isRunning = sessionKey ? running.has(sessionKey) : false;
        const busy = sessionKey ? busyId === sessionKey : false;
        const domain = record.domain ?? 'uea';
        const isDomainRow = domain !== 'uea';
        const iconKey = extensionRowIconKey(record);
        const TypeIcon = EXTENSION_TYPE_ICONS[iconKey];
        return (
          <div
            key={record.id}
            data-pt-installed-plugin={record.id}
            data-pt-plugin-state={record.state}
            data-pt-row-type={iconKey}
            data-pt-has-backend={backend ? 'true' : 'false'}
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, rowGap: 10, padding: '10px 12px' }}
          >
            <span
              aria-hidden="true"
              data-pt-row-type-icon={iconKey}
              style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--pt-muted)' }}
            >
              <TypeIcon size={16} strokeWidth={1.8} />
            </span>
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{record.name}</span>
                {isMarketRecord(record) ? (
                  <Tag tone="neutral" data-pt-market-badge={record.id}>
                    {t('settings.extensions.marketBadge')}
                  </Tag>
                ) : null}
                {record.builtin ? (
                  <Tag tone="neutral" data-pt-builtin-badge={record.id}>
                    {t('settings.extensions.builtinBadge')}
                  </Tag>
                ) : null}
              </div>
              <div style={{ fontSize: 12, opacity: 0.55 }}>
                {record.id} · v{record.version}
                {record.runtimes?.length ? ` · ${record.runtimes.length} runtimes` : ''}
              </div>
            </div>
            <div
              style={{
                display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end',
                gap: 8, flex: '1 1 auto', minWidth: 0, maxWidth: '100%',
              }}
            >
              {onOpenApplet && isLaunchableApplet(record) ? (
                <Button
                  actionId={`settings.extensions.open.${record.id}`}
                  data-pt-open-applet={record.id}
                  emphasis="secondary"
                  density="compact"
                  leading={<Icon iconId="package-open" size={13} />}
                  label={openingId === record.id
                    ? t('settings.extensions.openAppletWorking')
                    : t('settings.extensions.openApplet')}
                  availability={openingId === record.id
                    ? { kind: 'disabled', reason: t('settings.extensions.openAppletWorking') }
                    : undefined}
                  onClick={() => onOpenApplet(record.id)}
                />
              ) : null}
              {isDomainRow ? (
                <>
                  {domain !== 'agent' && onToggleDomain ? (
                    <Button
                      actionId={`settings.extensions.domain-toggle.${record.id}`}
                      data-pt-domain-toggle={record.id}
                      emphasis="secondary"
                      density="compact"
                      leading={<Icon iconId={record.state === 'enabled' ? 'unplug' : 'plug'} size={13} />}
                      label={record.state === 'enabled'
                        ? t('settings.extensions.lifecycleDisable')
                        : t('settings.extensions.lifecycleEnable')}
                      availability={lifecycleId === record.id
                        ? { kind: 'disabled', reason: t('settings.extensions.lifecycleDisable') }
                        : undefined}
                      onClick={() =>
                        onToggleDomain(record, record.state === 'enabled' ? 'disabled' : 'enabled')
                      }
                    />
                  ) : null}
                  {onConfigureDomain ? (
                    <Button
                      actionId={`settings.extensions.domain-configure.${record.id}`}
                      data-pt-domain-configure={record.id}
                      emphasis="secondary"
                      density="compact"
                      leading={<SlidersHorizontal size={13} />}
                      label={t('settings.extensions.configure')}
                      onClick={() => onConfigureDomain(record)}
                    />
                  ) : null}
                </>
              ) : !record.builtin ? (
                <>
              <Button
                actionId={`settings.extensions.register-station.${record.id}`}
                data-pt-register-station={record.id}
                emphasis="secondary"
                density="compact"
                leading={<Icon iconId={registeredId === record.id ? 'check' : 'server'} size={13} />}
                label={registeringId === record.id
                  ? t('settings.extensions.registerStationWorking')
                  : registeredId === record.id
                    ? t('settings.extensions.registerStationDone')
                    : t('settings.extensions.registerStation')}
                availability={registeringId === record.id || registeredId === record.id
                  ? { kind: 'disabled', reason: t('settings.extensions.registerStation') }
                  : undefined}
                onClick={() => onRegister(record.id)}
              />
              {backend && runtimeId && sessionKey ? (
                <Button
                  actionId={`settings.extensions.runtime-toggle.${sessionKey}`}
                  data-pt-runtime-toggle={sessionKey}
                  emphasis="secondary"
                  density="compact"
                  leading={<Icon iconId={isRunning ? 'square' : 'play'} size={13} />}
                  label={isRunning ? t('settings.extensions.runtimeStop') : t('settings.extensions.runtimeStart')}
                  availability={busy ? { kind: 'disabled', reason: t('settings.extensions.runtimeStart') } : undefined}
                  onClick={() =>
                    isRunning ? onStop(record.id, runtimeId) : onStart(record.id, runtimeId)
                  }
                />
              ) : null}
              {onSetState ? (
                <Button
                  actionId={`settings.extensions.state-toggle.${record.id}`}
                  data-pt-state-toggle={record.id}
                  emphasis="secondary"
                  density="compact"
                  leading={<Icon iconId={record.state === 'enabled' ? 'unplug' : 'plug'} size={13} />}
                  label={record.state === 'enabled'
                    ? t('settings.extensions.lifecycleDisable')
                    : t('settings.extensions.lifecycleEnable')}
                  availability={lifecycleId === record.id
                    ? { kind: 'disabled', reason: t('settings.extensions.lifecycleDisable') }
                    : undefined}
                  onClick={() =>
                    onSetState(record.id, record.state === 'enabled' ? 'disabled' : 'enabled')
                  }
                />
              ) : null}
              {onRequestUninstall && onConfirmUninstall ? (
                confirmUninstallId === record.id ? (
                  <span
                    data-pt-uninstall-confirm={record.id}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <span style={{ fontSize: 11.5, color: 'var(--pt-danger)' }}>
                      {t('settings.extensions.lifecycleUninstallConfirm')}
                    </span>
                    <Button
                      actionId={`settings.extensions.uninstall-ok.${record.id}`}
                      data-pt-uninstall-ok={record.id}
                      emphasis="primary"
                      tone="danger"
                      density="compact"
                      label={t('settings.extensions.lifecycleConfirm')}
                      availability={lifecycleId === record.id
                        ? { kind: 'disabled', reason: t('settings.extensions.lifecycleConfirm') }
                        : undefined}
                      onClick={() => onConfirmUninstall(record.id)}
                    />
                    <Button
                      actionId={`settings.extensions.uninstall-cancel.${record.id}`}
                      data-pt-uninstall-cancel={record.id}
                      emphasis="secondary"
                      density="compact"
                      label={t('settings.extensions.lifecycleCancel')}
                      onClick={onCancelUninstall}
                    />
                  </span>
                ) : (
                  <Button
                    actionId={`settings.extensions.uninstall.${record.id}`}
                    data-pt-uninstall={record.id}
                    emphasis="secondary"
                    tone="danger"
                    density="compact"
                    leading={<Icon iconId="delete" size={13} />}
                    label={t('settings.extensions.lifecycleUninstall')}
                    availability={lifecycleId === record.id
                      ? { kind: 'disabled', reason: t('settings.extensions.lifecycleUninstall') }
                      : undefined}
                    onClick={() => onRequestUninstall(record.id)}
                  />
                )
              ) : null}
                </>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Container: loads native records and manages runtime session state. */
export function ExtensionsInstalledPanel({ onMutated }: { readonly onMutated?: () => void }) {
  const { t } = useTranslation('settings');
  const { navigation } = usePageContext();
  const { records, loading, error, refresh } = useInstalledPlugins();
  const runtimeApplets = useAppletsStore((state) => state.applets);
  // Real domain entities (Agent/Skill/MCP) projected into the same inventory.
  const skills = useSkillStore((state) => state.skills);
  const loadSkills = useSkillStore((state) => state.loadSkills);
  const mcpServers = useMCPStore((state) => state.servers);
  const loadMcpServers = useMCPStore((state) => state.loadServers);
  const agents = useAgentStore((state) => state.agents);
  const loadAgents = useAgentStore((state) => state.loadAgents);

  useEffect(() => {
    void loadSkills();
    void loadMcpServers();
    void loadAgents();
  }, [loadSkills, loadMcpServers, loadAgents]);

  // One inventory: UEA records (authoritative lifecycle) + bundled runtime
  // applets without records (Note) + real Skill/MCP/Agent domain rows.
  const rows = useMemo<InstalledExtensionRow[]>(() => {
    const ueaRows = mergeBuiltinApplets(records, runtimeApplets);
    const domainRows = projectDomainRows({
      skills: skills.map((skill) => ({
        id: skill.id, name: skill.name, version: skill.version, enabled: skill.enabled,
      })),
      mcpServers: mcpServers.map((server) => ({
        id: server.name, name: server.title || server.name, enabled: server.enabled,
      })),
      agents: agents.map((agent) => ({
        id: agent.id, name: agent.name, version: String(agent.version ?? ''),
      })),
    });
    return [...ueaRows, ...domainRows];
  }, [records, runtimeApplets, skills, mcpServers, agents]);
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [registeringId, setRegisteringId] = useState<string | null>(null);
  const [registeredId, setRegisteredId] = useState<string | null>(null);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [lifecycleId, setLifecycleId] = useState<string | null>(null);
  const [domainBusyId, setDomainBusyId] = useState<string | null>(null);
  const [confirmUninstallId, setConfirmUninstallId] = useState<string | null>(null);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  // Ensure the UEA record is adopted into the legacy applet runtime before
  // routing to it. The bridge is idempotent and resolves the absolute asset
  // directory + manifest; without this the runtime page could miss a record
  // whose bootstrap sync raced the session.
  const openApplet = async (pluginId: string) => {
    setOpeningId(pluginId);
    try {
      await syncUeaApplets();
      useAppletReturn.getState().record(pluginId, { kind: 'settings-extensions' });
      navigation.navigateTo(`applet:${pluginId}`);
    } finally {
      setOpeningId(null);
    }
  };

  const start = async (pluginId: string, runtimeId: string) => {
    const key = `${pluginId}/${runtimeId}`;
    setBusyId(key);
    try {
      await extensibilityApi.runtimeStart(pluginId, runtimeId);
      setRunning((prev) => new Set(prev).add(key));
      refresh();
    } finally {
      setBusyId(null);
    }
  };

  const stop = async (pluginId: string, runtimeId: string) => {
    const key = `${pluginId}/${runtimeId}`;
    setBusyId(key);
    try {
      await extensibilityApi.runtimeStop(pluginId, runtimeId);
      setRunning((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    } finally {
      setBusyId(null);
    }
  };

  // Explicit owner action: ensure the install is enabled (install lands in
  // `installed`, never implicitly enabled), then project it to the active
  // Station through the session-JWT Host bootstrap route. The button click is
  // the consent; the native command resolves JWT/origin from the window.
  const registerToStation = async (pluginId: string) => {
    setRegisterError(null);
    setRegisteringId(pluginId);
    try {
      const record = records.find((item) => item.id === pluginId);
      if (record && record.state !== 'enabled') {
        await extensibilityApi.setState(pluginId, 'enabled');
      }
      await extensibilityApi.registerHostForActiveSession({
        pluginId,
        consent: true,
        enabled: true,
      });
      setRegisteredId(pluginId);
      await refresh();
      onMutated?.();
    } catch (cause) {
      setRegisterError(registrationFailureText(t, cause));
    } finally {
      setRegisteringId(null);
    }
  };

  const applyState = async (pluginId: string, state: InstallState) => {
    setLifecycleError(null);
    setLifecycleId(pluginId);
    try {
      await extensibilityApi.setState(pluginId, state);
      await refresh();
      void syncUeaApplets();
      onMutated?.();
    } catch {
      setLifecycleError(t('settings.extensions.lifecycleFailed'));
    } finally {
      setLifecycleId(null);
    }
  };

  // Enable/disable for entities that live in the Skill/MCP domain stores.
  const toggleDomain = async (row: InstalledExtensionRow, state: InstallState) => {
    const enabled = state === 'enabled';
    setLifecycleError(null);
    setDomainBusyId(row.id);
    try {
      if (row.domain === 'skill' && row.domainId) {
        await useSkillStore.getState().toggleSkill(row.domainId, enabled);
      } else if (row.domain === 'mcp' && row.domainId) {
        await useMCPStore.getState().toggleServer(row.domainId, enabled);
      }
      onMutated?.();
    } catch {
      setLifecycleError(t('settings.extensions.lifecycleFailed'));
    } finally {
      setDomainBusyId(null);
    }
  };

  // Deep-link to the owning settings surface / agent profile.
  const configureDomain = (row: InstalledExtensionRow) => {
    if (row.domain === 'skill') {
      navigation.navigateToSettings('skills');
    } else if (row.domain === 'mcp') {
      navigation.navigateToSettings('mcp');
    } else if (row.domain === 'agent') {
      const agent = agents.find((item) => item.id === row.domainId);
      if (agent) navigation.navigateToAgentSurface(agent.name, 'profile');
    }
  };

  const confirmUninstall = async (pluginId: string) => {
    setLifecycleError(null);
    setLifecycleId(pluginId);
    try {
      await extensibilityApi.uninstall(pluginId);
      setConfirmUninstallId(null);
      await refresh();
      // Withdraw the legacy applet runtime projection for the removed package
      // (catalog entry + install marker + live session) before the panel settles.
      await syncUeaApplets({ force: true });
      onMutated?.();
    } catch {
      setLifecycleError(t('settings.extensions.lifecycleFailed'));
    } finally {
      setLifecycleId(null);
    }
  };

  return (
    <SettingsSection
      icon={<Play size={18} />}
      title={t('settings.extensions.installedTitle')}
      subtitle={t('settings.extensions.installedSubtitle')}
      extra={<InstalledSearchField query={query} onQueryChange={setQuery} />}
    >
      {error ? (
        <Alert
          variant="inline"
          tone="danger"
          title={t('settings.extensions.installedLoadFailed')}
          data-pt-installed-error="true"
          style={{ margin: '4px 0 12px' }}
        />
      ) : null}
      {registerError ? (
        <Alert
          variant="inline"
          tone="danger"
          title={registerError}
          data-pt-register-error="true"
          style={{ margin: '4px 0 12px' }}
        />
      ) : null}
      {lifecycleError ? (
        <Alert
          variant="inline"
          tone="danger"
          title={lifecycleError}
          data-pt-lifecycle-error="true"
          style={{ margin: '4px 0 12px' }}
        />
      ) : null}
      {loading ? (
        <p style={{ margin: '4px 8px 12px', opacity: 0.65, fontSize: 13 }}>…</p>
      ) : (
        <InstalledExtensionsBrowser
          records={rows}
          query={query}
          running={running}
          busyId={busyId}
          registeringId={registeringId}
          registeredId={registeredId}
          openingId={openingId}
          lifecycleId={lifecycleId ?? domainBusyId}
          confirmUninstallId={confirmUninstallId}
          onStart={start}
          onStop={stop}
          onRegister={registerToStation}
          onOpenApplet={openApplet}
          onSetState={applyState}
          onToggleDomain={toggleDomain}
          onConfigureDomain={configureDomain}
          onRequestUninstall={setConfirmUninstallId}
          onConfirmUninstall={confirmUninstall}
          onCancelUninstall={() => setConfirmUninstallId(null)}
        />
      )}
    </SettingsSection>
  );
}
