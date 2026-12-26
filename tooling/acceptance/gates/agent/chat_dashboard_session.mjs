import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const root = fs.realpathSync(new URL('../../../../', import.meta.url));
const require = createRequire(`${root}/apps/desktop/package.json`);
const { chromium, expect } = require('@playwright/test');
const labels = JSON.parse(fs.readFileSync(`${root}/packages/locales/en/dashboard.json`));
const t = key => key.split('.').reduce((value, part) => value[part], labels);
let browser, page, stationUrl, token, actionStep, failedResponse, deadlineMs;
const ownedCLIProfiles = new Set();

// D15 gateway identity for the API-backed fixture transport. The operator is
// an owner PTID (actor login -> host install -> delegated token); the legacy
// peers/peers local dashboard login was removed with the legacy dashboard SPA.
const GATEWAY_INSTALLATION = 'peers.dashboard@acceptance-gate';
const GATEWAY_SCOPES = [
  'admin.overview.read',
  'admin.plugins.read',
  'admin.plugins.install',
  'admin.plugins.uninstall',
  'admin.gateway.revoke',
  'admin.dashboard.read',
  'admin.dashboard.actor.repair',
  'admin.dashboard.relay.manage',
  'admin.dashboard.access_gate.manage',
  'admin.dashboard.security.manage',
  'admin.dashboard.federation.manage',
  'admin.dashboard.ai.manage',
  'admin.dashboard.oss.manage',
];
const gateway = { actorJWT: '', token: '', expiresAt: 0 };

// Legacy /dashboard/api/ai/<route> -> D15 gateway route. The gateway returns
// {allowed,data:<proto response>}; api() unwraps data so Python callers keep
// reading provider/access/policy/status/models exactly as before.
const AI_ROUTE_MAP = {
  'provider/list': { path: '/api/v1/extensibility/dashboard/ai/providers', method: 'GET', list: true },
  'provider/get': { path: '/api/v1/extensibility/dashboard/ai/providers/get' },
  'provider/create': { path: '/api/v1/extensibility/dashboard/ai/providers/create' },
  'provider/update': { path: '/api/v1/extensibility/dashboard/ai/providers/update' },
  'provider/delete': { path: '/api/v1/extensibility/dashboard/ai/providers/delete' },
  'credential/set': { path: '/api/v1/extensibility/dashboard/ai/credentials/set' },
  'credential/delete': { path: '/api/v1/extensibility/dashboard/ai/credentials/delete' },
  'credential/status': { path: '/api/v1/extensibility/dashboard/ai/credentials/status' },
  'model/list': { path: '/api/v1/extensibility/dashboard/ai/models/list' },
  'model/create': { path: '/api/v1/extensibility/dashboard/ai/models/create' },
  'model/update': { path: '/api/v1/extensibility/dashboard/ai/models/update' },
  'policy/get': { path: '/api/v1/extensibility/dashboard/ai/policy/get' },
  'policy/set': { path: '/api/v1/extensibility/dashboard/ai/policy/set' },
  'access/get': { path: '/api/v1/extensibility/dashboard/ai/access/get' },
  'access/set': { path: '/api/v1/extensibility/dashboard/ai/access/set' },
};

function decodeJwtExpiry(jwt) {
  try {
    const payload = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(payload, 'base64').toString('utf8')).exp || 0;
  } catch {
    return 0;
  }
}

async function gatewayRequest(routePath, { method = 'POST', body, bearer } = {}) {
  const response = await fetch(`${stationUrl}${routePath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text: text.slice(0, 400) };
}

async function ensureAccessClient() {
  const binary = path.join(os.tmpdir(), 'pt-dashboard-gate-access-client');
  await execFileAsync('go', ['build', '-o', binary, './tests/access_client'], {
    cwd: path.join(root, 'apps/station/app'),
    env: { ...process.env, GOTOOLCHAIN: 'auto' },
    timeout: 240000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return binary;
}

async function actorLogin(email, password) {
  const binary = await ensureAccessClient();
  const { stdout } = await execFileAsync(binary, [], {
    cwd: path.join(root, 'apps/station/app'),
    env: {
      ...process.env,
      PT_ACCESS_CLIENT_STATION: stationUrl,
      PT_ACCESS_CLIENT_EMAIL: email,
      PT_ACCESS_CLIENT_PASSWORD: password,
    },
    timeout: 60000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const session = JSON.parse(stdout);
  assert(session.token && session.ptid, 'actor login returned no token/ptid');
  return session;
}

async function refreshGatewayToken() {
  const result = await gatewayRequest('/api/v1/extensibility/gateway/tokens', {
    bearer: gateway.actorJWT,
    body: {
      pluginId: 'peers.dashboard',
      pluginVersion: '0.1.0',
      installationId: GATEWAY_INSTALLATION,
      scopes: GATEWAY_SCOPES,
      ttlSeconds: 900,
    },
  });
  assert(
    result.status === 200 && result.json?.token,
    `gateway mint failed HTTP ${result.status}: ${result.text}`,
  );
  gateway.token = result.json.token;
  gateway.expiresAt = decodeJwtExpiry(gateway.token);
}

async function ensureGatewayToken() {
  if (!gateway.token || gateway.expiresAt * 1000 - Date.now() < 60000) {
    await refreshGatewayToken();
  }
}

async function provisionGatewayOperator(actor) {
  gateway.actorJWT = actor.token;
  // Claim first-owner when the roster is empty; on a seeded station this is a
  // no-op and the catalog seed remains authoritative.
  await gatewayRequest('/api/v1/extensibility/gateway/owners/bootstrap', {
    bearer: actor.token,
    body: {},
  }).catch(() => undefined);
  const policy = {
    pluginId: 'peers.dashboard',
    pluginVersion: '0.1.0',
    installationId: GATEWAY_INSTALLATION,
    trust: 0,
    capabilities: Object.fromEntries(GATEWAY_SCOPES.map(scope => [scope, true])),
    capabilityRoles: Object.fromEntries(GATEWAY_SCOPES.map(scope => [scope, 'owner'])),
    install: {
      exists: true,
      enabled: true,
      consent: true,
      installationId: GATEWAY_INSTALLATION,
    },
  };
  const installed = await gatewayRequest('/api/v1/extensibility/host/plugins/install', {
    bearer: actor.token,
    body: policy,
  });
  assert(
    installed.status === 200 && installed.json?.allowed,
    `host plugin install failed HTTP ${installed.status}: ${installed.text}`,
  );
  await refreshGatewayToken();
  token = gateway.token;
}

function remainingTimeout() {
  const remaining = deadlineMs - Date.now();
  assert(remaining > 0, 'Dashboard request deadline expired');
  return remaining;
}

async function api(route, body = {}) {
  const mapping = AI_ROUTE_MAP[route];
  assert(mapping, `Unmapped dashboard AI route ${route}`);
  await ensureGatewayToken();
  const call = bearer => gatewayRequest(mapping.path, {
    method: mapping.method || 'POST',
    body: mapping.method === 'GET' ? undefined : body,
    bearer,
  });
  let result = await call(gateway.token);
  if (result.status === 401) {
    await refreshGatewayToken();
    result = await call(gateway.token);
  }
  assert(
    result.status >= 200 && result.status < 300 && result.json?.allowed !== false,
    `Dashboard ${route} returned ${result.status}: ${result.text}`,
  );
  if (mapping.list) {
    return { providers: result.json.items ?? [] };
  }
  // Gateway wraps the legacy proto response in {allowed,data}; return data so
  // existing callers read provider/access/policy/status/models unchanged.
  return result.json.data ?? {};
}
async function mutation(route, operation) {
  actionStep = route;
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith(`/ai/${route}`), { timeout: remainingTimeout() }),
    Promise.resolve().then(operation),
  ]);
  if (!response.ok()) {
    const body = await response.json().catch(() => ({}));
    failedResponse = {
      route, status: response.status(),
      code: typeof body.code === 'number' ? body.code : undefined,
    };
  }
  assert(response.ok(), `Dashboard ${route} returned ${response.status()}`);
  return response.json();
}
async function choose(label, value) {
  actionStep = `${label}-open`;
  const control = page.getByRole('combobox', { name: label, exact: true });
  await control.click();
  actionStep = `${label}-option`;
  const listId = await control.getAttribute('aria-controls');
  assert(listId, 'Select has no associated option list');
  const dropdown = page.locator('.ant-select-dropdown')
    .filter({ has: page.locator(`[id=${JSON.stringify(listId)}]`) });
  await dropdown.locator('.ant-select-item-option')
    .filter({ has: page.getByText(value, { exact: true }) }).click();
  await page.keyboard.press('Escape');
}
async function advanced() {
  const header = page.locator('.ant-collapse-header').filter({ hasText: t('ai.advancedConfiguration') });
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
}
async function select(providerId) {
  const provider = (await api('provider/get', { provider_id: providerId })).provider;
  // Fixture setup can change the catalog outside the mounted editor. Re-enter
  // its original loading path; no manual Refresh control is a Journey contract.
  await page.reload();
  await page.getByRole('heading', { name: t('ai.title'), exact: true }).waitFor();
  const catalog = await api('provider/list');
  const method = provider.runtime_kind === 'cli' ? 'ai.cliMethod' : 'ai.dmMethod';
  const adapterId = provider.cli_adapter_id || provider.id;
  const optionId = provider.runtime_kind === 'cli' ? adapterId : provider.id;
  const optionProvider = catalog.providers.find(p => p.id === optionId);
  assert(optionProvider, 'Selected Provider is absent from the refreshed catalog');
  actionStep = 'provider-method';
  await page.getByText(t(method), { exact: true }).click();
  actionStep = 'provider-picker';
  const picker = page.getByRole('combobox', { name: t('ai.selectProvider'), exact: true });
  await picker.click();
  await picker.fill(optionProvider.name);
  const option = page.locator(`.ai-provider-select-option[data-provider-id="${optionId}"]`);
  if (provider.runtime_kind === 'cli') {
    assert(['ready', 'missing', 'installing', 'failed', 'manual_required', 'unsupported']
      .includes(await option.getAttribute('data-install-state')), 'CLI installation state is absent');
  }
  await option.click();
  await page.keyboard.press('Escape');
  if (provider.runtime_kind === 'cli') {
    const preference = catalog.cli_profile_defaults?.find(item => item.cli_adapter_id === adapterId);
    const label = `${provider.name}${preference?.provider_id === provider.id ? ` · ${t('ai.defaultProfile')}` : ''}`;
    await choose(t('ai.profile'), label);
  }
  actionStep = 'selected-provider-editor';
  await expect(page.locator('.ai-provider-editor input#name')).toHaveValue(provider.name);
  return provider;
}
async function replaceFixtureCredential({ providerId, key, screenshotPath }) {
  assert(/^profile-fixture-[a-f0-9]+$/.test(providerId));
  // Fixture registration used the API after the catalog page opened.
  await page.reload();
  await page.getByRole('heading', { name: t('ai.title'), exact: true }).waitFor();
  actionStep = 'select-owned-provider';
  const provider = (await api('provider/get', { provider_id: providerId })).provider;
  assert(provider.id === providerId && provider.runtime_kind !== 'cli');
  await page.getByText(t('ai.dmMethod'), { exact: true }).click();
  const picker = page.getByRole('combobox', { name: t('ai.selectProvider'), exact: true });
  await picker.click();
  await picker.fill(provider.name);
  await page.locator(`.ai-provider-select-option[data-provider-id="${providerId}"]`).click();
  await page.locator(`input[id="credential-${providerId}"]`).waitFor();
  actionStep = 'read-credential-version';
  const before = (await api('credential/status', { provider_id: providerId })).status;
  assert(before.configured, 'The fixture must already have a credential');
  const input = page.getByLabel(t('ai.apiKey'), { exact: true });
  actionStep = 'replace-credential-input';
  await input.fill(key);
  await mutation('credential/set', () => page.getByRole('button', { name: t('ai.saveCredential'), exact: true }).click());
  await expect(input).toHaveValue('');
  actionStep = 'verify-replaced-credential-version';
  const after = (await api('credential/status', { provider_id: providerId })).status;
  assert(after.configured && Number(after.version) > Number(before.version));
  if (screenshotPath) await page.screenshot({ path: screenshotPath });
  return { providerId, beforeVersion: before.version, afterVersion: after.version };
}
async function configure() {
  const catalog = (await api('provider/list')).providers;
  assert(catalog.some(p => p.runtime_kind !== 'cli') && catalog.some(p => p.runtime_kind === 'cli'));
  await select(catalog.find(p => p.runtime_kind !== 'cli').id);
  actionStep = 'direct-provider-fields';
  await expect(page.locator('.ai-provider-editor input#base_url')).toBeVisible();
  await expect(page.getByRole('combobox', { name: t('ai.profile'), exact: true })).toHaveCount(0);
  const cli = catalog.find(p => p.id === 'trae-cli');
  assert(cli, 'Registered TRAE adapter is absent');
  await select(cli.id);
  actionStep = 'cli-provider-fields';
  await expect(page.getByRole('combobox', { name: t('ai.profile'), exact: true })).toBeVisible();
  await expect(page.locator('.ai-provider-editor input#base_url')).toHaveCount(0);
  await advanced();
  const detail = (await api('provider/get', { provider_id: cli.id })).provider;
  if (detail.adapter_capabilities.startup_args) await expect(page.locator('textarea#startup_args')).toBeVisible();
  if (detail.adapter_capabilities.environment) await expect(page.locator('textarea#environment')).toBeVisible();
  await expect(page.locator('input#command, textarea#command')).toHaveCount(0);
  await page.getByRole('tab', { name: t('ai.models'), exact: true }).click();
  await expect(page.getByRole('button', { name: t('ai.addModel'), exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: t('ai.connection'), exact: true }).click();
  return { cliProviderId: cli.id };
}
async function createDirect(input) {
  await page.getByText(t('ai.dmMethod'), { exact: true }).click();
  await page.getByRole('button', { name: t('ai.addProvider'), exact: true }).click();
  const dialog = page.getByRole('dialog');
  for (const [field, value] of Object.entries({
    provider_id: input.providerId, display_name: input.name, base_url: input.endpoint,
  })) await dialog.locator(`input#${field}`).fill(value);
  await mutation('provider/create', () => dialog.getByRole('button', { name: 'OK', exact: true }).click());
  actionStep = 'credential-input';
  await expect(page.locator('.ai-provider-editor input#name')).toHaveValue(input.name);
  await page.getByLabel(t('ai.apiKey'), { exact: true }).fill(input.key);
  await mutation('credential/set', () => page.getByRole('button', { name: t('ai.saveCredential'), exact: true }).click());
  await expect(page.getByLabel(t('ai.apiKey'), { exact: true })).toHaveValue('');
  await page.getByRole('tab', { name: t('ai.models'), exact: true }).click();
  await page.getByRole('button', { name: t('ai.addModel'), exact: true }).click();
  actionStep = 'model-id';
  await dialog.locator('input#id').fill(input.modelId);
  actionStep = 'model-name';
  await dialog.locator('input#display_name').fill(input.modelName);
  actionStep = 'model-context-window';
  await dialog.locator('input#context_window').fill('8192');
  actionStep = 'model-streaming';
  await dialog.getByText(t('ai.flags.streaming'), { exact: true }).click();
  await expect(dialog.getByRole('checkbox', {
    name: t('ai.flags.streaming'), exact: true,
  })).toBeChecked();
  await mutation('model/create', () => dialog.getByRole('button', { name: 'OK', exact: true }).click());
  await page.getByRole('tab', { name: t('ai.userAccess'), exact: true }).click();
  await page.getByRole('button', { name: t('ai.addGrant'), exact: true }).click();
  await choose(t('ai.grantUsers').replace('{{index}}', '1'), t('ai.specificUser'));
  const directory = await (await page.request.get(`${stationUrl}/dashboard/api/actors?page=1&page_size=100`, {
    headers: { Authorization: `Bearer ${token}` },
  })).json();
  const actor = directory.items.find(value => value.ptid === input.actorPTID);
  assert(actor, 'Suite actor is absent');
  await choose(t('ai.grantActor').replace('{{index}}', '1'), actor.name || actor.preferred_username);
  await choose(t('ai.grantModels').replace('{{index}}', '1'), input.modelName);
  await mutation('access/set', () => page.locator('.ai-provider-editor')
    .getByRole('button', { name: t('ai.saveAccess'), exact: true }).click());
  return { providerId: input.providerId, credentialWriteOnly: true };
}
async function discovery({ providerId }) {
  const before = await select(providerId);
  assert(before.install_state === 'ready', 'CLI fixture is not installed');
  await page.getByRole('tab', { name: t('ai.models'), exact: true }).click();
  await mutation('model/discover', () => page.getByRole('button', { name: t('ai.discoverModels'), exact: true }).click());
  const provider = (await api('provider/get', { provider_id: providerId })).provider;
  assert(provider.models.length, 'CLI discovery returned no models');
  await expect(page.locator('.ai-model-row')).toHaveCount(provider.models.length);
  await expect(page.locator('.ai-model-row button, .ai-model-row input')).toHaveCount(0);
  return { providerId, ready: true, modelIds: provider.models.map(m => m.id) };
}
async function createNativeCLI({ adapterId, name, accountFiles }) {
  assert(typeof name === 'string' && name.startsWith('CLI acceptance '));
  assert(Array.isArray(accountFiles) && accountFiles.length > 0 && accountFiles.length <= 8);
  const adapter = await select(adapterId);
  assert(adapter.runtime_kind === 'cli' && adapter.install_state === 'ready',
    'The selected native CLI is not installed');
  await page.getByRole('button', { name: t('ai.addProfile'), exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(t('ai.profileName'), { exact: true }).fill(name);
  const created = await mutation('provider/create', () =>
    dialog.getByRole('button', { name: 'OK', exact: true }).click());
  const provider = created.provider;
  // Own the actual returned ID before any subsequent operation can fail.
  assert(typeof provider?.id === 'string' && provider.id.startsWith(`${adapterId}-`)
    && /^[a-f0-9]{24}$/.test(provider.id.slice(adapterId.length + 1)),
    'Native profile creation identity is absent');
  ownedCLIProfiles.add(provider.id);
  actionStep = 'provider/create-identity';
  assert(provider.record_id && provider.cli_adapter_id === adapterId && provider.name === name,
    `native-profile-identity:${JSON.stringify({
      recordPresent: Boolean(provider.record_id),
      adapterMatches: provider.cli_adapter_id === adapterId,
      nameMatches: provider.name === name,
    })}`);
  await expect(page.locator('.ai-provider-editor input#name')).toHaveValue(name);
  actionStep = 'native-account-paths';
  const allowed = provider.native_account_paths || [];
  assert(accountFiles.every(file => typeof file.path === 'string'
    && allowed.includes(file.path) && typeof file.source === 'string'
    && fs.statSync(file.source).isFile()), 'Native account files do not match this adapter');
  const input = page.locator('.ptc-ai-settings-credential input[type=file]');
  await input.setInputFiles(accountFiles.map(file => file.source));
  await mutation('credential/set', () =>
    page.getByRole('button', { name: t('ai.saveNativeAccount'), exact: true }).click());
  await expect(page.locator('.ant-upload-list-item')).toHaveCount(0);
  const credential = (await api('credential/status', { provider_id: provider.id })).status;
  assert(credential.configured && credential.kind === 'native_account',
    'The uploaded native account is not owned by the credential service');
  const current = (await api('provider/get', { provider_id: provider.id })).provider;
  if (!current.enabled) {
    await page.getByRole('tab', { name: t('ai.connection'), exact: true }).click();
    await page.getByRole('switch', { name: t('ai.enabledForUsers'), exact: true }).click();
    await mutation('provider/update', () =>
      page.getByRole('button', { name: t('ai.saveConfiguration'), exact: true }).click());
  }
  // Discover against the final config revision. Enabling afterwards would
  // correctly invalidate the original runtime-model catalog's snapshot.
  const discovered = await discovery({ providerId: provider.id });
  return {
    providerId: provider.id, recordId: provider.record_id, adapterId,
    credentialWriteOnly: true, credentialKind: credential.kind,
    ready: true, modelIds: discovered.modelIds,
    receiver: {
      visible: await page.locator('.ai-provider-editor').isVisible(),
      selectedName: await page.locator('.ai-provider-editor input#name').inputValue(),
      visibleModelCount: await page.locator('.ai-model-row').count(),
      pendingAccountFiles: await page.locator('.ant-upload-list-item').count(),
    },
  };
}
async function cleanupNativeCLI() {
  for (const providerId of [...ownedCLIProfiles]) {
    const provider = (await api('provider/get', { provider_id: providerId })).provider;
    await api('provider/delete', { provider_id: providerId, version: provider.version });
    ownedCLIProfiles.delete(providerId);
  }
  return { status: 'clean', remaining: ownedCLIProfiles.size };
}
async function revokeNativeCLI({ providerId }) {
  assert(ownedCLIProfiles.has(providerId), 'Credential removal must belong to this Suite');
  await select(providerId);
  await page.getByRole('button', { name: t('ai.removeCredential'), exact: true }).click();
  await mutation('credential/delete', () => page.locator('.ant-popover')
    .getByRole('button', { name: 'OK', exact: true }).click());
  const credential = (await api('credential/status', { provider_id: providerId })).status;
  assert(!credential.configured, 'The native credential was not removed');
  return { providerId, configured: false, receiver: {
    visible: await page.locator('.ai-provider-editor').isVisible(),
    removeCredentialVisible: await page.getByRole('button', {
      name: t('ai.removeCredential'), exact: true,
    }).isVisible(),
  } };
}
async function availability({ providerId, modelName, enabled }) {
  await select(providerId);
  if (modelName) {
    await page.getByRole('tab', { name: t('ai.models'), exact: true }).click();
    await mutation('model/update', () => page.getByRole('switch', {
      name: t('ai.enableModel').replace('{{name}}', modelName), exact: true,
    }).click());
  } else {
    await page.getByRole('tab', { name: t('ai.connection'), exact: true }).click();
    const reload = page.getByRole('button', { name: t('ai.reloadConfiguration'), exact: true });
    if (await reload.isVisible()) await reload.click();
    const control = page.getByRole('switch', { name: t('ai.enabledForUsers'), exact: true });
    assert((await control.getAttribute('aria-checked')) !== String(enabled));
    await control.click();
    await mutation('provider/update', () => page.getByRole('button', {
      name: t('ai.saveConfiguration'), exact: true,
    }).click());
  }
  return { enabled };
}

const commands = readline.createInterface({ input: process.stdin });
try {
  for await (const line of commands) {
    const { action, payload, requestId, deadlineMs: requestDeadline } = JSON.parse(line);
    deadlineMs = requestDeadline;
    actionStep = action;
    failedResponse = undefined;
    try {
      assert(Number.isSafeInteger(requestId) && requestId > 0, 'Dashboard request identity is absent');
      assert(Number.isSafeInteger(deadlineMs), 'Dashboard request deadline is absent');
      remainingTimeout();
      page?.setDefaultTimeout(Math.min(15000, remainingTimeout()));
      let value;
      if (action === 'start') {
        stationUrl = payload.stationUrl;
        browser = await chromium.launch({ headless: true });
        page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
        page.setDefaultTimeout(15000);
        const version = await (await page.request.get(`${stationUrl}/app-meta/version`)).json();
        assert(version.build_commit === payload.sourceCommit, 'Dashboard source identity differs');
        if (payload.sourceWorkspaceDigest?.startsWith('sha256:')) {
          assert(version.build_workspace_digest === payload.sourceWorkspaceDigest,
            'Dashboard live workspace source differs');
        }
        // Identity is provided by peers-touch: the manifest actor signs in over
        // the canonical actor plane, then an owner delegated token is minted
        // through the D15 gateway. The peers/peers local dashboard login and
        // the legacy dashboard SPA no longer exist.
        const actorEmail = payload.actorEmail || payload.username;
        const actorPassword = payload.actorPassword || payload.password;
        assert(actorEmail && actorPassword, 'Dashboard start requires an actor email/password');
        const actor = await actorLogin(actorEmail, actorPassword);
        await provisionGatewayOperator(actor);
        value = { sourceCommit: version.build_commit, actorPTID: actor.ptid, gatewayInstallation: GATEWAY_INSTALLATION };
      } else if (action === 'api') value = await api(payload.route, payload.body);
      else if (action === 'configuration') value = await configure();
      else if (action === 'create-direct') value = await createDirect(payload);
      else if (action === 'replace-fixture-credential') value = await replaceFixtureCredential(payload);
      else if (action === 'discovery') value = await discovery(payload);
      else if (action === 'create-native-cli') value = await createNativeCLI(payload);
      else if (action === 'cleanup-native-cli') value = await cleanupNativeCLI();
      else if (action === 'revoke-native-cli') value = await revokeNativeCLI(payload);
      else if (action === 'availability') value = await availability(payload);
      else if (action === 'stop') {
        await browser?.close();
        browser = null;
        process.stdout.write(JSON.stringify({ requestId, ok: true, value: { stopped: true } }) + '\n');
        break;
      } else throw new Error('Unknown Dashboard action');
      const screenshot = ['create-native-cli', 'revoke-native-cli'].includes(action)
        ? (await page.screenshot({
          style: 'input[type="password"], textarea#environment, textarea#startup_args { visibility: hidden !important; }',
        })).toString('base64') : undefined;
      process.stdout.write(JSON.stringify({ requestId, ok: true, value, screenshot }) + '\n');
    } catch (error) {
      // Neither Playwright input dumps nor vendor errors enter evidence.
      const category = error.message?.includes('strict mode violation') ? 'ambiguous-locator'
        : error.message?.includes('Timeout') ? 'timeout' : 'assertion';
      let screenshot;
      if (page && !page.isClosed()) {
        screenshot = (await page.screenshot({
          style: 'input[type="password"], textarea#environment, textarea#startup_args { visibility: hidden !important; }',
        }).catch(() => null))?.toString('base64');
      }
      process.stdout.write(JSON.stringify({
        requestId, ok: false, error: `Dashboard ${action} failed at ${actionStep} (${category})`
          + (failedResponse ? ` HTTP ${failedResponse.status} code ${failedResponse.code ?? 'unknown'}` : '')
          + (error.message?.startsWith('native-profile-identity:') ? ` ${error.message}` : ''),
        screenshot,
      }) + '\n');
    }
  }
} finally {
  commands.close();
  process.stdin.pause();
  await browser?.close();
}
