/**
 * Standard applet injection surface for the Prototype Portal.
 *
 * It mounts the *official built plugin frontend* (e.g. peers.dashboard
 * main.web.bundle) inside `@lynx-js/web-core` and serves a mock host bridge
 * that mirrors the production applet protocol. Design prototypes stay React
 * mock surfaces; this page validates the real shipped bundle against
 * fixture data — no parallel re-implementation of the plugin UI.
 */

import { installLynxWebFlexShimWhenReady } from '../../../shared/lynx-web-flex-shim';

type Fixture = { method?: string; status: number; body: unknown };

const params = new URLSearchParams(location.search);
const appletId = params.get('id') ?? 'peers.dashboard';
const bundleBase = `/applets/${appletId}`;
const protocol = 'peers-touch.applet.bridge';
const sessionId = `prototype-${appletId}`;
const ALICE_PTID = 'ptid:v1:actor:peers:p:alice:1220335cefb992beb3b84285b25552110ec35cc91e823856f1f306cf9fbe28c67b29';

const logEl = document.getElementById('log')!;
const badgeText = document.getElementById('badge-text')!;
const errorEl = document.getElementById('error')!;
const errorDetail = document.getElementById('error-detail')!;
const hostTitle = document.getElementById('host-title')!;
const hostSubtitle = document.getElementById('host-subtitle')!;
const hostActions = document.getElementById('host-actions')!;

const calls: Array<{ method: string; detail: string; tone: string }> = [];
function log(method: string, detail: string, tone: 'ok' | 'warn' | 'err' = 'ok') {
  calls.unshift({ method, detail, tone });
  if (calls.length > 60) calls.pop();
  logEl.innerHTML = calls
    .map((c) => `<div class="row ${c.tone}">${c.method} · ${c.detail}</div>`)
    .join('');
}
function fail(message: string, detail: unknown) {
  errorEl.style.display = 'grid';
  errorDetail.textContent = `${message}\n${typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2)}`;
  badgeText.textContent = 'injection failed';
}

document.getElementById('log-toggle')!.addEventListener('click', (e) => {
  (e.currentTarget as HTMLElement).textContent = logEl.classList.toggle('open') ? 'Hide log' : 'Bridge log';
});

let fixtures: Record<string, Fixture> = {};
try {
  const [manifestRes, fixtureRes] = await Promise.all([
    fetch(`${bundleBase}/applet.manifest.json`),
    fetch(`${bundleBase}/fixtures.json`),
  ]);
  if (!manifestRes.ok) throw new Error(`manifest ${manifestRes.status}`);
  const manifest = await manifestRes.json();
  if (fixtureRes.ok) fixtures = await fixtureRes.json();
  hostTitle.textContent = manifest.name ?? appletId;
  hostSubtitle.textContent = `v${manifest.version ?? '0.0.0'} · prototype bridge`;
} catch (error) {
  fail('Failed to load plugin manifest/fixtures', error);
  throw error;
}

function resolveFixture(path: string, method = 'GET'): Fixture | undefined {
  const clean = path.split('?')[0].replace(/\/+$/, '');
  const sameMethod = (key: string) => {
    const fx = fixtures[key];
    return fx && (fx.method ?? 'GET').toUpperCase() === method.toUpperCase() ? fx : undefined;
  };
  // Exact method match first. GET may fall back to a method-less/GET capture;
  // non-GET must not reuse a GET-only response (different semantics/shape).
  const exact = sameMethod(clean) ?? sameMethod(`${clean}/`);
  if (exact) return exact;
  if (method.toUpperCase() === 'GET') return fixtures[clean] ?? fixtures[`${clean}/`];
  return undefined;
}

function setHeader(p: Record<string, unknown>) {
  if (typeof p.title === 'string') hostTitle.textContent = p.title;
  if (typeof p.subtitle === 'string') hostSubtitle.textContent = p.subtitle;
  if (Array.isArray(p.actions)) {
    hostActions.innerHTML = '';
    for (const action of p.actions.slice(0, 8)) {
      if (!action || typeof action !== 'object') continue;
      const a = action as Record<string, unknown>;
      const btn = document.createElement('button');
      btn.className = `host-action${a.tone === 'primary' ? ' primary' : ''}`;
      btn.textContent = String(a.label ?? a.id ?? '');
      btn.disabled = Boolean(a.disabled);
      hostActions.appendChild(btn);
    }
  }
}

const storage = new Map<string, unknown>();
const eventTopics = new Set<string>();

/**
 * Every bridge request is journaled so acceptance probes can assert the exact
 * method/path/body the real bundle emits (UI wiring evidence). Read via
 * `window.__bridgeRequests` in CDP.
 */
type JournalEntry = { method: string; path: string; body: unknown; status: number };
const requestJournal: JournalEntry[] = [];
(window as Window & { __bridgeRequests?: JournalEntry[] }).__bridgeRequests = requestJournal;

function responseFor(method: string, p: Record<string, unknown>): unknown {
  switch (method) {
    case 'app.getContext':
      return { appletId, sessionId, platform: 'desktop', runtime: 'lynx-web', bridgeProtocol: protocol, launchParams: {} };
    case 'app.getLaunchOptions':
      return {};
    case 'identity.get':
      return { subject: ALICE_PTID, role: 'owner' };
    case 'ui.setHeader':
      setHeader(p);
      return { ok: true };
    case 'lifecycle.reportReady':
    case 'ui.setNavigationBar':
    case 'ui.showToast':
    case 'device.vibrate':
    case 'telemetry.track':
      return { ok: true };
    case 'events.subscribe':
      eventTopics.add(String(p.topic ?? ''));
      return { ok: true };
    case 'events.unsubscribe':
      eventTopics.delete(String(p.topic ?? ''));
      return { ok: true };
    case 'device.getSafeArea':
      return { top: 0, right: 0, bottom: 0, left: 0 };
    case 'device.getWindowInfo':
      return { width: window.innerWidth, height: window.innerHeight, pixelRatio: window.devicePixelRatio || 1 };
    case 'clipboard.setText':
      return { ok: true };
    case 'clipboard.getText':
      return '';
    case 'storage.set':
      storage.set(String(p.key), p.value);
      return { ok: true };
    case 'storage.keys':
      return [...storage.keys()];
    case 'storage.getInfo':
      return { quotaBytes: 10485760, usedBytes: 0, keys: [...storage.keys()] };
    case 'network.request': {
      const path = String(p.path ?? '');
      const httpMethod = String(p.method ?? 'GET').toUpperCase();
      const fx = resolveFixture(path, httpMethod);
      if (fx) {
        log('network.request', `${fx.status} ${path}`, fx.status >= 400 ? 'warn' : 'ok');
        requestJournal.push({ method: httpMethod, path, body: p.body, status: fx.status });
        return { status: fx.status, headers: { 'x-prototype-fixture': '1' }, body: fx.body };
      }
      // Write actions in the prototype mutate nothing; acknowledge so the UI
      // completes its success path. POST list-style reads get an empty item
      // envelope; unknown GET reads get a neutral empty envelope.
      const isListRead = /\/(list|stations|get|status)$/.test(path.replace(/\/+$/, ''));
      const status = 200;
      log('network.request', `${httpMethod} ${path} (generic)`, 'warn');
      requestJournal.push({ method: httpMethod, path, body: p.body, status });
      if (httpMethod !== 'GET' && isListRead) {
        return { status, headers: { 'x-prototype-generic': '1' }, body: { allowed: true, items: [] } };
      }
      return {
        status,
        headers: { 'x-prototype-generic': '1' },
        body: { allowed: true, ok: true, data: { ...(typeof p.body === 'object' && p.body ? p.body : {}) }, id: `proto-${Date.now()}` },
      };
    }
    case 'network.uploadBinary':
      log('network.uploadBinary', String(p.path ?? 'object'), 'ok');
      return { status: 201, body: { allowed: true, data: { id: `proto-${Date.now()}`, sizeBytes: Number(p.sizeBytes ?? 0) } } };
    case 'file.pick':
      // SDK FilePickResult: { files: PickedFile[] } with a sandbox path.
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
      return { ok: true, path: p.path ?? '.', content: '', exists: true };
    default:
      // Do not crash the official bundle on methods the prototype host does not
      // model; record them so the gap is visible in the bridge log.
      log(method, 'unimplemented in prototype host', 'warn');
      return { ok: true };
  }
}

async function mount() {
  await import('@lynx-js/web-core/client');
  await customElements.whenDefined('lynx-view');
  await new Promise((r) => setTimeout(r, 300));

  const view = document.getElementById('lynx') as unknown as {
    url: string;
    globalProps: Record<string, unknown>;
    onNativeModulesCall: (methodName: string, data: unknown, moduleName?: string) => unknown;
    sendGlobalEvent: (name: string, payload: unknown[]) => void;
  };
  view.globalProps = { appletId, sessionId, protocol };
  view.onNativeModulesCall = (methodName, data, moduleName) => {
    const d = (data ?? {}) as { method?: string; params?: Record<string, unknown>; requestId?: string };
    const method = d.method ?? methodName;
    const params = d.params ?? {};
    try {
      const result = responseFor(method, params);
      if (method === 'lifecycle.reportReady') {
        const event = {
          protocol, kind: 'event', appletId, sessionId,
          requestId: 'prototype-ready', topic: 'ready', payload: { sessionId, state: 'active' },
        };
        view.sendGlobalEvent('applet.event', [event]);
      }
      return {
        protocol, kind: 'response', appletId, sessionId,
        requestId: d.requestId ?? 'prototype-request', ok: true, result,
      };
    } catch (error) {
      log(method, error instanceof Error ? error.message : String(error), 'err');
      return {
        protocol, kind: 'response', appletId, sessionId,
        requestId: d.requestId ?? 'prototype-request', ok: false,
        error: { code: 'CAPABILITY_FAILED', message: error instanceof Error ? error.message : String(error) },
      };
    }
  };
  installLynxWebFlexShimWhenReady(view as unknown as HTMLElement);
  view.url = `${bundleBase}/main.web.bundle`;
  // Re-apply after the bundle mount; the shadow root is stable but guard the
  // case where the element re-creates it during navigation.
  window.setTimeout(() => installLynxWebFlexShimWhenReady(view as unknown as HTMLElement), 500);
  badgeText.textContent = `official bundle injected · ${appletId}`;
  log('mount', `lynx-view url=${view.url}`);
}

window.addEventListener('error', (e) => fail('runtime error', e.message));
window.addEventListener('unhandledrejection', (e) => fail('unhandled rejection', e.reason));

await mount();

export {};
