/**
 * Reusable mock host bridge for injected official applet bundles in the
 * prototype desktop shell. It mirrors the production
 * `peers-touch.applet.bridge` protocol and serves captured Station fixtures;
 * writes are acknowledged but never mutate real state.
 *
 * The shell owns window/chrome; this module only answers native module calls.
 */

export type AppletBridgeParams = Record<string, unknown>;
export type AppletBridgeResult = unknown;

export type AppletRequestJournalEntry = {
  appletId: string;
  method: string;
  path: string;
  body: unknown;
  status: number;
};

type Fixture = { method?: string; status: number; body: unknown };

export interface AppletHostBridge {
  readonly appletId: string;
  readonly sessionId: string;
  /** Installs the host call handler on a lynx-view element. */
  attach(view: LynxViewLike): void;
  /** Unregisters global state; called when the runtime unmounts. */
  dispose(): void;
  readonly journal: AppletRequestJournalEntry[];
}

export interface LynxViewLike {
  globalProps: Record<string, unknown>;
  url: string;
  onNativeModulesCall: (
    methodName: string,
    data: unknown,
    moduleName?: string,
  ) => unknown;
  sendGlobalEvent: (name: string, payload: unknown[]) => void;
}

const PROTOCOL = 'peers-touch.applet.bridge';
const ALICE_PTID =
  'ptid:v1:actor:peers:p:alice:1220335cefb992beb3b84285b25552110ec35cc91e823856f1f306cf9fbe28c67b29';

function resolveFixture(
  fixtures: Record<string, Fixture>,
  path: string,
  method = 'GET',
): Fixture | undefined {
  const clean = path.split('?')[0].replace(/\/+$/, '');
  const sameMethod = (key: string) => {
    const fx = fixtures[key];
    return fx && (fx.method ?? 'GET').toUpperCase() === method.toUpperCase() ? fx : undefined;
  };
  const exact = sameMethod(clean) ?? sameMethod(`${clean}/`);
  if (exact) return exact;
  if (method.toUpperCase() === 'GET') return fixtures[clean] ?? fixtures[`${clean}/`];
  return undefined;
}

/**
 * Create a bridge for one applet. Loads `applet.manifest.json` and
 * `fixtures.json` from the portal-served `/applets/<id>/` directory.
 */
export async function createAppletHostBridge(
  appletId: string,
): Promise<AppletHostBridge> {
  const bundleBase = `/applets/${appletId}`;
  const sessionId = `prototype-${appletId}`;

  const [manifestRes, fixtureRes] = await Promise.all([
    fetch(`${bundleBase}/applet.manifest.json`),
    fetch(`${bundleBase}/fixtures.json`),
  ]);
  if (!manifestRes.ok) throw new Error(`applet manifest ${manifestRes.status}`);
  const manifest = (await manifestRes.json()) as { name?: string; version?: string };
  const fixtures: Record<string, Fixture> = fixtureRes.ok ? await fixtureRes.json() : {};

  const storage = new Map<string, unknown>();
  const eventTopics = new Set<string>();
  const journal: AppletRequestJournalEntry[] = [];
  const globalKey = `__bridgeRequests_${appletId}`;
  const globalScope = window as unknown as Record<string, unknown>;
  globalScope[globalKey] = journal;

  let disposed = false;

  const respond = (method: string, params: AppletBridgeParams): AppletBridgeResult => {
    switch (method) {
      case 'app.getContext':
        return {
          appletId,
          appletName: manifest.name ?? appletId,
          appletVersion: manifest.version ?? null,
          sessionId,
          platform: 'desktop',
          runtime: 'lynx-web',
          bridgeProtocol: PROTOCOL,
          launchParams: {},
        };
      case 'app.getLaunchOptions':
        return {};
      case 'identity.get':
        return { subject: ALICE_PTID, role: 'owner' };
      case 'ui.setHeader':
        // The shell gantry owns header geometry in the integrated prototype;
        // accept the call without drawing a second header.
        return { ok: true };
      case 'lifecycle.reportReady':
      case 'ui.setNavigationBar':
      case 'ui.showToast':
      case 'device.vibrate':
      case 'telemetry.track':
        return { ok: true };
      case 'events.subscribe':
        eventTopics.add(String(params.topic ?? ''));
        return { ok: true };
      case 'events.unsubscribe':
        eventTopics.delete(String(params.topic ?? ''));
        return { ok: true };
      case 'device.getSafeArea':
        return { top: 0, right: 0, bottom: 0, left: 0 };
      case 'device.getWindowInfo':
        return {
          width: window.innerWidth,
          height: window.innerHeight,
          pixelRatio: window.devicePixelRatio || 1,
        };
      case 'clipboard.setText':
        return { ok: true };
      case 'clipboard.getText':
        return '';
      case 'storage.set':
        storage.set(String(params.key), params.value);
        return { ok: true };
      case 'storage.keys':
        return [...storage.keys()];
      case 'storage.getInfo':
        return { quotaBytes: 10485760, usedBytes: 0, keys: [...storage.keys()] };
      case 'network.request': {
        const path = String(params.path ?? '');
        const httpMethod = String(params.method ?? 'GET').toUpperCase();
        const fx = resolveFixture(fixtures, path, httpMethod);
        if (fx) {
          journal.push({ appletId, method: httpMethod, path, body: params.body, status: fx.status });
          return { status: fx.status, headers: { 'x-prototype-fixture': '1' }, body: fx.body };
        }
        const isListRead = /\/(list|stations|get|status)$/.test(path.replace(/\/+$/, ''));
        const status = 200;
        journal.push({ appletId, method: httpMethod, path, body: params.body, status });
        if (httpMethod !== 'GET' && isListRead) {
          return { status, headers: { 'x-prototype-generic': '1' }, body: { allowed: true, items: [] } };
        }
        return {
          status,
          headers: { 'x-prototype-generic': '1' },
          body: {
            allowed: true,
            ok: true,
            data: typeof params.body === 'object' && params.body ? params.body : {},
            id: `proto-${Date.now()}`,
          },
        };
      }
      case 'network.uploadBinary':
        journal.push({
          appletId,
          method: 'UPLOAD',
          path: String(params.path ?? ''),
          body: { fileName: params.fileName, bucketId: params.bucketId, sizeBytes: params.sizeBytes },
          status: 201,
        });
        return { status: 201, body: { allowed: true, data: { id: `proto-${Date.now()}`, sizeBytes: Number(params.sizeBytes ?? 0) } } };
      case 'file.pick':
        journal.push({ appletId, method: 'PICK', path: 'file.pick', body: params, status: 200 });
        // SDK FilePickResult: { files: PickedFile[] } with a sandbox path;
        // the host never exposes native absolute paths.
        return {
          files: [{
            name: 'prototype-sample.bin',
            mimeType: 'application/octet-stream',
            sizeBytes: 4096,
            path: 'prototype-sample.bin',
          }],
        };
      case 'file.write':
      case 'file.read':
      case 'file.list':
      case 'file.getInfo':
        return { ok: true, path: params.path ?? '.', content: '', exists: true };
      default:
        // Do not crash the bundle on unmodeled host methods.
        return { ok: true };
    }
  };

  return {
    appletId,
    sessionId,
    journal,
    attach(nextView) {
      nextView.globalProps = { appletId, sessionId, protocol: PROTOCOL };
      nextView.onNativeModulesCall = (methodName, data, moduleName) => {
        const d = (data ?? {}) as {
          method?: string;
          params?: AppletBridgeParams;
          requestId?: string;
        };
        const method = d.method ?? methodName;
        const params = d.params ?? {};
        try {
          const result = respond(method, params);
          if (method === 'lifecycle.reportReady' && !disposed) {
            nextView.sendGlobalEvent('applet.event', [{
              protocol: PROTOCOL,
              kind: 'event',
              appletId,
              sessionId,
              requestId: 'prototype-ready',
              topic: 'ready',
              payload: { sessionId, state: 'active' },
            }]);
          }
          return {
            protocol: PROTOCOL,
            kind: 'response',
            appletId,
            sessionId,
            requestId: d.requestId ?? 'prototype-request',
            ok: true,
            result,
          };
        } catch (error) {
          return {
            protocol: PROTOCOL,
            kind: 'response',
            appletId,
            sessionId,
            requestId: d.requestId ?? 'prototype-request',
            ok: false,
            error: {
              code: 'CAPABILITY_FAILED',
              message: error instanceof Error ? error.message : String(error),
            },
          };
        }
      };
      nextView.url = `${bundleBase}/main.web.bundle`;
    },
    dispose() {
      disposed = true;
      delete globalScope[globalKey];
    },
  };
}
