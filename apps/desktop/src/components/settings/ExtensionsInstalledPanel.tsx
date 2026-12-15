import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppWindow, Play, Square } from 'lucide-react';

import { extensibilityApi, type InstalledRecord, type RuntimeInstall } from '../../extensibility/api';
import { syncUeaApplets } from '../../extensibility/ueaAppletBridge';
import { useInstalledPlugins } from '../../extensibility/useInstalledPlugins';
import { usePageContext } from '../../kernel/usePageContext';
import { SettingsSection } from './SettingsLayout';

/**
 * Only UI-bearing applet/storefront installs can be launched through the
 * legacy applet runtime. Skill/command/backend packages have no surface.
 */
export function isLaunchableApplet(record: InstalledRecord): boolean {
  return (record.plugin_type === 'applet' || record.plugin_type === 'storefront')
    && record.state !== 'disabled';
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
  onStart,
  onStop,
  onRegister,
  onOpenApplet,
}: {
  readonly records: InstalledRecord[];
  readonly running: ReadonlySet<string>;
  readonly busyId: string | null;
  readonly registeringId: string | null;
  readonly registeredId: string | null;
  readonly openingId?: string | null;
  readonly onStart: (pluginId: string, runtimeId: string) => void;
  readonly onStop: (pluginId: string, runtimeId: string) => void;
  readonly onRegister: (pluginId: string) => void;
  readonly onOpenApplet?: (pluginId: string) => void;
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
        return (
          <div
            key={record.id}
            data-pt-installed-plugin={record.id}
            data-pt-plugin-state={record.state}
            data-pt-has-backend={backend ? 'true' : 'false'}
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px' }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{record.name}</div>
              <div style={{ fontSize: 12, opacity: 0.55 }}>
                {record.id} · v{record.version} · {record.plugin_type}
                {record.runtimes?.length ? ` · ${record.runtimes.length} runtimes` : ''}
              </div>
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {onOpenApplet && isLaunchableApplet(record) ? (
                <button
                  type="button"
                  data-pt-open-applet={record.id}
                  disabled={openingId === record.id}
                  onClick={() => onOpenApplet(record.id)}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                    fontSize: 12, padding: '4px 10px', borderRadius: 999,
                    border: '1px solid currentColor', background: 'transparent', cursor: 'pointer',
                  }}
                >
                  <AppWindow size={12} />
                  {openingId === record.id
                    ? t('settings.extensions.openAppletWorking')
                    : t('settings.extensions.openApplet')}
                </button>
              ) : null}
              <button
                type="button"
                data-pt-register-station={record.id}
                disabled={registeringId === record.id || registeredId === record.id}
                onClick={() => onRegister(record.id)}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  fontSize: 12, padding: '4px 10px', borderRadius: 999,
                  border: '1px solid currentColor', background: 'transparent', cursor: 'pointer',
                }}
              >
                {registeringId === record.id
                  ? t('settings.extensions.registerStationWorking')
                  : registeredId === record.id
                    ? t('settings.extensions.registerStationDone')
                    : t('settings.extensions.registerStation')}
              </button>
              {backend && runtimeId && sessionKey ? (
                <button
                  type="button"
                  data-pt-runtime-toggle={sessionKey}
                  disabled={busy}
                  onClick={() =>
                    isRunning ? onStop(record.id, runtimeId) : onStart(record.id, runtimeId)
                  }
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                    fontSize: 12, padding: '4px 10px', borderRadius: 999,
                    border: '1px solid currentColor', background: 'transparent', cursor: 'pointer',
                  }}
                >
                  {isRunning ? <Square size={12} /> : <Play size={12} />}
                  {busy ? '…' : isRunning ? t('settings.extensions.runtimeStop') : t('settings.extensions.runtimeStart')}
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Container: loads native records and manages runtime session state. */
export function ExtensionsInstalledPanel() {
  const { t } = useTranslation('settings');
  const { navigation } = usePageContext();
  const { records, loading, error, refresh } = useInstalledPlugins();
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [registeringId, setRegisteringId] = useState<string | null>(null);
  const [registeredId, setRegisteredId] = useState<string | null>(null);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  // Ensure the UEA record is adopted into the legacy applet runtime before
  // routing to it. The bridge is idempotent and resolves the absolute asset
  // directory + manifest; without this the runtime page could miss a record
  // whose bootstrap sync raced the session.
  const openApplet = async (pluginId: string) => {
    setOpeningId(pluginId);
    try {
      await syncUeaApplets();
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
    } catch {
      setRegisterError(t('settings.extensions.registerStationFailed'));
    } finally {
      setRegisteringId(null);
    }
  };

  return (
    <SettingsSection
      icon={<Play size={18} />}
      title={t('settings.extensions.installedTitle')}
      subtitle={t('settings.extensions.installedSubtitle')}
    >
      {error ? (
        <p data-pt-installed-error style={{ margin: '4px 8px 12px', color: '#b42318', fontSize: 13 }}>
          {error}
        </p>
      ) : null}
      {registerError ? (
        <p data-pt-register-error style={{ margin: '4px 8px 12px', color: '#b42318', fontSize: 13 }}>
          {registerError}
        </p>
      ) : null}
      {loading ? (
        <p style={{ margin: '4px 8px 12px', opacity: 0.65, fontSize: 13 }}>…</p>
      ) : (
        <InstalledList
          records={records}
          running={running}
          busyId={busyId}
          registeringId={registeringId}
          registeredId={registeredId}
          openingId={openingId}
          onStart={start}
          onStop={stop}
          onRegister={registerToStation}
          onOpenApplet={openApplet}
        />
      )}
    </SettingsSection>
  );
}
