/**
 * Exercise the real Mobile draft and its shared craft battery.
 * Evidence stays outside source; mutations below are negative controls only.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCraftBattery } from '../../../../../tooling/scripts/ui-system/craft-battery.mjs';

const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const { chromium } = createRequire(resolve(repo, 'apps/desktop/package.json'))('@playwright/test');
const base = process.env.PROTOTYPE_PORTAL_URL ?? 'http://127.0.0.1:3200/';
const out = resolve(process.env.PROTOTYPE_EVIDENCE_DIR ?? '/tmp/mobile-agent-queue-craft');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.PROTOTYPE_BROWSER_CHANNEL });
const observations = [];
const errors = [];
let activePage;
try {
  for (const scenario of [
    { name: '390-light', width: 390, height: 844, theme: 'light' },
    { name: '390-dark', width: 390, height: 844, theme: 'dark' },
    { name: '320-short', width: 320, height: 568, theme: 'light' },
  ]) {
    const page = activePage = await browser.newPage({ viewport: { width: scenario.width, height: scenario.height }, hasTouch: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    const url = new URL(base);
    url.searchParams.set('site', 'mobile');
    url.searchParams.set('preview', 'fullscreen');
    url.searchParams.set('scenario', 'agent-approval');
    url.searchParams.set('theme', scenario.theme);
    await page.goto(url.href);
    const surface = page.locator('[data-mobile-agent-surface]:visible');
    await surface.waitFor();
    const serving = await page.locator('.prototype-portal-worktree [title]').getAttribute('title');
    assert.ok([repo.replace(/\/$/, ''), repo.replace(/\/$/, '').replace('/home/', '/data00/home/')].includes(serving));
    const action = id => surface.locator(`[data-action-id="${id}"]`);
    const input = surface.getByRole('textbox', { name: '给 Agent 的请求' });
    const queue = surface.locator('[data-mobile-agent-queue]');
    const frame = surface.locator('.ptc-mobile-agent-composer > .pt-field-frame');
    const order = () => queue.locator('[data-reorder-item]').evaluateAll(rows => rows.map(row => row.dataset.reorderItem));
    const rect = locator => locator.evaluate(el => el.getBoundingClientRect().toJSON());
    const note = (check, extra = {}) => observations.push({ scenario: scenario.name, check, ...extra });
    const craft = async () => {
      const result = await runCraftBattery(page, '[data-mobile-agent-surface]');
      assert.deepEqual(result.offenders, [], 'shared Mobile craft battery');
      return result;
    };
    const boundary = async () => {
      const q = await rect(queue), f = await rect(frame);
      assert.equal(f.top - q.bottom, 8);
      assert.equal(q.left, f.left);
      assert.equal(q.right, f.right);
      await queue.locator('.pt-reorder-actions > .pt-icon-button:visible,.ptc-mobile-agent-queue-rail > .pt-icon-button:visible').evaluateAll(actions => {
        for (const a of actions) {
          const r = a.getBoundingClientRect();
          if (r.width < 44 || r.height < 44) throw new Error('Queue action below touch minimum');
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          if (!hit || !a.contains(hit)) throw new Error(`Covered queue action ${a.dataset.actionId}`);
        }
      });
      return { gap: f.top - q.bottom, width: q.width };
    };
    const texts = ['保留桌面端完整工作，只检查移动续接', '第二条请求', '第三条请求'];
    for (const text of texts) { await input.fill(text); await action('agent.send').click(); }
    assert.equal(await queue.getAttribute('data-expanded'), 'false');
    assert.equal(await action('agent.queue.expand').getAttribute('aria-label'), '展开 3 条排队请求');
    const foldedFrame = await rect(frame);
    await page.locator('.mp-device').screenshot({ path: resolve(out, `collapsed-${scenario.name}.png`) });
    await action('agent.queue.expand').click();
    assert.equal(await queue.locator('.ptc-mobile-agent-queue-header').count(), 0);
    assert.equal(await queue.locator('.ptc-mobile-agent-queue-state').innerText(), '3 条待发送');
    assert.deepEqual(await rect(frame), foldedFrame, 'expanding must not move the writing dock');
    const geometry = await boundary();
    const battery = await craft();
    await page.mouse.move(0, 0);
    await page.locator('.mp-device').screenshot({ path: resolve(out, `expanded-${scenario.name}.png`) });
    note('collapsed count, opaque unframed queue, aligned writing edge and compact continuous rows', { geometry, battery });
    if (scenario.name === '390-light') {
      const hover = action(`agent.queue.run-now.${(await order())[0]}`);
      await hover.hover();
      assert.equal(await hover.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
      assert.deepEqual((await craft()).offenders, []);
      await page.locator('.mp-device').screenshot({ path: resolve(out, `hover-${scenario.name}.png`) });
      await page.mouse.move(0, 0);
      note('hover feedback belongs to one row without a separate button plate');
    }
    await action('agent.queue.expand').click();
    assert.deepEqual(await rect(frame), foldedFrame, 'folding must not move the writing dock');
    await action('agent.queue.expand').click();
    note('fold and expand preserve dock position');

    const originalIds = await order();
    await input.fill('没有提交的原草稿');
    await action(`agent.queue.edit.${originalIds[1]}`).click();
    assert.equal(await input.inputValue(), texts[1]);
    assert.equal(await action('agent.queue.pause').getAttribute('aria-disabled'), 'true');
    await input.fill('取消掉的修改');
    await action('agent.queue.edit.cancel').click();
    assert.equal(await input.inputValue(), '没有提交的原草稿');
    assert.equal(await queue.locator(`[data-queue-request="${originalIds[1]}"]`).innerText(), texts[1]);
    assert.equal(await queue.getAttribute('data-paused'), 'false');
    note('edit and cancel restore draft, request and pause state');
    await action(`agent.queue.edit.${originalIds[1]}`).click();
    await input.fill('保存后的第二条');
    await action('agent.queue.edit.save').click();
    assert.equal(await input.inputValue(), '没有提交的原草稿');
    assert.deepEqual(await order(), originalIds);
    assert.equal(await queue.locator(`[data-queue-request="${originalIds[1]}"]`).innerText(), '保存后的第二条');
    await action('agent.queue.pause').click();
    assert.equal(await queue.getAttribute('data-paused'), 'true');
    assert.equal(await queue.locator('.ptc-mobile-agent-queue-status').innerText(), '已暂停');
    await action('agent.queue.pause').click();
    assert.equal(await queue.getAttribute('data-paused'), 'false');
    note('save keeps stable ID and order; pause and resume retain draft');

    await input.fill('多行草稿第一行\n第二行\n第三行\n第四行\n第五行');
    await boundary();
    await action('agent.attach').click();
    const popover = page.locator('.ptc-mobile-agent-attachment-popover:visible');
    await popover.waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await input.inputValue(), '多行草稿第一行\n第二行\n第三行\n第四行\n第五行');
    await craft();
    await page.locator('.mp-device').screenshot({ path: resolve(out, `multiline-${scenario.name}.png`) });
    note('multiline draft and attachment close preserve owner geometry');
    await input.fill('没有提交的原草稿');

    if (scenario.name === '390-light') {
      const handle = action(`reorder.${originalIds[0]}.handle`);
      await handle.focus();
      await page.keyboard.press('Space');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Space');
      assert.deepEqual(await order(), [originalIds[1], originalIds[0], originalIds[2]]);
      await input.focus();
      const session = await page.context().newCDPSession(page);
      const rowRect = id => rect(queue.locator(`[data-queue-request="${id}"]`));
      const touch = (type, x, y) => session.send('Input.dispatchTouchEvent', { type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
      let from = await rowRect(originalIds[1]), to = await rowRect(originalIds[2]);
      await touch('touchStart', from.x + 20, from.y + from.height / 2);
      await queue.locator(`[data-reorder-item="${originalIds[1]}"][data-reordering="true"]`).waitFor();
      await touch('touchMove', to.x + 20, to.y + to.height / 2);
      await touch('touchEnd');
      assert.deepEqual(await order(), [originalIds[0], originalIds[2], originalIds[1]]);
      const kept = await order();
      from = await rowRect(kept[0]);
      const bounds = await rect(queue);
      await touch('touchStart', from.x + 20, from.y + from.height / 2);
      await queue.locator(`[data-reorder-item="${kept[0]}"][data-reordering="true"]`).waitFor();
      await touch('touchMove', from.x + 20, bounds.top - 20);
      await touch('touchEnd');
      assert.deepEqual(await order(), kept);
      await session.detach();
      note('keyboard reorder, touch hold reorder and outside cancellation preserve stable identities');

      const before = await craft();
      const originalStyle = await queue.getAttribute('style');
      await queue.evaluate(el => { el.style.bottom = 'calc(100% - 8px)'; el.style.width = '85%'; });
      const wrongBoundary = await runCraftBattery(page, '[data-mobile-agent-surface]');
      assert.ok(wrongBoundary.offenders.some(item => item.rule === 'mobile-queue-writing-boundary'));
      await queue.evaluate((el, value) => value === null ? el.removeAttribute('style') : el.setAttribute('style', value), originalStyle);
      const group = queue.locator('.pt-reorder-actions').first();
      await group.evaluate(el => { el.style.gap = '16px'; });
      const wrongGap = await runCraftBattery(page, '[data-mobile-agent-surface]');
      assert.ok(wrongGap.offenders.some(item => item.rule === 'mobile-queue-action-group-gap'));
      await group.evaluate(el => el.removeAttribute('style'));
      const glyph = group.locator('.pt-button-content').first();
      await glyph.evaluate(el => { el.style.justifyContent = 'center'; });
      const wrongGlyph = await runCraftBattery(page, '[data-mobile-agent-surface]');
      assert.ok(wrongGlyph.offenders.some(item => item.rule === 'mobile-queue-action-glyph-gap'));
      await glyph.evaluate(el => el.removeAttribute('style'));
      await queue.evaluate(el => { el.style.border = '1px solid black'; el.style.background = 'transparent'; });
      const wrongCard = await runCraftBattery(page, '[data-mobile-agent-surface]');
      assert.ok(wrongCard.offenders.some(item => item.rule === 'mobile-queue-added-card'));
      await queue.evaluate((el, value) => value === null ? el.removeAttribute('style') : el.setAttribute('style', value), originalStyle);
      const row = queue.locator('[data-reorder-item]').first();
      await row.evaluate(el => { el.style.minHeight = '64px'; });
      const wrongDensity = await runCraftBattery(page, '[data-mobile-agent-surface]');
      assert.ok(wrongDensity.offenders.some(item => item.rule === 'mobile-queue-row-density'));
      await row.evaluate(el => el.removeAttribute('style'));
      const button = group.locator('.pt-icon-button').first();
      await button.evaluate(el => { el.style.background = 'rgb(230, 230, 230)'; });
      const wrongPlate = await runCraftBattery(page, '[data-mobile-agent-surface]');
      assert.ok(wrongPlate.offenders.some(item => item.rule === 'mobile-queue-action-plate'));
      await button.evaluate(el => el.removeAttribute('style'));
      assert.deepEqual((await craft()).offenders, before.offenders);
      note('negative controls reject overlapping boundary, separated actions, added card, tall rows and button plates',
        { wrongBoundary, wrongGap, wrongGlyph, wrongCard, wrongDensity, wrongPlate });
    }

    if (scenario.name === '320-short') {
      await action('agent.queue.pause').click();
      for (let index = 4; index <= 9; index++) {
        await input.fill(`第 ${index} 条排队请求`);
        await action('agent.send').click();
      }
      const list = queue.locator('.ptc-mobile-agent-queue-list');
      const railBeforeScroll = await rect(queue.locator('.ptc-mobile-agent-queue-rail'));
      assert.equal(await list.evaluate(el => el.scrollHeight > el.clientHeight), true);
      await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
      assert.deepEqual(await rect(queue.locator('.ptc-mobile-agent-queue-rail')), railBeforeScroll);
      const ids = await order();
      await action(`agent.queue.edit.${ids.at(-1)}`).click();
      assert.equal(await input.inputValue(), '第 9 条排队请求');
      await action('agent.queue.edit.cancel').click();
      await input.fill('没有提交的原草稿');
      await craft();
      await page.locator('.mp-device').screenshot({ path: resolve(out, 'overflow-320-short.png') });
      await list.evaluate(el => { el.scrollTop = 0; });
      note('overflow scroll retains lower controls and exposes the selected request for editing');
    }

    const beforeRun = await order();
    const selected = beforeRun[1];
    const selectedText = await queue.locator(`[data-queue-request="${selected}"]`).innerText();
    await action(`agent.queue.run-now.${selected}`).click();
    assert.deepEqual(await order(), beforeRun.filter(id => id !== selected));
    assert.equal(await input.inputValue(), '没有提交的原草稿');
    await surface.locator('.ptc-mobile-agent-request p').filter({ hasText: selectedText }).last().waitFor();
    note('run-now consumes only the selected request and retains the original draft');
    await page.close();
  }
  assert.deepEqual(errors, []);
  await writeFile(resolve(out, 'checks.json'), JSON.stringify({ result: 'PASS', base, repo, observations, errors }, null, 2) + '\n');
  process.stdout.write(`${JSON.stringify({ result: 'PASS', checks: observations.length, out }, null, 2)}\n`);
} catch (error) {
  if (activePage && !activePage.isClosed()) await activePage.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {});
  await writeFile(resolve(out, 'failure.json'), JSON.stringify({ observations, errors, error: error.stack }, null, 2) + '\n');
  throw error;
} finally { await browser.close(); }
