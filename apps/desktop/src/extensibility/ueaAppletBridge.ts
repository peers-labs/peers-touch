/**
 * Bridge between the UEA install kernel (`plugins/records.json`, the install
 * SoT) and the legacy applet runtime (`AppletManager` + `useAppletsStore`).
 *
 * The kernel materialises packages under `<data>/plugins/installed/...`; the
 * Desktop applet page (`AppletsPage` → `AppletRuntimePage` → `LynxContainer`)
 * only resolves manifests registered with `AppletManager`. Without this bridge
 * a successfully installed + enabled UEA applet is invisible and cannot be
 * opened (the C6 macOS acceptance found exactly this gap).
 *
 * The bridge is idempotent and best-effort: a single malformed/unsupported
 * record is logged and skipped, never blocking the other applets.
 */
import AppletManager from '../applet/AppletManager';
import { useAppletsStore } from '../store/applets';
import { extensibilityApi } from './api';
import { log } from '../utils/logger';

let syncInFlight: Promise<string[]> | null = null;

export async function syncUeaApplets(): Promise<string[]> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    let records;
    try {
      records = await extensibilityApi.listInstalled();
    } catch (error) {
      log.warn('uea-applet-bridge', 'list installed plugins failed', error);
      return [];
    }

    const adopted: string[] = [];
    for (const record of records) {
      if (record.plugin_type !== 'applet' && record.plugin_type !== 'storefront') continue;
      if (record.state !== 'enabled') continue;
      try {
        const resolved = await extensibilityApi.resolveApplet(record.id);
        if (!resolved.manifest) {
          log.warn('uea-applet-bridge', `missing manifest for ${record.id}`);
          continue;
        }
        AppletManager.getInstance().adoptInstalledApplet(resolved.directory, resolved.manifest);
        adopted.push(record.id);
      } catch (error) {
        log.warn('uea-applet-bridge', `adopt ${record.id} failed`, error);
      }
    }

    if (adopted.length > 0) {
      log.info('uea-applet-bridge', 'adopted installed UEA applets into runtime catalog', { adopted });
      await useAppletsStore.getState().refresh();
      // The UEA kernel already recorded explicit enable/consent; mark the local
      // projection as installed so the Applets page offers Open rather than a
      // second install. `installApplet` is the supported local-dev state transition.
      for (const id of adopted) {
        const target = [...useAppletsStore.getState().applets, ...useAppletsStore.getState().catalogApplets]
          .find((info) => info.manifest.id === id);
        if (target?.source === 'local-dev' && target.status !== 'active') {
          try {
            await useAppletsStore.getState().installApplet(id);
          } catch (error) {
            log.warn('uea-applet-bridge', `mark ${id} installed failed`, error);
          }
        }
      }
    }
    return adopted;
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}
