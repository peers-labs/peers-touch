import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APPLET_BRIDGE_PROTOCOL } from '../applet/types';
import AppletManager from '../applet/AppletManager';
import { _resetUeaAppletBridgeCacheForTests, syncUeaApplets } from './ueaAppletBridge';

const apiMocks = vi.hoisted(() => ({
  listInstalled: vi.fn(),
  resolveApplet: vi.fn(),
}));

type StoreTarget = {
  manifest: { id: string };
  source: string;
  status: string;
};

const storeMocks = vi.hoisted(() => ({
  applets: [] as StoreTarget[],
  catalogApplets: [] as StoreTarget[],
  refresh: vi.fn(),
  installApplet: vi.fn(),
  forgetLocalDevInstalledApplet: vi.fn(),
}));

vi.mock('./api', () => ({
  extensibilityApi: apiMocks,
}));

vi.mock('../store/applets', () => ({
  useAppletsStore: {
    getState: () => storeMocks,
  },
}));

vi.mock('../services/desktop_api', () => ({
  api: {
    appletCreateSession: vi.fn(),
    appletInvoke: vi.fn(),
  },
}));

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (path: string) => `asset://localhost/${path.replace(/^\//, '')}`,
  invoke: vi.fn(async () => undefined),
}));

function dashboardManifest(id = 'peers.dashboard') {
  return {
    id,
    name: 'Peers Dashboard',
    version: '0.1.0',
    description: 'Privileged owner/admin overview and plugin management surface.',
    author: 'Peers Touch',
    permissions: ['app.getContext', 'lifecycle.reportReady', 'network.request', 'ui.showToast'],
    capabilities: ['admin.overview.read', 'admin.plugins.read'],
    targets: ['desktop', 'web', 'android', 'ios'],
    entries: { lynx: 'main.lynx.bundle', web: 'main.web.bundle' },
    load: {
      desktop: { type: 'lynx-web' as const, entry: 'main.web.bundle' },
      web: { type: 'lynx-web' as const, entry: 'main.web.bundle' },
      android: { type: 'lynx-native' as const, entry: 'main.lynx.bundle' },
      ios: { type: 'lynx-native' as const, entry: 'main.lynx.bundle' },
    },
    bridge: { protocol: APPLET_BRIDGE_PROTOCOL, version: '1.0.0' },
    services: [
      {
        id: 'plugin-gateway',
        kind: 'http' as const,
        binding: 'station-resolved' as const,
        allowedMethods: ['GET', 'POST'],
        allowedPaths: ['/api/v1/extensibility/plugins'],
      },
    ],
    skills: [],
    integrity: {
      algorithm: 'sha256' as const,
      files: {
        'main.lynx.bundle': `sha256:${'a'.repeat(64)}`,
        'main.web.bundle': `sha256:${'b'.repeat(64)}`,
      },
    },
  };
}

function record(overrides: Record<string, unknown> = {}) {
  return {
    id: 'peers.dashboard',
    name: 'Peers Dashboard',
    plugin_type: 'applet',
    version: '0.1.0',
    source_id: '',
    revision: 'rev-new',
    dir: 'installed/peers.dashboard/rev-new',
    integrity: 'sha256:rev-new',
    state: 'enabled',
    installed_at: 1,
    updated_at: 1,
    history: [],
    runtimes: [],
    ...overrides,
  };
}

describe('syncUeaApplets owner projection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetUeaAppletBridgeCacheForTests();
    storeMocks.applets = [];
    storeMocks.catalogApplets = [];
    storeMocks.refresh.mockReset();
    storeMocks.installApplet.mockReset();
    storeMocks.forgetLocalDevInstalledApplet.mockReset();
    storeMocks.refresh.mockResolvedValue(undefined);
    storeMocks.installApplet.mockResolvedValue(undefined);
  });

  it('adopts only enabled applet/storefront records, refreshes the store, and marks local-dev installed', async () => {
    apiMocks.listInstalled.mockResolvedValue([
      record(),
      record({
        id: 'peers.storefront',
        name: 'Peers Plugin Store',
        plugin_type: 'storefront',
        revision: 'storefront-rev',
        dir: 'installed/peers.storefront/storefront-rev',
      }),
      record({ id: 'peers.disabled', state: 'disabled' }),
      record({ id: 'peers.skill', plugin_type: 'skill' }),
    ]);
    apiMocks.resolveApplet.mockImplementation(async (id: string) => ({
      id,
      version: '0.1.0',
      pluginType: id === 'peers.storefront' ? 'storefront' : 'applet',
      state: 'enabled',
      directory: `/uea/data/plugins/installed/${id}/rev`,
      manifest: dashboardManifest(id),
    }));
    // The store refresh projects the freshly adopted manifest as an available
    // local-dev applet; the bridge must run the supported install transition.
    storeMocks.refresh.mockImplementation(async () => {
      storeMocks.applets = [
        { manifest: { id: 'peers.dashboard' }, source: 'local-dev', status: 'available' },
        { manifest: { id: 'peers.storefront' }, source: 'local-dev', status: 'installed' },
      ];
    });

    const adopted = await syncUeaApplets();

    expect(adopted.sort()).toEqual(['peers.dashboard', 'peers.storefront']);
    // Disabled and non-applet records never reach manifest resolution.
    expect(apiMocks.resolveApplet).toHaveBeenCalledTimes(2);
    expect(apiMocks.resolveApplet).toHaveBeenCalledWith('peers.dashboard');
    expect(apiMocks.resolveApplet).toHaveBeenCalledWith('peers.storefront');

    const manager = AppletManager.getInstance();
    const dashboard = manager.getAppletInfo('peers.dashboard');
    expect(dashboard).toBeDefined();
    // The absolute UEA materialised directory is honored, not rewritten to
    // the bundled /applets-dist location.
    expect(dashboard?.path).toBe('asset://localhost/uea/data/plugins/installed/peers.dashboard/rev');
    expect(dashboard?.path.startsWith('/applets-dist/')).toBe(false);

    expect(storeMocks.refresh).toHaveBeenCalledTimes(1);
    expect(storeMocks.installApplet).toHaveBeenCalledTimes(1);
    expect(storeMocks.installApplet).toHaveBeenCalledWith('peers.dashboard');
  });

  it('skips per-record IPC on an unchanged projection until forced', async () => {
    apiMocks.listInstalled.mockResolvedValue([record()]);
    apiMocks.resolveApplet.mockResolvedValue({
      id: 'peers.dashboard',
      version: '0.1.0',
      pluginType: 'applet',
      state: 'enabled',
      directory: '/uea/data/plugins/installed/peers.dashboard/rev-new',
      manifest: dashboardManifest(),
    });

    await syncUeaApplets();
    await syncUeaApplets();
    expect(apiMocks.resolveApplet).toHaveBeenCalledTimes(1);

    await syncUeaApplets({ force: true });
    expect(apiMocks.resolveApplet).toHaveBeenCalledTimes(2);
  });

  it('isolates a failing record and retries it on the next reconcile', async () => {
    // Use an id never adopted by earlier cases so the assertion observes this
    // run's failure rather than the process-singleton AppletManager state.
    const failingId = 'peers.broken-applet';
    apiMocks.listInstalled.mockResolvedValue([
      record({ id: failingId }),
      record({ id: 'peers.storefront', plugin_type: 'storefront' }),
    ]);
    apiMocks.resolveApplet.mockImplementation(async (id: string) => {
      if (id === failingId) throw new Error('manifest read failed');
      return {
        id,
        version: '0.1.0',
        pluginType: 'storefront',
        state: 'enabled',
        directory: `/uea/data/plugins/installed/${id}/rev`,
        manifest: dashboardManifest(id),
      };
    });

    const first = await syncUeaApplets();
    expect(first).toEqual(['peers.storefront']);
    expect(AppletManager.getInstance().getAppletInfo(failingId)).toBeUndefined();

    // A failed projection is not signature-cached, so the periodic/event
    // reconcile retries the failed record instead of pinning the gap.
    const second = await syncUeaApplets();
    expect(second).toEqual(['peers.storefront']);
    expect(apiMocks.resolveApplet.mock.calls.filter(([id]) => id === failingId)).toHaveLength(2);
  });

  it('withdraws UEA adoptions missing from records.json and forgets the install marker', async () => {
    const memory = new Map<string, string>();
    const localStorageStub = {
      getItem: (key: string) => (memory.has(key) ? memory.get(key)! : null),
      setItem: (key: string, value: string) => void memory.set(key, String(value)),
      removeItem: (key: string) => void memory.delete(key),
    };
    const originalWindow = (globalThis as { window?: unknown }).window;
    ;(globalThis as { window: unknown }).window = { localStorage: localStorageStub };
    try {
      const manager = AppletManager.getInstance();
      const removedId = 'peers.uninstalled-applet';
      const keptId = 'peers.kept-applet';
      manager.adoptInstalledApplet(`/uea/data/plugins/installed/${removedId}/rev-gone`, dashboardManifest(removedId));
      manager.adoptInstalledApplet(`/uea/data/plugins/installed/${keptId}/rev`, dashboardManifest(keptId));
      expect(manager.getAppletInfo(removedId)).toBeDefined();

      // records.json no longer contains the uninstalled id but still has the
      // kept one. The kept record resolves so adoption can run normally.
      apiMocks.listInstalled.mockResolvedValue([record({ id: keptId, revision: 'rev' })]);
      apiMocks.resolveApplet.mockResolvedValue({
        id: keptId,
        version: '0.1.0',
        pluginType: 'applet',
        state: 'enabled',
        directory: `/uea/data/plugins/installed/${keptId}/rev`,
        manifest: dashboardManifest(keptId),
      });

      await syncUeaApplets({ force: true });

      expect(manager.getAppletInfo(removedId)).toBeUndefined();
      expect(manager.listUeaAdoptedAppletIds()).not.toContain(removedId);
      expect(manager.getAppletInfo(keptId)).toBeDefined();
      expect(storeMocks.forgetLocalDevInstalledApplet).toHaveBeenCalledWith(removedId);
      expect(storeMocks.forgetLocalDevInstalledApplet).not.toHaveBeenCalledWith(keptId);
      expect(storeMocks.refresh).toHaveBeenCalled();
    } finally {
      ;(globalThis as { window?: unknown }).window = originalWindow;
    }
  });
});
