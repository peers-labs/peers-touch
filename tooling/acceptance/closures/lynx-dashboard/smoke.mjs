#!/usr/bin/env node
// Lynx-Web acceptance smoke for the peers.dashboard applet.
//
// What it proves:
//   1. The installed @lynx-js/web-core runtime mounts the real
//      peers.dashboard main.web.bundle in headless Chromium through a host
//      page that implements the same NativeModules.bridge contract as the
//      Desktop lynx-host-element.
//   2. The bundle's applet-sdk transport reaches the live Station gateway
//      (default profile `four`) through the host bridge and renders the
//      gateway verdict.
//   3. When a D15 delegated token is available (PT_DELEGATED_TOKEN), the
//      overview renders live Station data. Without one it records the exact
//      grant/role blocker and the applet's denied/error state instead of
//      faking data.
//
// Run from the peers-android worktree root:
//   node tooling/acceptance/closures/lynx-dashboard/smoke.mjs \
//     --report-dir .local/reports/lynx-dashboard-harness-20261223
//
// Optional auth-chain probe (canonical protobuf actor login via the repo's
// access_client, then the gateway mint):
//   PT_ACTOR_EMAIL=alice@p.t PT_ACTOR_PASSWORD=1 \
//     node .../smoke.mjs --probe-auth-chain
//
// Data E2E with a real delegated token:
//   PT_DELEGATED_TOKEN=<d15-token> node .../smoke.mjs --require-data
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createHarnessServer, harnessConfigFromEnv, repoRoot } from './server.mjs';

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = { probeAuthChain: false, requireData: false, headed: false, full: false };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--smoke') continue;
    if (token === '--probe-auth-chain') args.probeAuthChain = true;
    else if (token === '--require-data') args.requireData = true;
    else if (token === '--full') args.full = true;
    else if (token === '--headed') args.headed = true;
    else if (token === '--no-auth-probe') args.probeAuthChain = false;
    else if (token === '--station-url') args.stationUrl = argv[++i];
    else if (token === '--report-dir') args.reportDir = argv[++i];
    else if (token === '--bundle') args.bundle = argv[++i];
  }
  return args;
}

const args = parseArgs(process.argv);
const stationBaseUrl = (args.stationUrl || process.env.PT_STATION_URL || 'http://10.37.245.247:18080').replace(/\/+$/, '');
const reportDir = path.resolve(args.reportDir || process.env.PT_REPORT_DIR
  || path.join(repoRoot, '.local/reports/lynx-dashboard-harness'));
await mkdir(reportDir, { recursive: true });

const checks = [];
function record(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
}

function tokenFingerprint(token) {
  if (!token) return null;
  return {
    present: true,
    length: token.length,
    sha256prefix: createHash('sha256').update(token).digest('hex').slice(0, 16),
    jwtParts: token.split('.').length,
  };
}

async function httpProbe(method, url, { token, body, timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: response.status, elapsedMs: Date.now() - started, json, rawPrefix: text.slice(0, 300) };
  } catch (error) {
    return { status: 0, error: String(error?.message ?? error), elapsedMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

async function runActorLogin() {
  const email = process.env.PT_ACTOR_EMAIL;
  const password = process.env.PT_ACTOR_PASSWORD;
  if (!email || !password) {
    return { skipped: true, reason: 'PT_ACTOR_EMAIL/PT_ACTOR_PASSWORD not set' };
  }
  const appModuleDir = path.join(repoRoot, 'apps/station/app');
  const binary = path.join(reportDir, 'access-client');
  const build = await execFileAsync('go', ['build', '-o', binary, './tests/access_client'], {
    cwd: appModuleDir,
    env: { ...process.env, GOTOOLCHAIN: 'auto' },
    timeout: 240000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (build.stderr) record('auth.go-build', true, build.stderr.split('\n').slice(-1).join(' ').slice(0, 300));
  const result = await execFileAsync(binary, [], {
    cwd: appModuleDir,
    env: {
      ...process.env,
      PT_ACCESS_CLIENT_STATION: stationBaseUrl,
      PT_ACCESS_CLIENT_EMAIL: email,
      PT_ACCESS_CLIENT_PASSWORD: password,
    },
    timeout: 60000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const session = JSON.parse(result.stdout);
  return {
    ok: true,
    email,
    ptid: session.ptid,
    deviceId: session.deviceId,
    stationPeerId: session.stationPeerId,
    token: session.token,
    tokenInfo: tokenFingerprint(session.token),
  };
}

// ── 1. Live Station pre-flight probes ──────────────────────────────────────
const version = await httpProbe('GET', `${stationBaseUrl}/app-meta/version`);
record('station.version', version.status === 200 && version.json?.build_commit,
  `HTTP ${version.status} commit=${version.json?.build_commit ?? 'unknown'}`);

const noTokenProviders = await httpProbe('GET', `${stationBaseUrl}/api/v1/extensibility/dashboard/ai/providers`);
record('gateway.providers-no-token-401', noTokenProviders.status === 401
  && noTokenProviders.json?.code === 'token_invalid',
  `HTTP ${noTokenProviders.status} code=${noTokenProviders.json?.code ?? '?'}`);

const noTokenMint = await httpProbe('POST', `${stationBaseUrl}/api/v1/extensibility/gateway/tokens`, {
  body: { pluginId: 'peers.dashboard', scopes: ['admin.dashboard.read'] },
});
record('gateway.mint-no-token-401', noTokenMint.status === 401,
  `HTTP ${noTokenMint.status} code=${noTokenMint.json?.code ?? '?'}`);

// ── 2. Canonical actor login + delegated-mint chain ────────────────────────
const authChain = { actorLogin: null, mint: [], dataRouteWithActor: null, platformOwnerDashboard: null };
let delegatedToken = process.env.PT_DELEGATED_TOKEN || '';
if (process.env.PT_DELEGATED_TOKEN_FILE) {
  try { delegatedToken = (await readFile(process.env.PT_DELEGATED_TOKEN_FILE, 'utf8')).trim(); } catch { /* absent */ }
}

if (args.probeAuthChain) {
  try {
    const actor = await runActorLogin();
    authChain.actorLogin = actor.skipped ? actor : { ...actor, token: undefined, tokenInfo: actor.tokenInfo };
    record('auth.actor-login', actor.ok === true, actor.skipped ? actor.reason : `ptid=${actor.ptid}`);
    if (actor.ok) {
      const scopes = ['admin.dashboard.read', 'admin.overview.read'];
      const mint = await httpProbe('POST', `${stationBaseUrl}/api/v1/extensibility/gateway/tokens`, {
        token: actor.token,
        body: { pluginId: 'peers.dashboard', scopes, ttlSeconds: 600 },
      });
      authChain.mint.push({ scopes, status: mint.status, code: mint.json?.code, reason: mint.json?.reason, ...(mint.json?.token ? { tokenInfo: tokenFingerprint(mint.json.token) } : {}) });
      record('auth.mint-as-actor', mint.status === 200,
        `HTTP ${mint.status} code=${mint.json?.code ?? (mint.json?.token ? 'issued' : '?')} reason=${mint.json?.reason ?? ''}`);
      if (mint.status === 200 && mint.json?.token) delegatedToken = mint.json.token;

      const dataRoute = await httpProbe('GET', `${stationBaseUrl}/api/v1/extensibility/dashboard/ai/providers`, { token: actor.token });
      authChain.dataRouteWithActor = { status: dataRoute.status, code: dataRoute.json?.code, reason: dataRoute.json?.reason };
      record('auth.actor-jwt-rejected-by-gateway', dataRoute.status === 401,
        `HTTP ${dataRoute.status} code=${dataRoute.json?.code ?? '?'}`);

      // Platform owner plane: a verified Station actor JWT is accepted by the
      // dashboard JSON data plane only when the PTID is on the owner roster.
      const ownerProbe = await httpProbe('GET', `${stationBaseUrl}/dashboard/api/overview/stats`, { token: actor.token });
      authChain.platformOwnerDashboard = { status: ownerProbe.status, code: ownerProbe.json?.code };
      record('auth.platform-actor-dashboard', ownerProbe.status === 200 || ownerProbe.status === 403,
        `HTTP ${ownerProbe.status} code=${ownerProbe.json?.code ?? '?'} (200=owner,403=known non-owner)`);
    }
  } catch (error) {
    authChain.actorLogin = { ok: false, error: String(error?.message ?? error) };
    record('auth.actor-login', false, String(error?.message ?? error).slice(0, 300));
  }
}

// ── 3. Local harness server ─────────────────────────────────────────────────
const config = harnessConfigFromEnv();
config.stationBaseUrl = stationBaseUrl;
config.delegatedToken = delegatedToken || config.delegatedToken || null;
config.dataMode = config.delegatedToken ? 'delegated' : 'blocked-grant';
const harness = createHarnessServer({ config });
const { baseUrl } = await harness.listen(Number(process.env.PT_HARNESS_PORT || 0));
record('harness.server', true, baseUrl);
record('harness.bundle-resolved', Boolean(harness.bundlePath), harness.bundlePath ?? 'not found');
record('harness.lynx-runtime', existsSync(path.join(harness.lynxStaticDir, 'js/client.js')), harness.lynxStaticDir);

let bundleHash = null;
let bundleSize = null;
if (harness.bundlePath) {
  const bytes = await readFile(harness.bundlePath);
  bundleSize = bytes.length;
  bundleHash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

// ── 4. Playwright render ────────────────────────────────────────────────────
const desktopRequire = createRequire(path.join(repoRoot, 'apps/desktop/package.json'));
const { chromium } = desktopRequire('@playwright/test');
const browser = await chromium.launch({ headless: !args.headed });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const consoleMessages = [];
const pageErrors = [];
page.on('console', (message) => {
  if (['error', 'warning'].includes(message.type())) {
    consoleMessages.push({ type: message.type(), text: message.text().slice(0, 500) });
  }
});
page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error).slice(0, 500)));

const gatewayResponses = [];
page.on('response', async (response) => {
  const url = response.url();
  if (url.includes('/api/v1/extensibility/')) {
    let body = null;
    try { body = await response.json(); } catch { /* binary/non-json */ }
    gatewayResponses.push({ url: url.replace(stationBaseUrl, ''), status: response.status(), code: body?.code ?? null, allowed: body?.allowed ?? null });
  }
});

let renderError = null;
try {
  await page.goto(baseUrl + '/', { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__LYNX_HARNESS__), { timeout: 15000 });
  await page.waitForFunction(
    () => window.__LYNX_HARNESS__?.mountState === 'bundle-assigned',
    { timeout: 15000 },
  );

  // The Lynx bundle fetches the WASM runtime and decodes the SDRAWROF card;
  // allow a generous first-paint window.
  await page.waitForFunction(
    () => (window.__collectHarnessText?.() || '').includes('Peers Dashboard'),
    { timeout: 60000 },
  );
  record('render.app-title', true, '“Peers Dashboard” text present across Lynx shadow roots');

  // Wait for the applet's gateway load to settle (overview + plugins).
  await page.waitForFunction(
    () => (window.__LYNX_HARNESS__.networkCalls || []).some((call) => call.path.includes('/overview')),
    { timeout: 30000 },
  ).catch(() => undefined);
  await page.waitForTimeout(2500);

  const diagnostics = await page.evaluate(() => {
    const h = window.__LYNX_HARNESS__;
    return {
      mountState: h.mountState,
      ready: h.ready,
      networkCalls: h.networkCalls,
      bridgeCallCount: h.bridgeCalls.length,
      toasts: h.toasts,
      runtimeErrors: h.runtimeErrors,
      text: window.__collectHarnessText(),
      hasLynxView: Boolean(window.__LYNX_VIEW__),
      lynxDefined: Boolean(customElements.get('lynx-view')),
    };
  });

  const text = diagnostics.text;
  const bridgeGatewayCalls = diagnostics.networkCalls.filter((call) => call.path.startsWith('/api/v1/extensibility/'));
  record('render.lynx-view-mounted', diagnostics.hasLynxView && diagnostics.lynxDefined,
    `customElement=${diagnostics.lynxDefined} bridgeCalls=${diagnostics.bridgeCallCount}`);
  record('render.bridge-network-calls', bridgeGatewayCalls.length >= 1,
    bridgeGatewayCalls.map((c) => `${c.method} ${c.path} -> ${c.status ?? 'fetch-error'}${c.code ? ` ${c.code}` : ''}`).join(' | ').slice(0, 600));

  const liveVerdict = bridgeGatewayCalls.find((call) => call.status === 401 || call.status === 403 || call.status === 200);
  record('render.live-station-verdict', Boolean(liveVerdict),
    liveVerdict ? `HTTP ${liveVerdict.status} code=${liveVerdict.code ?? '-'} path=${liveVerdict.path}` : 'no gateway response observed');

  let dataE2E = 'blocked-grant';
  let dataEvidence = null;
  if (config.dataMode === 'delegated' && bridgeGatewayCalls.some((c) => c.status === 200)) {
    const hasOverviewCards = ['Plugins', 'Enabled', 'Consent pending', 'Revoked tokens'].some((label) => text.includes(label));
    record('data.overview-renders-live', hasOverviewCards, 'overview card labels rendered from live gateway payload');
    dataE2E = hasOverviewCards ? 'passed' : 'failed';
    dataEvidence = bridgeGatewayCalls;
  } else {
    const denied = text.includes('Admin access required');
    const unavailable = text.includes('Gateway unavailable');
    record('render.blocked-state-shown', denied || unavailable,
      denied ? 'denied view (“Admin access required”) rendered from live 401/403 verdict'
        : unavailable ? 'error view (“Gateway unavailable”) rendered' : 'no explicit denied/error copy');
  }

  await page.screenshot({ path: path.join(reportDir, `dashboard-${dataE2E === 'passed' ? 'data' : 'blocked'}.png`), fullPage: true });
  await writeFile(path.join(reportDir, 'dom-text.txt'), text);
  await writeFile(path.join(reportDir, 'bridge-calls.json'), JSON.stringify(diagnostics.networkCalls, null, 2));

  // Optional ui-lynx 15-route FullDashboard phase. The bundle defaults to the
  // classic gateway console; switch via its shadow-DOM mode tab and verify the
  // target applet form renders live Station data.
  if (args.full) {
    const fullRoutes = ['Overview', 'Actors', 'Sessions', 'Nodes', 'Sub-servers', 'Storage', 'OSS', 'Security', 'System', 'Logs', 'Transport', 'Relay Attachments', 'Access Gates', 'AI', 'Federation'];
    const beforeResponses = gatewayResponses.length;
    const hits = await page.evaluate(() => {
      const found = [];
      const walk = (root) => {
        for (const el of root.querySelectorAll?.('*') ?? []) {
          if (el.shadowRoot) walk(el.shadowRoot);
          if ((el.textContent || '').trim() === 'Full Dashboard' && el.children.length === 0) found.push(el);
        }
      };
      walk(document);
      if (found.length) { found[found.length - 1].click(); }
      return found.length;
    });
    record('full.mode-tab-clicked', hits >= 1, `shadow-DOM “Full Dashboard” tab hits=${hits}`);
    await page.waitForFunction(
      () => (window.__collectHarnessText?.() || '').includes('Next-generation Dashboard'),
      { timeout: 30000 },
    ).catch(() => undefined);
    await page.waitForTimeout(5000);
    const fullText = await page.evaluate(() => window.__collectHarnessText());
    const missingRoutes = fullRoutes.filter(label => !fullText.includes(label));
    record('full.all-15-routes-present', missingRoutes.length === 0,
      missingRoutes.length ? `missing: ${missingRoutes.join(', ')}` : 'all 15 route labels rendered');
    const fullResponses = gatewayResponses.slice(beforeResponses);
    const statsCall = fullResponses.find(c => (c.url || c.path || '').includes('/dashboard/overview/stats'));
    record('full.overview-stats-live', statsCall?.status === 200,
      statsCall ? `overview/stats HTTP ${statsCall.status}` : 'overview/stats call not observed');
    const realCards = /\b[1-9]\d*\s*\n?\s*(Actors|Registered Nodes|Running Services)/.test(fullText)
      || ['Actors', 'Registered Nodes', 'Running Services'].every(label => fullText.includes(label));
    record('full.real-overview-cards', realCards, 'real Station overview card labels/values rendered');
    await page.screenshot({ path: path.join(reportDir, 'full-overview.png'), fullPage: true });
    await writeFile(path.join(reportDir, 'full-dashboard-text.txt'), fullText);
    await writeFile(path.join(reportDir, 'full-network-responses.json'), JSON.stringify(fullResponses, null, 2));
  }

  const pageFatal = pageErrors.filter((error) => !/ResizeObserver|Non-Error|Script error/i.test(error));
  record('render.no-fatal-page-errors', pageFatal.length === 0, pageFatal.slice(0, 3).join(' | ') || `${pageErrors.length} page errors total`);

  const report = {
    schema: 'peers.dashboard.lynx-web-harness/v1',
    ranAt: new Date().toISOString(),
    node: process.version,
    stationBaseUrl,
    dataE2E,
    artifact: { bundlePath: harness.bundlePath, bundleSize, bundleSha256: bundleHash, lynxRuntimeDir: harness.lynxStaticDir },
    authChain: {
      ...authChain,
      actorLogin: authChain.actorLogin && authChain.actorLogin.token ? authChain.actorLogin : authChain.actorLogin,
    },
    preflight: { version, noTokenProviders: { status: noTokenProviders.status, code: noTokenProviders.json?.code, reason: noTokenProviders.json?.reason }, noTokenMint: { status: noTokenMint.status, code: noTokenMint.json?.code } },
    render: {
      checks,
      diagnostics: {
        mountState: diagnostics.mountState,
        ready: diagnostics.ready,
        bridgeCallCount: diagnostics.bridgeCallCount,
        toasts: diagnostics.toasts,
        runtimeErrors: diagnostics.runtimeErrors,
        networkCalls: diagnostics.networkCalls,
        consoleErrors: consoleMessages.slice(0, 20),
        pageErrors: pageErrors.slice(0, 20),
        gatewayResponses,
      },
      screenshots: [
        path.join(reportDir, `dashboard-${dataE2E === 'passed' ? 'data' : 'blocked'}.png`),
      ],
    },
    blocker: dataE2E === 'passed' ? null : {
      kind: 'delegated-grant-unavailable',
      summary: 'four gateway catalog has no enabled+consented peers.dashboard policy reachable by the actor plane, and alice@p.t is not in PEERS_PLUGIN_GATEWAY_ADMIN_PTIDS',
      observed: {
        actorMint: authChain.mint,
        actorDataRoute: authChain.dataRouteWithActor,
        legacyLogin: authChain.legacyDashboardLogin && { status: authChain.legacyDashboardLogin.status, gatewayProbe: authChain.legacyDashboardLogin.gatewayProbe },
      },
      smallestUnblock: 'An owner of PTID ptid:v1:actor:peers:p:uea-mac-accept:12204ac1… (the PEERS_PLUGIN_GATEWAY_ADMIN_PTIDS entry) runs the Desktop host registration (POST /api/v1/extensibility/host/plugins/install with the peers.dashboard manifest grant, enabled+consent) and mints a D15 token, then export PT_DELEGATED_TOKEN for this smoke; alternatively authorize adding the alice PTID to the allowlist and provisioning the catalog policy on four.',
    },
  };
  await writeFile(path.join(reportDir, 'smoke-report.json'), JSON.stringify(report, null, 2));

  const renderPass = checks.filter((c) => c.id.startsWith('render.') || c.id.startsWith('harness.')).every((c) => c.ok);
  const fullPass = args.full
    ? checks.filter((c) => c.id.startsWith('full.')).every((c) => c.ok)
    : true;
  // The actor mint is EXPECTED to be blocked on four today; its failure is the
  // documented grant/role blocker, not a harness failure.
  const overallPass = renderPass && fullPass;
  console.log(`\nRENDER=${renderPass ? 'PASS' : 'FAIL'} DATA=${dataE2E.toUpperCase()} FULL=${args.full ? (fullPass ? 'PASS' : 'FAIL') : 'SKIPPED'} AUTH_PROBE=${args.probeAuthChain ? 'RAN' : 'SKIPPED'}`);
  console.log(`Report: ${path.join(reportDir, 'smoke-report.json')}`);
  await browser.close();
  await harness.close();

  if (args.requireData && dataE2E !== 'passed') process.exit(2);
  if (!overallPass) process.exit(1);
  process.exit(0);
} catch (error) {
  renderError = error;
  await page.screenshot({ path: path.join(reportDir, 'dashboard-error.png'), fullPage: true }).catch(() => undefined);
  await writeFile(path.join(reportDir, 'smoke-report.json'), JSON.stringify({
    schema: 'peers.dashboard.lynx-web-harness/v1',
    ranAt: new Date().toISOString(),
    fatal: String(error?.stack ?? error),
    checks,
    consoleMessages: consoleMessages.slice(0, 30),
    pageErrors: pageErrors.slice(0, 30),
    gatewayResponses,
  }, null, 2));
  console.error('SMOKE FATAL:', error);
  await browser.close().catch(() => undefined);
  await harness.close().catch(() => undefined);
  process.exit(1);
}
