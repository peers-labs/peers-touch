/** Real sample interactions; injected DOM mutations are negative controls only. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCraftBattery } from '../../../../../tooling/scripts/ui-system/craft-battery.mjs';
const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const { chromium } = createRequire(resolve(repo, 'apps/desktop/package.json'))('@playwright/test');
const base = process.env.PROTOTYPE_PORTAL_URL ?? 'http://127.0.0.1:3200/';
const out = resolve(process.env.PROTOTYPE_EVIDENCE_DIR ?? '/tmp/mobile-agent-stop-craft');
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const observations = [], errors = [];
let page;
try {
  for (const sample of [
    { name: '390-light', width: 390, height: 844, theme: 'light' },
    { name: '390-dark', width: 390, height: 844, theme: 'dark' },
    { name: '320-short', width: 320, height: 568, theme: 'light' },
  ]) {
    page = await browser.newPage({ viewport: sample, hasTouch: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => errors.push(error.message));
    const load = async (scenario = 'agent-approval') => {
      const url = new URL(base);
      for (const [key, value] of Object.entries({ site: 'mobile', preview: 'fullscreen', scenario, theme: sample.theme }))
        url.searchParams.set(key, value);
      await page.goto(url.href);
      await page.locator('[data-mobile-agent-surface]:visible').waitFor();
      const serving = await page.locator('.prototype-portal-worktree [title]').getAttribute('title');
      assert.ok([repo.replace(/\/$/, ''), repo.replace(/\/$/, '').replace('/home/', '/data00/home/')].includes(serving));
    };
    const surface = page.locator('[data-mobile-agent-surface]:visible');
    const action = id => page.locator(`[data-action-id="${id}"]:visible`);
    const input = surface.getByRole('textbox', { name: '给 Agent 的请求' });
    const queue = surface.locator('[data-mobile-agent-queue]');
    const turns = surface.locator('[data-mobile-agent-turn]');
    const panel = page.getByRole('group', { name: '停止范围' });
    const rect = node => node.evaluate(el => el.getBoundingClientRect().toJSON());
    const note = (check, details = {}) => observations.push({ sample: sample.name, check, ...details });
    const send = async text => { await input.fill(text); await action('agent.send').click(); };
    const noMode = async () => {
      assert.equal(await surface.getByRole('group', { name: '请求用途' }).count(), 0);
      assert.equal(await surface.getByText('补充本轮', { exact: true }).count(), 0);
      assert.equal(await surface.getByText('下一轮', { exact: true }).count(), 0);
    };
    const open = async () => { await action('agent.stop').click(); await panel.waitFor(); };
    const shot = name => page.locator('.mp-device').screenshot({ path: `${out}/${name}-${sample.name}.png` });
    await load();
    await noMode();
    await send('排队第一条');
    await send('排队第二条');
    await input.fill('没有发送的草稿');
    await action('agent.queue.expand').click();
    const before = await rect(surface.locator('.ptc-mobile-agent-composer > .pt-field-frame'));
    await open();
    const owner = await rect(action('agent.stop'));
    const popup = await rect(page.locator('.ptc-mobile-agent-stop-popover:visible'));
    assert.equal(owner.top - popup.bottom, 8);
    assert.ok(owner.left >= popup.left && owner.right <= popup.right);
    assert.ok(popup.left >= 0 && popup.right <= sample.width);
    const copy = await panel.locator('small').first().evaluate(el => {
      const style = getComputedStyle(el);
      return { color: style.color, labelColor: getComputedStyle(el.parentElement.querySelector('strong')).color,
        fontSize: parseFloat(style.fontSize), smallToken: parseFloat(style.getPropertyValue('--pt-type-small-size')),
        secondaryToken: style.getPropertyValue('--pt-secondary').trim() };
    });
    assert.ok(copy.secondaryToken);
    assert.equal(copy.fontSize, copy.smallToken);
    assert.notEqual(copy.color, copy.labelColor);
    assert.deepEqual((await runCraftBattery(page, '[data-mobile-agent-surface]')).offenders, []);
    assert.deepEqual(await rect(surface.locator('.ptc-mobile-agent-composer > .pt-field-frame')), before);
    await shot('stop-choice');
    note('single natural input, two scoped choices anchored 8px above stop with unchanged writing dock', { owner, popup });
    if (sample.name === '390-light') {
      const negative = async rule => {
        const result = await runCraftBattery(page, '[data-mobile-agent-surface]');
        assert.ok(result.offenders.some(item => item.rule === rule), `negative control ${rule}`);
      };
      await surface.locator('.ptc-mobile-agent-composer > .pt-field-frame').evaluate(frame => {
        const mode = document.createElement('div');
        mode.setAttribute('aria-label', '请求用途');
        mode.textContent = '下一轮 / 补充本轮';
        mode.dataset.negativeControl = 'input-mode';
        frame.append(mode);
      });
      await negative('mobile-composer-internal-input-mode');
      await page.locator('[data-negative-control="input-mode"]').evaluate(el => el.remove());
      await page.locator('.ptc-mobile-agent-stop-popover:visible').evaluate(el => el.style.transform = 'translateY(-20px)');
      await negative('mobile-stop-detached-from-owner');
      await page.locator('.ptc-mobile-agent-stop-popover:visible').evaluate(el => el.style.removeProperty('transform'));
      await panel.evaluate(el => el.append(document.createElement('button')));
      await negative('mobile-stop-scope-choices');
      await panel.locator('button').last().evaluate(el => el.remove());
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'hidden' });
      await open();
      assert.deepEqual((await runCraftBattery(page, '[data-mobile-agent-surface]')).offenders, []);
      note('negative controls reject reintroduced input mode, detached stop choice and extra scope action');
    }
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' });
    assert.equal(await input.inputValue(), '没有发送的草稿');
    assert.equal(await turns.count(), 1);
    assert.equal(await queue.getAttribute('data-paused'), 'false');
    await open();
    await page.mouse.click(8, 150);
    await panel.waitFor({ state: 'hidden' });
    assert.equal(await input.inputValue(), '没有发送的草稿');
    note('Escape and outside click dismiss without stopping or changing queue and draft');
    await open();
    await action('agent.stop.current').click();
    assert.equal(await turns.count(), 1);
    assert.equal(await action('agent.stop').getAttribute('aria-label'), '正在确认停止');
    assert.equal(await action('agent.queue.pause').getAttribute('aria-disabled'), 'true');
    assert.equal(await queue.locator('[data-action-id^="agent.queue.run-now."]').first().getAttribute('aria-disabled'), 'true');
    assert.equal(await queue.locator('[data-action-id^="agent.queue.edit."]').first().getAttribute('aria-disabled'), 'true');
    note('current-stop remains pending and blocks resume/edit/run-now before acknowledgement');
    await turns.nth(1).waitFor();
    assert.match(await turns.nth(1).innerText(), /排队第一条/);
    assert.equal(await queue.locator('[data-queue-request]').innerText(), '排队第二条');
    assert.equal(await input.inputValue(), '没有发送的草稿');
    assert.equal(await queue.getAttribute('data-paused'), 'false');
    await shot('current-continues');
    note('matching current-stop acknowledgement admits only FIFO head and preserves ordinary draft');
    await load();
    await send('全部停止后保留甲');
    await send('全部停止后保留乙');
    await input.fill('全部停止的未提交草稿');
    await action('agent.queue.expand').click();
    await open();
    await action('agent.stop.all').click();
    assert.equal(await turns.count(), 1);
    assert.equal(await action('agent.stop').getAttribute('aria-label'), '正在确认停止');
    await send('确认停止期间追加丙');
    assert.equal(await turns.count(), 1);
    await input.fill('恢复前的草稿');
    await page.waitForFunction(() => document.querySelector('[data-mobile-agent-queue]')?.getAttribute('data-paused') === 'true');
    assert.equal(await turns.count(), 1);
    assert.deepEqual(await queue.locator('[data-queue-request]').allTextContents(), ['全部停止后保留甲', '全部停止后保留乙', '确认停止期间追加丙']);
    await shot('all-paused');
    note('all-stop retains complete topic queue including pending additions, then pauses after acknowledgement');
    await action('agent.queue.pause').click();
    await turns.nth(1).waitFor();
    assert.match(await turns.nth(1).innerText(), /全部停止后保留甲/);
    assert.equal(await input.inputValue(), '恢复前的草稿');
    note('explicit resume continues FIFO and keeps unsent text');
    await load();
    await open();
    assert.equal(await panel.getByText('保留已产生的内容', { exact: true }).count(), 1);
    await action('agent.stop.current').click();
    await action('agent.stop').waitFor({ state: 'hidden' });
    assert.equal(await turns.count(), 1);
    assert.equal(await queue.count(), 0);
    note('empty queue current-stop preserves original output without inventing another turn');
    await load('agent-desktop-approval');
    await noMode();
    await open();
    await shot('desktop-continuation-choice');
    await page.keyboard.press('Escape');
    await send('手机自然输入继续原话题');
    assert.equal(await turns.count(), 1);
    await action('agent.queue.expand').click();
    assert.equal(await queue.locator('[data-queue-request]').innerText(), '手机自然输入继续原话题');
    await queue.locator('[data-action-id^="agent.queue.edit."]').click();
    await noMode();
    await action('agent.queue.edit.cancel').click();
    note('Desktop approval continuation and queue editing retain the same natural input grammar');
    await page.close();
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(`${out}/checks.json`, JSON.stringify({ result: 'PASS', observations, errors }, null, 2));
  process.stdout.write(`${JSON.stringify({ result: 'PASS', observations: observations.length, errors }, null, 2)}\n`);
} catch (error) {
  await page?.screenshot({ path: `${out}/failure.png` }).catch(() => {});
  await fs.writeFile(`${out}/failure.json`, JSON.stringify({ error: error.stack, observations, errors }, null, 2));
  throw error;
} finally { await browser.close(); }
