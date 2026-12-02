import assert from 'node:assert/strict';
import fs from 'node:fs';
import readline from 'node:readline';
import { createRequire } from 'node:module';

const root = fs.realpathSync(new URL('../../../../', import.meta.url));
const require = createRequire(`${root}/apps/desktop/package.json`);
const { chromium, expect } = require('@playwright/test');
const labels = JSON.parse(fs.readFileSync(`${root}/packages/locales/en/dashboard.json`));
const t = key => key.split('.').reduce((value, part) => value[part], labels);
let browser, page, stationUrl, token, actionStep, failedResponse;

async function api(route, body = {}) {
  const response = await page.request.post(`${stationUrl}/dashboard/api/ai/${route}`, {
    headers: { Authorization: `Bearer ${token}` }, data: body,
  });
  assert(response.ok(), `Dashboard ${route} returned ${response.status()}`);
  return response.json();
}
async function mutation(route, operation) {
  actionStep = route;
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith(`/ai/${route}`)),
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
  const catalog = await mutation('provider/list', () => page.locator('.ai-provider-toolbar')
    .getByRole('button', { name: t('refresh'), exact: true }).click());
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
  const defaults = before.default_runtime_config;
  await advanced();
  for (const [field, value] of Object.entries({
    startup_args: (defaults.startup_args || []).join('\n'),
    environment: Object.entries(defaults.environment || {}).map(([name, value]) => `${name}=${value}`).join('\n'),
    timeout_seconds: String(defaults.timeout_seconds),
  })) {
    const control = page.locator(`#${field}`);
    if (await control.count()) await control.fill(value);
  }
  await mutation('provider/update', () => page.getByRole('button', { name: t('ai.saveConfiguration'), exact: true }).click());
  await page.getByRole('tab', { name: t('ai.models'), exact: true }).click();
  await mutation('model/discover', () => page.getByRole('button', { name: t('ai.discoverModels'), exact: true }).click());
  const provider = (await api('provider/get', { provider_id: providerId })).provider;
  assert(provider.models.length, 'CLI discovery returned no models');
  await expect(page.locator('.ai-model-row')).toHaveCount(provider.models.length);
  await expect(page.locator('.ai-model-row button, .ai-model-row input')).toHaveCount(0);
  return { providerId, ready: true, modelIds: provider.models.map(m => m.id) };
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
    const { action, payload } = JSON.parse(line);
    actionStep = action;
    failedResponse = undefined;
    try {
      let value;
      if (action === 'start') {
        stationUrl = payload.stationUrl;
        browser = await chromium.launch({ headless: true });
        page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
        page.setDefaultTimeout(15000);
        const version = await (await page.request.get(`${stationUrl}/app-meta/version`)).json();
        assert(version.build_commit === payload.sourceCommit, 'Dashboard source identity differs');
        await page.goto(`${stationUrl}/dashboard/`);
        await page.getByLabel('Username', { exact: true }).fill(payload.username);
        await page.getByLabel('Password', { exact: true }).fill(payload.password);
        const loggedIn = page.waitForResponse(r => r.url().endsWith('/auth/login') && r.ok());
        await page.getByRole('button', { name: 'Sign In', exact: true }).click();
        token = (await (await loggedIn).json()).token;
        await page.goto(`${stationUrl}/dashboard/#/ai`);
        await page.getByRole('heading', { name: t('ai.title'), exact: true }).waitFor();
        value = { sourceCommit: version.build_commit };
      } else if (action === 'api') value = await api(payload.route, payload.body);
      else if (action === 'configuration') value = await configure();
      else if (action === 'create-direct') value = await createDirect(payload);
      else if (action === 'replace-fixture-credential') value = await replaceFixtureCredential(payload);
      else if (action === 'discovery') value = await discovery(payload);
      else if (action === 'availability') value = await availability(payload);
      else if (action === 'stop') {
        await browser?.close();
        browser = null;
        process.stdout.write(JSON.stringify({ ok: true, value: { stopped: true } }) + '\n');
        break;
      } else throw new Error('Unknown Dashboard action');
      process.stdout.write(JSON.stringify({ ok: true, value }) + '\n');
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
        ok: false, error: `Dashboard ${action} failed at ${actionStep} (${category})`
          + (failedResponse ? ` HTTP ${failedResponse.status} code ${failedResponse.code ?? 'unknown'}` : ''),
        screenshot,
      }) + '\n');
    }
  }
} finally {
  commands.close();
  process.stdin.pause();
  await browser?.close();
}
