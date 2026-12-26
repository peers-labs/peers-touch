/**
 * Bridge between the UEA install kernel (`plugins/records.json`, the install
 * SoT) and the legacy applet runtime (`AppletManager` + `useAppletsStore`).
 *
 * The kernel materialises packages under `<data>/plugins/installed/...`; the
 * Desktop applet surface (`AppletRuntimePage` → `LynxContainer`, opened at
 * `applet:<id>` from Storefront/Settings → Extensions)
 * only resolves manifests registered with `AppletManager`. Without this bridge
 * a successfully installed + enabled UEA applet is invisible and cannot be
 * opened (the C6 macOS acceptance found exactly this gap).
 *
 * The bridge is idempotent and best-effort: a single malformed/unsupported
 * record is logged and skipped, never blocking the other applets.
 *
 * Continuous ownership lives in `appletsRuntime` (bootstrap + periodic/event
 * reconcile + page acquire), not in component mount effects. The signature
 * cache makes those frequent reconcile calls cheap: an unchanged enabled
 * projection skips per-record IPC and preference writes until records change
 * or a caller passes `force`.
 */
import AppletManager from '../applet/AppletManager';
import { useAppletsStore } from '../store/applets';
import { extensibilityApi, type InstalledRecord } from './api';
import { log } from '../utils/logger';

let syncInFlight: Promise<string[]> | null = null;
let appliedSignature: string | null = null;
let appliedIds: string[] = [];

/**
 * Project every enabled UEA applet/storefront record into the legacy catalog.
 *
 * @param options.force Re-resolve and re-adopt even when the eligible records
 * have not changed (used by explicit owner actions).
 * @returns The adopted plugin ids for this run (cached ids on a no-change run).
 */
export async function syncUeaApplets(options: { force?: boolean } = {}): Promise<string[]> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    let records: InstalledRecord[];
    try {
      records = await extensibilityApi.listInstalled();
    } catch (error) {
      log.warn('uea-applet-bridge', 'list installed plugins failed', error);
      return [];
    }

    // Withdraw UEA projections whose kernel record is gone (uninstalled).
    // records.json is the install SoT; without this the legacy imported
    // catalog keeps the dead applet entry and Open fails integrity validation
    // once the materialised revision directory is removed. This runs before
    // the signature cache so a stale projection is pruned even on a no-change
    // eligible signature.
    const manager = AppletManager.getInstance();
    const presentIds = new Set(records.map((record) => record.id));
    const removed: string[] = [];
    for (const adoptedId of manager.listUeaAdoptedAppletIds()) {
      if (presentIds.has(adoptedId)) continue;
      try {
        const didRemove = await manager.removeAdoptedApplet(adoptedId);
        if (!didRemove) continue;
        removed.push(adoptedId);
        useAppletsStore.getState().forgetLocalDevInstalledApplet(adoptedId);
      } catch (error) {
        log.warn('uea-applet-bridge', `withdraw ${adoptedId} failed`, error);
      }
    }

    const eligible = records.filter(
      (record) =>
        (record.plugin_type === 'applet' || record.plugin_type === 'storefront')
        && record.state === 'enabled',
    );
    const signature = JSON.stringify(
      eligible.map((record) => [record.id, record.revision, record.dir, record.state]),
    );
    if (!options.force && signature === appliedSignature && removed.length === 0) return appliedIds;

    const adopted: string[] = [];
    let failures = 0;
    for (const record of eligible) {
      try {
        const resolved = await extensibilityApi.resolveApplet(record.id);
        if (!resolved.manifest) {
          log.warn('uea-applet-bridge', `missing manifest for ${record.id}`);
          failures += 1;
          continue;
        }
        manager.adoptInstalledApplet(resolved.directory, resolved.manifest);
        adopted.push(record.id);
      } catch (error) {
        failures += 1;
        log.warn('uea-applet-bridge', `adopt ${record.id} failed`, error);
      }
    }

    if (adopted.length > 0 || removed.length > 0) {
      log.info('uea-applet-bridge', 'reconciled UEA applets into runtime catalog', { adopted, removed });
      await useAppletsStore.getState().refresh();
      // The UEA kernel already recorded explicit enable/consent; mark the local
      // projection as installed so the Applets page offers Open rather than a
      // second install. `installApplet` is the supported local-dev state transition.
      for (const id of adopted) {
        const target = [...useAppletsStore.getState().applets, ...useAppletsStore.getState().catalogApplets]
          .find((info) => info.manifest.id === id);
        // Only the legacy `available` projection lacks the local-dev install
        // marker. `installed`/`active` already carry it, so re-running the
        // transition would trigger a redundant store refresh.
        if (target?.source === 'local-dev' && target.status === 'available') {
          try {
            await useAppletsStore.getState().installApplet(id);
          } catch (error) {
            log.warn('uea-applet-bridge', `mark ${id} installed failed`, error);
          }
        }
      }
    }

    // Cache only a fully successful projection so a transient resolve/IPC
    // failure is retried by the next reconcile instead of being pinned.
    if (failures === 0) {
      appliedSignature = signature;
      appliedIds = adopted;
    }
    return adopted;
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}

/** Test/reset aid: drop the cached projection signature between scenarios. */
export function _resetUeaAppletBridgeCacheForTests(): void {
  appliedSignature = null;
  appliedIds = [];
  syncInFlight = null;
}
