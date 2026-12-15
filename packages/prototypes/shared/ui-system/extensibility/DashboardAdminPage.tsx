/**
 * Dashboard page orchestration for the peers.dashboard lynx-web adapter
 * (UEA C6). It composes the transport gateway + view model into explicit
 * loading/error/ready states. The component is a pure function of state so it
 * is render-to-string testable; the host entry owns the token and the
 * lifecycle (effect/refetch).
 */

import type { ReactElement } from 'react';

import {
  projectDashboard,
  type DashboardAccessContext,
  type DashboardViewModel,
} from './dashboard-model';
import type { DashboardGateway } from './dashboard-gateway';
import { DashboardAdminView, type DashboardLabels } from './DashboardAdminView';

export type DashboardPageState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; view: DashboardViewModel };

/**
 * Load overview + plugins through the gateway and project them. A failure in
 * either call yields an explicit error state — never fabricated/partial data.
 */
export async function loadDashboardPage(
  gateway: DashboardGateway,
  token: string,
  access: DashboardAccessContext,
): Promise<DashboardPageState> {
  try {
    const [overview, plugins] = await Promise.all([
      gateway.overview(token),
      gateway.plugins(token),
    ]);
    return { status: 'ready', view: projectDashboard(access, overview, plugins) };
  } catch (error) {
    return {
      status: 'error',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export interface DashboardAdminPageProps {
  readonly state: DashboardPageState;
  readonly labels: DashboardLabels;
  readonly errorLabel: string;
  readonly retryLabel?: string;
  readonly busyPluginId?: string | null;
  readonly onRetry?: () => void;
  readonly onRevoke?: (pluginId: string) => void;
  readonly onUninstall?: (pluginId: string) => void;
}

/** Mountable page: renders loading/error or the admin view. */
export function DashboardAdminPage({
  state,
  labels,
  errorLabel,
  retryLabel,
  busyPluginId = null,
  onRetry,
  onRevoke,
  onUninstall,
}: DashboardAdminPageProps): ReactElement {
  if (state.status === 'loading') {
    return (
      <section data-pt-dashboard-loading role="status" aria-live="polite">
        …
      </section>
    );
  }
  if (state.status === 'error') {
    return (
      <section data-pt-dashboard-error role="alert">
        <p>{errorLabel}</p>
        <p data-pt-dashboard-error-detail>{state.message}</p>
        {onRetry && retryLabel ? (
          <button type="button" data-pt-dashboard-retry onClick={onRetry}>
            {retryLabel}
          </button>
        ) : null}
      </section>
    );
  }
  return (
    <DashboardAdminView
      view={state.view}
      labels={labels}
      busyPluginId={busyPluginId}
      onRevoke={onRevoke}
      onUninstall={onUninstall}
    />
  );
}
