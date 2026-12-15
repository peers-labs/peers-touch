/**
 * Framework-agnostic interaction controller for the peers.dashboard lynx-web
 * adapter (UEA C6). It owns the load/action state machine so the React/Lynx
 * entry only renders and forwards intents. All gateway calls go through the
 * injected DashboardGateway; errors become explicit state, never fake success.
 */

import {
  loadDashboardPage,
  type DashboardPageState,
} from './DashboardAdminPage';
import type { DashboardGateway, InstallPolicyInput } from './dashboard-gateway';
import type { DashboardAccessContext } from './dashboard-model';

export interface DashboardControllerState {
  page: DashboardPageState;
  /** Plugin id currently running a revoke/uninstall action. */
  busyPluginId: string | null;
  /** Last action error (separate from load error), null when clear. */
  actionError: string | null;
}

export type DashboardControllerListener = (state: DashboardControllerState) => void;

export interface DashboardController {
  getState(): DashboardControllerState;
  subscribe(listener: DashboardControllerListener): () => void;
  refresh(): Promise<void>;
  install(policy: InstallPolicyInput): Promise<void>;
  revoke(pluginId: string): Promise<void>;
  uninstall(pluginId: string): Promise<void>;
}

export function createDashboardController(
  gateway: DashboardGateway,
  token: () => string,
  access: DashboardAccessContext,
): DashboardController {
  let state: DashboardControllerState = {
    page: { status: 'loading' },
    busyPluginId: null,
    actionError: null,
  };
  const listeners = new Set<DashboardControllerListener>();

  function emit() {
    for (const listener of listeners) listener(state);
  }

  function setState(patch: Partial<DashboardControllerState>) {
    state = { ...state, ...patch };
    emit();
  }

  async function refresh(): Promise<void> {
    setState({ page: { status: 'loading' }, actionError: null });
    const page = await loadDashboardPage(gateway, token(), access);
    setState({ page });
  }

  function resolvePluginVersion(pluginId: string): string | undefined {
    if (state.page.status !== 'ready') return undefined;
    return state.page.view.plugins.find((plugin) => plugin.id === pluginId)?.version;
  }

  async function install(policy: InstallPolicyInput): Promise<void> {
    setState({ busyPluginId: policy.pluginId, actionError: null });
    try {
      await gateway.install(token(), policy);
      await refresh();
    } catch (error) {
      setState({ actionError: error instanceof Error ? error.message : String(error) });
    } finally {
      setState({ busyPluginId: null });
    }
  }

  async function runAction(pluginId: string, action: 'revoke' | 'uninstall'): Promise<void> {
    setState({ busyPluginId: pluginId, actionError: null });
    try {
      if (action === 'revoke') {
        // Plugin-version granularity needs the version from the loaded row;
        // the server rejects a bare pluginId.
        const pluginVersion = resolvePluginVersion(pluginId);
        await gateway.revoke(token(), { pluginId, pluginVersion });
      } else {
        await gateway.uninstall(token(), pluginId);
      }
      await refresh();
    } catch (error) {
      setState({
        actionError: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setState({ busyPluginId: null });
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    install,
    revoke: (pluginId) => runAction(pluginId, 'revoke'),
    uninstall: (pluginId) => runAction(pluginId, 'uninstall'),
  };
}
