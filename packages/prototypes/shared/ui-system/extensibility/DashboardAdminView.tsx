import type { ReactElement } from 'react';

import { overviewCards, type DashboardViewModel, type PluginRow } from './dashboard-model';

/**
 * All user-facing text is injected by the lynx-web entry so the component
 * stays i18n-ready (the applet bundles its own locale dictionaries). No
 * literal natural-language strings live in this renderer.
 */
export interface DashboardLabels {
  title: string;
  subtitle: string;
  deniedTitle: string;
  deniedBody: string;
  cardPlugins: string;
  cardEnabled: string;
  cardConsent: string;
  cardRevoked: string;
  overviewHeading: string;
  pluginsHeading: string;
  consentHeading: string;
  emptyPlugins: string;
  columnPlugin: string;
  columnVersion: string;
  columnType: string;
  columnState: string;
  columnTrust: string;
  columnRuntimes: string;
  actionRevoke: string;
  actionUninstall: string;
  stateInstalled: string;
  stateEnabled: string;
  stateDisabled: string;
}

export interface DashboardAdminViewProps {
  readonly view: DashboardViewModel;
  readonly labels: DashboardLabels;
  readonly busyPluginId?: string | null;
  readonly onRevoke?: (pluginId: string) => void;
  readonly onUninstall?: (pluginId: string) => void;
}

const stateLabelKey: Record<PluginRow['state'], keyof Pick<DashboardLabels, 'stateInstalled' | 'stateEnabled' | 'stateDisabled'>> = {
  installed: 'stateInstalled',
  enabled: 'stateEnabled',
  disabled: 'stateDisabled',
};

export function PluginTable({
  plugins,
  labels,
  permissions,
  busyPluginId,
  onRevoke,
  onUninstall,
}: {
  readonly plugins: readonly PluginRow[];
  readonly labels: DashboardLabels;
  readonly permissions: DashboardViewModel['permissions'];
  readonly busyPluginId?: string | null;
  readonly onRevoke?: (pluginId: string) => void;
  readonly onUninstall?: (pluginId: string) => void;
}): ReactElement {
  return (
    <table data-pt-dashboard-table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
      <thead>
        <tr>
          <th align="left">{labels.columnPlugin}</th>
          <th align="left">{labels.columnVersion}</th>
          <th align="left">{labels.columnType}</th>
          <th align="left">{labels.columnState}</th>
          <th align="left">{labels.columnTrust}</th>
          <th align="right">{labels.columnRuntimes}</th>
          {(permissions.canRevoke || permissions.canUninstall) && <th />}
        </tr>
      </thead>
      <tbody>
        {plugins.map((plugin) => (
          <tr key={plugin.id} data-pt-dashboard-plugin={plugin.id}>
            <td>{plugin.name}</td>
            <td>{plugin.version}</td>
            <td>{plugin.type}</td>
            <td>{labels[stateLabelKey[plugin.state]]}</td>
            <td>{plugin.trust}</td>
            <td align="right">{plugin.runtimeCount}</td>
            <td>
              <span style={{ display: 'inline-flex', gap: 6 }}>
                {permissions.canRevoke && onRevoke ? (
                  <button
                    type="button"
                    data-pt-dashboard-revoke={plugin.id}
                    disabled={busyPluginId === plugin.id}
                    onClick={() => onRevoke(plugin.id)}
                  >
                    {labels.actionRevoke}
                  </button>
                ) : null}
                {permissions.canUninstall && onUninstall ? (
                  <button
                    type="button"
                    data-pt-dashboard-uninstall={plugin.id}
                    disabled={busyPluginId === plugin.id}
                    onClick={() => onUninstall(plugin.id)}
                  >
                    {labels.actionUninstall}
                  </button>
                ) : null}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Lynx-web/React renderer for the R4 dashboard. It is deliberately a pure
 * function of the projected view model: the gateway/host owns data and the
 * enforcement verdict, this component only renders and emits intents.
 */
export function DashboardAdminView({
  view,
  labels,
  busyPluginId = null,
  onRevoke,
  onUninstall,
}: DashboardAdminViewProps): ReactElement {
  if (!view.canManage) {
    return (
      <section data-pt-dashboard-denied role="alert" style={{ padding: 24 }}>
        <h2>{labels.deniedTitle}</h2>
        <p>{labels.deniedBody}</p>
      </section>
    );
  }

  const cards = overviewCards(view.overview);
  const cardLabels: Record<string, string> = {
    plugins: labels.cardPlugins,
    enabled: labels.cardEnabled,
    consent: labels.cardConsent,
    revoked: labels.cardRevoked,
  };

  return (
    <section data-pt-dashboard>
      <header>
        <h1>{labels.title}</h1>
        <p>{labels.subtitle}</p>
      </header>

      {view.permissions.canReadOverview && view.overview ? (
        <div data-pt-dashboard-overview style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {cards.map((card) => (
            <div key={card.key} data-pt-dashboard-card={card.key} style={{ border: '1px solid currentColor', borderRadius: 12, padding: '12px 16px', minWidth: 120 }}>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{card.value}</div>
              <div style={{ fontSize: 12, opacity: 0.7 }}>{cardLabels[card.labelKey]}</div>
            </div>
          ))}
        </div>
      ) : null}

      {view.permissions.canReadPlugins ? (
        <>
          <h2>{labels.pluginsHeading}</h2>
          {view.plugins.length === 0 ? (
            <p data-pt-dashboard-empty>{labels.emptyPlugins}</p>
          ) : (
            <PluginTable
              plugins={view.plugins}
              labels={labels}
              permissions={view.permissions}
              busyPluginId={busyPluginId}
              onRevoke={onRevoke}
              onUninstall={onUninstall}
            />
          )}

          {view.consentQueue.length > 0 ? (
            <>
              <h2>{labels.consentHeading}</h2>
              <ul data-pt-dashboard-consent-queue>
                {view.consentQueue.map((plugin) => (
                  <li key={plugin.id} data-pt-dashboard-consent={plugin.id}>
                    {plugin.name} · {plugin.consentPending}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
