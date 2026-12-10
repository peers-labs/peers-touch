/**
 * A fork requests editing focus once; ordinary sheets preserve reading focus.
 * Run against make run-prototype with PROTOTYPE_PORTAL_URL and evidence dir.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const { chromium } = createRequire(resolve(repo, 'apps/desktop/package.json'))('@playwright/test');
const url = new URL(process.env.PROTOTYPE_PORTAL_URL ?? 'http://127.0.0.1:3200/?site=mobile');
url.searchParams.set('scenario', 'agent-model-missing');
const out = resolve(repo, process.env.PROTOTYPE_EVIDENCE_DIR ?? 'apps/mobile/src-tauri/target/prototype-agent-focus');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.PROTOTYPE_BROWSER_CHANNEL });
const observations = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url.href);
  const badge = page.locator('.prototype-portal-worktree');
  const serving = await badge.locator('[title]').getAttribute('title');
  assert.ok([repo.replace(/\/$/, ''), repo.replace(/\/$/, '').replace('/home/', '/data00/home/')].includes(serving));
  const surface = page.locator('[data-mobile-agent-surface]:visible');
  const action = id => page.locator(`[data-action-id="${id}"]:visible`);
  const composer = () => surface.getByRole('textbox', { name: '给 Agent 的请求' });
  const focused = async locator => {
    await locator.evaluate(el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return locator.evaluate(el => document.activeElement === el);
  };
  const close = async kind => {
    await page.locator(`[data-agent-layer-kind="${kind}"]`).waitFor();
    await page.keyboard.press('Escape');
    await page.locator(`[data-agent-layer-kind="${kind}"]`).waitFor({ state: 'hidden' });
  };

  await composer().fill('保留原话题草稿');
  await action('agent.answer.more.turn-writing').click();
  await close('message-actions');
  assert.equal(await focused(action('agent.answer.more.turn-writing')), true);
  observations.push('ordinary answer menu returns to its trigger');

  await action('agent.answer.more.turn-writing').click();
  await action('agent.answer.fork').click();
  await action('agent.answer.origin').waitFor();
  assert.equal(await focused(composer()), true, 'fork deliberately focuses the new composer');
  assert.equal(await composer().inputValue(), '', 'fork does not consume the source draft');
  observations.push('fork focuses its new composer once');

  const artifact = surface.locator('.ptc-mobile-agent-artifacts a').first();
  await artifact.click();
  await close('artifact');
  assert.equal(await focused(artifact), true, 'preview returns to its source link');
  assert.equal(await focused(composer()), false);
  observations.push('later artifact close retains reading focus');

  await action('agent.ai.recover').click();
  await close('ai');
  assert.equal(await focused(action('agent.ai.recover')), true);
  assert.equal(await focused(composer()), false);
  observations.push('later AI settings close retains navigation focus');

  await action('agent.more').click();
  await action('agent.menu.rename').click();
  await close('rename');
  assert.equal(await focused(composer()), false);
  observations.push('later rename close does not request editing focus');

  await action('agent.answer.origin').click();
  assert.equal(await composer().inputValue(), '保留原话题草稿');
  assert.deepEqual(errors, []);
  observations.push('return to the source retains its draft');
  await writeFile(resolve(out, 'focus.json'), JSON.stringify({ url: url.href, serving, observations, errors }, null, 2) + '\n');
  process.stdout.write(JSON.stringify({ result: 'PASS', observations }, null, 2) + '\n');
} catch (error) {
  await writeFile(resolve(out, 'failure.json'), JSON.stringify({ url: url.href, observations, error: error.stack }, null, 2) + '\n');
  throw error;
} finally {
  await browser.close();
}
