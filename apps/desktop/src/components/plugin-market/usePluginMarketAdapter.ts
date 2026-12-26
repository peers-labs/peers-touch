import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { CompositeTranslate } from '@peers-touch/ui-composite';
import type {
  MarketPluginRow,
  MarketSourceOption,
  PluginMarketIntents,
  PluginMarketModel,
} from '@peers-touch/ui-composite/plugin-market';

import { extensibilityApi, type SourceRecord, type StoreCatalogEntry } from '../../extensibility/api';
import { useInstalledPlugins } from '../../extensibility/useInstalledPlugins';
import { syncUeaApplets } from '../../extensibility/ueaAppletBridge';
import { useAppletsStore } from '../../store/applets';
import { useAppletReturn } from '../../store/appletReturn';
import { toggleRailPin } from '../../store/railPins';
import { useScopedFeedback } from '../../hooks/useAppFeedback';
import type { Navigation } from '../../types/navigation';
import { api } from '../../services/desktop_api';
import { resolveStationDashboardUrl } from '../../services/stationDashboard';
import { mergeBuiltinApplets } from '../settings/installedGroups';
import {
  OFFICIAL_SOURCE_ID,
} from '../settings/PluginSourcesSection';
import {
  PLUGIN_MARKET_ROUTE,
  STATION_DASHBOARD_APPLET_ID,
  consumeMarketSourceRequest,
  buildDashboardLauncherCard,
  buildLauncherCards,
  ensureOfficialSource,
  installLocatorForRow,
  isStoreProviderRecord,
  projectMarketCatalog,
  projectMarketSource,
  withDashboardLauncherCard,
  type MarketProjectionCopy,
} from './pluginMarketProjection';

/** Cross-surface signal the Settings Extensions panels dispatch after a mutation. */
const PLUGINS_CHANGED_EVENT = 'pt:plugins-changed';

function notifyPluginsChanged(): void {
  try {
    window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
  } catch {
    // Non-browser/test environments have no window event target.
  }
}

/** Load native plugin sources through the same command as Settings → Sources. */
function usePluginSources() {
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    extensibilityApi
      .listSources()
      .then((next) => {
        if (!cancelled) {
          setSources(next);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  return { sources, loading, error, refresh };
}

/**
 * Discover plugins advertised inside registered source taps via the kernel
 * read model. A missing command (older shell) or an unreachable tap degrades to
 * an empty catalog; installed records and bundled applets still render.
 */
function useSourceStoreEntries() {
  const [entries, setEntries] = useState<StoreCatalogEntry[]>([]);
  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    extensibilityApi
      .listStoreEntries()
      .then((next) => {
        if (!cancelled) setEntries(Array.isArray(next) ? next : []);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  return { entries, refresh };
}

export interface PluginMarketAdapter {
  readonly model: PluginMarketModel;
  readonly intents: PluginMarketIntents;
  readonly t: CompositeTranslate;
  readonly initialView: 'apps' | 'market';
}

/**
 * Desktop host assembly for the promoted {@link PluginMarketSurface}.
 *
 * Data SoT: `useInstalledPlugins` (records.json via Tauri) +
 * `extensibility_list_sources` + the legacy runtime applet store for bundled
 * built-ins. Side effects call the same extensibility commands as Settings →
 * Extensions and refresh the shared inventory.
 */
export function usePluginMarketAdapter(navigation: Navigation): PluginMarketAdapter {
  const { t } = useTranslation('pluginMarket');
  const { t: settingsT } = useTranslation('settings');
  const feedback = useScopedFeedback();

  const { records, loading: recordsLoading, error: recordsError, refresh: refreshRecords } =
    useInstalledPlugins();
  const {
    sources: sourceRecords,
    refresh: refreshSources,
  } = usePluginSources();
  const { entries: sourceEntries, refresh: refreshSourceEntries } = useSourceStoreEntries();
  const runtimeApplets = useAppletsStore((state) => state.applets);
  const catalogApplets = useAppletsStore((state) => state.catalogApplets);
  const installRuntimeApplet = useAppletsStore((state) => state.installApplet);
  const uninstallRuntimeApplet = useAppletsStore((state) => state.uninstallApplet);
  const refreshRuntimeApplets = useAppletsStore((state) => state.refresh);

  // Re-project the applet catalog on open so download-only entries and the
  // present/installed partition reflect the current Station + local state.
  useEffect(() => {
    void refreshRuntimeApplets();
  }, [refreshRuntimeApplets]);

  // A Settings source row can request the market focused on that source.
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(
    () => consumeMarketSourceRequest(),
  );
  // The composite owns the apps-vs-market view; track it here so an applet
  // launched after install (or from the apps home) can return to the same view.
  // A market restored via initialView (return from an applet) must seed the
  // ref too, otherwise the next launch would be misrecorded as apps home.
  const initialViewRef = useRef<'apps' | 'market' | null>(null);
  if (initialViewRef.current === null) {
    initialViewRef.current = useAppletReturn.getState().consumePluginView() ?? 'apps';
  }
  const marketViewRef = useRef(initialViewRef.current === 'market');
  // The Dashboard tile appears only when a bound, reachable Station route
  // resolves a dashboard URL. Resolved at mount (and after plugin mutations can
  // change station state) through the same projection as the runtime page.
  const [dashboardUrl, setDashboardUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.stationList()
      .then((registry) => {
        if (!cancelled) setDashboardUrl(resolveStationDashboardUrl(registry));
      })
      .catch(() => {
        // No Station binding / host unavailable: the Dashboard tile stays hidden.
        if (!cancelled) setDashboardUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshAll = useCallback(() => {
    refreshRecords();
    refreshSources();
    refreshSourceEntries();
  }, [refreshRecords, refreshSources, refreshSourceEntries]);

  // Stay fresh when Settings → Extensions (or another surface) mutates plugins.
  useEffect(() => {
    const handleChanged = () => refreshAll();
    window.addEventListener(PLUGINS_CHANGED_EVENT, handleChanged);
    return () => window.removeEventListener(PLUGINS_CHANGED_EVENT, handleChanged);
  }, [refreshAll]);

  const marketT = useCallback<CompositeTranslate>(
    (key, options) => t(key, { ...(options ?? {}) }),
    [t],
  );

  const copy = useMemo<MarketProjectionCopy>(() => ({
    installedTagline: t('apps.installedFallbackTagline'),
    builtinTagline: t('apps.builtinTagline'),
    availableTagline: t('apps.availableTagline'),
    unknownAuthor: t('market.authorUnknown'),
    groupApplet: t('market.kind.applet'),
    groupAgent: t('market.kind.agent'),
    officialStorefrontName: t('market.officialStorefront.name'),
    officialStorefrontTagline: t('market.officialStorefront.tagline'),
    officialAuthor: t('market.spec.author'),
  }), [t]);

  // Authoritative inventory: UEA records plus bundled runtime applets that
  // have no records row (Note/Atelier/Hello). UEA ids win.
  const rows = useMemo(
    () => mergeBuiltinApplets(records, runtimeApplets),
    [records, runtimeApplets],
  );

  const sourceOptions = useMemo<MarketSourceOption[]>(
    () => ensureOfficialSource(sourceRecords.map(projectMarketSource)),
    [sourceRecords],
  );

  // The effective selection follows the user's choice while it still exists;
  // otherwise it derives the first available source (e.g. after a source is
  // removed in Settings). Deriving avoids a setState-in-effect sync.
  const activeSourceId = useMemo(
    () => (
      selectedSourceId
      && sourceOptions.some((source) => source.id === selectedSourceId)
        ? selectedSourceId
        : sourceOptions[0]?.id ?? OFFICIAL_SOURCE_ID
    ),
    [selectedSourceId, sourceOptions],
  );

  const sourceNames = useMemo(
    () => new Map(sourceRecords.map((source) => [source.id, source.name])),
    [sourceRecords],
  );

  // Present runtime applets (`applets`) and download-only catalog entries
  // (`catalogApplets`) are disjoint partitions; merge with present entries
  // winning if a future store change ever overlaps them.
  const runtimeAll = useMemo(() => {
    const byId = new Map<string, (typeof runtimeApplets)[number]>();
    for (const applet of catalogApplets) byId.set(applet.manifest.id, applet);
    for (const applet of runtimeApplets) byId.set(applet.manifest.id, applet);
    return Array.from(byId.values());
  }, [runtimeApplets, catalogApplets]);

  const runtimeById = useMemo(
    () => new Map(runtimeAll.map((applet) => [applet.manifest.id, applet])),
    [runtimeAll],
  );

  // Truthful install state: UEA records + present runtime applets are Open;
  // bundled applets are non-removable; catalog-only applets show Install.
  const marketCatalog = useMemo(
    () => projectMarketCatalog({
      records,
      sourceNames,
      runtimeApplets: runtimeAll,
      sourceEntries,
      copy,
    }),
    [records, sourceNames, runtimeAll, sourceEntries, copy],
  );
  const installed = marketCatalog.installed;

  const launcher = useMemo(() => {
    const projected = buildLauncherCards(rows, copy);
    if (!dashboardUrl) return projected;
    // The Apps home lists every installed launchable app; the resolved Station
    // dashboard leads the row and its record-backed alias is de-duplicated.
    return {
      ...projected,
      applets: withDashboardLauncherCard(
        projected.applets,
        buildDashboardLauncherCard(t('dashboard.name'), t('dashboard.tagline')),
      ),
    };
  }, [rows, copy, dashboardUrl, t]);

  const catalogPlugins = marketCatalog.plugins;

  const catalogStatus = recordsLoading
    ? 'loading'
    : recordsError
      ? 'error'
      : 'ready';

  const model = useMemo<PluginMarketModel>(() => ({
    spec: {
      name: t('market.spec.name'),
      version: t('market.spec.version'),
      author: t('market.spec.author'),
      tagline: t('market.spec.tagline'),
      searchPlaceholder: t('market.spec.searchPlaceholder'),
    },
    sources: sourceOptions,
    defaultSourceId: sourceOptions[0]?.id ?? OFFICIAL_SOURCE_ID,
    activeSourceId,
    catalog: { status: catalogStatus, plugins: catalogPlugins },
    installed,
    launcher,
    showCatalogBar: false,
  }), [
    t,
    sourceOptions,
    activeSourceId,
    catalogStatus,
    catalogPlugins,
    installed,
    launcher,
  ]);

  const openApplet = useCallback(async (pluginId: string) => {
    // The intrinsic Station dashboard is hosted by the web-spa WebRenderer in
    // the applet runtime route; it is neither an external link nor a Lynx app.
    if (pluginId === STATION_DASHBOARD_APPLET_ID) {
      useAppletReturn.getState().record(pluginId, {
        kind: 'plugins',
        view: marketViewRef.current ? 'market' : 'apps',
      });
      navigation.navigateTo(`applet:${STATION_DASHBOARD_APPLET_ID}`);
      return;
    }
    const record = records.find((item) => item.id === pluginId);
    // A store-protocol package is a market provider, not a launchable app.
    // On Desktop the promoted in-shell market is its surface, so never open
    // the standalone Lynx storefront runtime from the intrinsic module.
    if (record && isStoreProviderRecord(record)) {
      navigation.navigateTo(PLUGIN_MARKET_ROUTE);
      return;
    }
    // Non-applet capabilities (skill/mcp/agent/provider) are not launchable
    // surfaces; their lifecycle lives in Settings → Extensions.
    if (record && record.plugin_type !== 'applet') {
      navigation.navigateToSettings('extensions');
      return;
    }
    // Install lands in `installed` and is never implicitly enabled. An explicit
    // Open is the owner consent to enable a fresh (or disabled) applet, matching
    // the Settings enable → project → open sequence. Bundled built-ins have no
    // UEA row and are always launchable.
    if (record && record.state !== 'enabled') {
      try {
        await extensibilityApi.setState(pluginId, 'enabled');
        await refreshRecords();
        await syncUeaApplets({ force: true }).catch(() => undefined);
        notifyPluginsChanged();
      } catch {
        feedback.error(settingsT('settings.extensions.lifecycleFailed'));
        return;
      }
    } else {
      try {
        await syncUeaApplets();
      } catch {
        // The runtime bridge is idempotent; navigation still proceeds and the
        // runtime page resolves the manifest itself.
      }
    }
    useAppletReturn.getState().record(pluginId, {
      kind: 'plugins',
      view: marketViewRef.current ? 'market' : 'apps',
    });
    navigation.navigateTo(`applet:${pluginId}`);
  }, [feedback, navigation, records, refreshRecords, settingsT]);

  const uninstallPlugin = useCallback(async (id: string, deleteData: boolean) => {
    const isUeaRecord = records.some((record) => record.id === id);
    const runtime = runtimeById.get(id);
    const name = records.find((record) => record.id === id)?.name
      ?? catalogPlugins.find((plugin) => plugin.id === id)?.name
      ?? id;
    try {
      // Legacy/Station/local runtime applets uninstall through the applet
      // store seam, not the UEA extensibility command. Shell built-ins hide
      // their action; the store also no-ops them defensively.
      if (runtime && !isUeaRecord) {
        await uninstallRuntimeApplet(id);
        await refreshRecords();
        notifyPluginsChanged();
        feedback.success(t('market.toast.uninstalled', { name }));
        return;
      }
      await extensibilityApi.uninstall(id);
      await refreshAll();
      await syncUeaApplets({ force: true }).catch(() => undefined);
      notifyPluginsChanged();
      feedback.success(t('market.toast.uninstalled', { name }));
    } catch {
      feedback.error(settingsT('settings.extensions.lifecycleFailed'));
    }
    // `deleteData` is retained for the host data-retention seam; the current
    // extensibility uninstall command removes the package and its projection.
    void deleteData;
  }, [catalogPlugins, feedback, records, refreshAll, refreshRecords, runtimeById, settingsT, t, uninstallRuntimeApplet]);

  const installPlugin = useCallback(async (plugin: MarketPluginRow) => {
    // Catalog-only runtime applets download through the applet store seam.
    // UEA-owned ids already render Open, so an Install press here is always
    // a not-yet-downloaded runtime entry or a source/locator package.
    const runtime = runtimeById.get(plugin.id);
    const isUeaRecord = records.some((record) => record.id === plugin.id);
    if (runtime && !isUeaRecord) {
      await installRuntimeApplet(plugin.id);
      await refreshRecords();
      notifyPluginsChanged();
      return;
    }
    const locator = plugin.installLocator ?? installLocatorForRow(plugin);
    if (!locator) throw new Error(`No shell install locator for ${plugin.id}`);
    // The pinned tap may have been removed in Settings; re-pin it before the
    // source-id install (the command requires a registered source).
    if (locator.sourceId === OFFICIAL_SOURCE_ID
      && !sourceRecords.some((source) => source.id === OFFICIAL_SOURCE_ID)) {
      await extensibilityApi.restoreOfficialSource();
      refreshSources();
    }
    await extensibilityApi.installFromSource(locator.sourceId, locator.subdir);
    await refreshAll();
    await syncUeaApplets().catch(() => undefined);
    notifyPluginsChanged();
  }, [
    installRuntimeApplet,
    records,
    refreshAll,
    refreshRecords,
    refreshSources,
    runtimeById,
    sourceRecords,
  ]);

  const addSource = useCallback(async (name: string, rawUrl: string) => {
    try {
      const record = await extensibilityApi.registerSource({
        name: name.trim() || new URL(rawUrl).hostname,
        locator: rawUrl.trim(),
      });
      await refreshSources();
      notifyPluginsChanged();
      return { ok: true as const, source: projectMarketSource(record) };
    } catch {
      feedback.error(settingsT('settings.extensions.sourcesAddFailed'));
      return { ok: false as const };
    }
  }, [feedback, refreshSources, settingsT]);

  const intents = useMemo<PluginMarketIntents>(() => ({
    onOpenAgentHome: () => navigation.navigateTo('agent'),
    onOpenApp: (id) => { void openApplet(id); },
    onBrowseMarket: () => { marketViewRef.current = true; },
    onBackToApps: () => { marketViewRef.current = false; },
    onSourceChange: (id) => setSelectedSourceId(id),
    onRetryCatalog: refreshAll,
    onInstall: installPlugin,
    onUninstall: (id, options) => { void uninstallPlugin(id, options.deleteData); },
    onAddSource: addSource,
    onAddSourceInSettings: () => navigation.navigateToSettings('extensions'),
    onTogglePin: (pin) => {
      toggleRailPin({
        id: pin.id,
        name: pin.name,
        label: pin.label,
        hue: pin.hue,
        category: pin.category,
      });
    },
  }), [
    navigation,
    openApplet,
    refreshAll,
    installPlugin,
    uninstallPlugin,
    addSource,
  ]);

  return { model, intents, t: marketT, initialView: initialViewRef.current };
}
