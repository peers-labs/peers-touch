/**
 * Browser evidence for the real MobileApp root, including touch navigation.
 * Run with `make run-prototype` (defaults to port 3200).
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const { chromium } = createRequire(resolve(repo, 'apps/desktop/package.json'))('@playwright/test');
const out = resolve(repo, process.env.PROTOTYPE_EVIDENCE_DIR ?? 'apps/mobile/src-tauri/target/prototype-primary');
const portal = process.env.PROTOTYPE_PORTAL_URL ?? 'http://127.0.0.1:3200/?site=mobile';
const scenario = new URL(portal);
scenario.searchParams.set('scenario', 'primary-continuity');
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ headless: true, channel: process.env.PROTOTYPE_BROWSER_CHANNEL });
const tab = (root, label) => root.locator(`.pt-mobile-tabbar button[aria-label="${label}"]`);
const active = (root, id) => root.locator(`.ma-root[data-tab="${id}"] [data-ma-page="${id}"]`);
const shot = (el, name) => el.screenshot({ path: resolve(out, `${name}.png`) });
const report = {};

async function sampleFrames(root, duration) {
  return root.evaluate((el, duration) => new Promise(resolve => {
    const start = performance.now(), frames = [];
    const content = { chats: '[data-conversation-row]', moments: '.ma-moment',
      agent: '[data-conversation-row]', settings: '[data-me-profile]' };
    function capture() {
      const tab = el.dataset.tab;
      const page = el.querySelector(`[data-ma-page="${tab}"]`);
      const visible = node => node?.getBoundingClientRect().height > 0 && getComputedStyle(node).visibility !== 'hidden';
      // The outer Portal may scroll to fit a tap target; measure inside the phone.
      const origin = el.getBoundingClientRect().top;
      const bounds = sel => {
        const { y, height } = el.querySelector(sel).getBoundingClientRect();
        return [y - origin, height];
      };
      frames.push({
        tab, canvas: getComputedStyle(el).backgroundColor,
        chrome: ['.pt-mobile-statusbar', '.ma-body', '.pt-mobile-tabbar'].map(bounds),
        count: [...(page?.querySelectorAll(content[tab]) ?? [])].filter(visible).length,
        empty: visible(page?.querySelector('.ma-list-empty')),
        busy: Boolean(page?.querySelector('[aria-busy="true"], .pt-spinner, [role="progressbar"]')),
        presented: visible(page) && getComputedStyle(page).opacity === '1',
      });
      if (performance.now() - start < duration) requestAnimationFrame(capture);
      else resolve(frames);
    }
    requestAnimationFrame(capture);
  }), duration);
}

function assertFrames(frames) {
  assert.ok(frames.length > 5);
  frames.forEach(frame => {
    assert.deepEqual(frame.chrome, frames[0].chrome, 'status bar, body and tab bar retain their rects');
    assert.equal(frame.canvas, frames[0].canvas, 'shared canvas');
    assert.ok(frame.presented && !frame.busy && (frame.count > 0 || frame.empty), JSON.stringify(frame));
  });
}

async function toolbar(page) {
  return page.locator('.ma-primary-toolbar').evaluate(el => {
    const relative = node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      const { x: left, y: top } = el.closest('.ma-root').getBoundingClientRect();
      return [x - left, y - top, width, height];
    };
    return {
      rail: relative(el),
      scopeHeight: el.querySelector('.ma-primary-scope').getBoundingClientRect().height,
      actions: [...el.querySelectorAll(':scope > button')].map(button => [
        relative(button), button.dataset.emphasis, getComputedStyle(button).borderRadius,
      ]),
    };
  });
}

async function cover(el) {
  return el.evaluate(el => {
    const frame = el.querySelector('[data-empty-profile-cover]');
    const avatar = el.nextElementSibling.querySelector('[data-hero-avatar]');
    const bounds = node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height, getComputedStyle(node).borderRadius];
    };
    const ring = getComputedStyle(avatar);
    const ar = avatar.getBoundingClientRect();
    const edge = el.getBoundingClientRect().bottom;
    const status = el.closest('.ma-root').querySelector('.ma-statusbar').getBoundingClientRect();
    const name = el.closest('.ma-hero').querySelector('[data-hero-name]').getBoundingClientRect();
    return {
      bounds: bounds(el), outline: frame ? bounds(frame) : null,
      outlineStyle: frame ? getComputedStyle(frame).borderBottomStyle : null,
      image: getComputedStyle(el).backgroundImage !== 'none',
      statusTop: status.top,
      nameGap: edge - name.bottom,
      avatarSplit: [edge - ar.top, ar.bottom - edge],
      avatarInFront: avatar.contains(document.elementFromPoint(ar.left + ar.width / 2, edge - 1)),
      ring: [ring.outlineStyle, ring.outlineWidth, ring.outlineColor],
    };
  });
}

try {
  const page = await browser.newPage({ viewport: { width: 554, height: 1280 }, hasTouch: true, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(portal, { waitUntil: 'networkidle' });
  const frame = page.getByRole('region', { name: 'Mobile device preview' });
  const root = frame.locator('.ma-root');
  await tab(frame, '消息').waitFor();
  await page.getByRole('button', { name: '全屏预览', exact: true }).click();
  await shot(frame, '01-messages');
  const chats = await toolbar(active(frame, 'chats'));
  await tab(frame, '动态').tap();
  assert.deepEqual(await toolbar(active(frame, 'moments')), chats, 'rail dimensions and action presentation match');
  assert.equal(chats.rail[3], 52);
  assert.deepEqual(chats.actions.map(([box]) => box.slice(2)), [[44, 44], [44, 44]]);
  await shot(frame, '02-moments');
  const feed = active(frame, 'moments').locator('.ma-moments-scroll');
  const position = await feed.evaluate(el => { el.scrollTop = 280; return el.scrollTop; });
  assert.ok(position > 0);
  await tab(frame, '我的').tap();
  const primary = active(frame, 'settings');
  assert.equal(await primary.locator('.ma-primary-toolbar').count(), 0, 'Me has no placeholder toolbar');
  await shot(frame, '03-me-empty');
  await page.getByRole('button', { name: '退出全屏预览', exact: true }).click();
  await tab(frame, '动态').tap();
  assert.equal(await feed.evaluate(el => el.scrollTop), position, 'returning to Moments retains scroll');
  await tab(frame, '消息').tap();
  const switching = sampleFrames(root, 1000);
  await page.waitForTimeout(70);
  await tab(frame, '动态').tap();
  await tab(frame, 'Agent').tap();
  await tab(frame, '我的').tap();
  await tab(frame, '动态').tap();
  const frames = await switching;
  assertFrames(frames);
  assert.deepEqual([...new Set(frames.map(frame => frame.tab))].sort(), ['agent', 'chats', 'moments', 'settings']);

  // Chromium touch input, not a synthetic JavaScript click or tab dispatch.
  const touch = await page.context().newCDPSession(page);
  const body = await root.locator('.ma-body').boundingBox();
  const startX = body.x + body.width * .72, y = body.y + body.height * .65;
  const gesture = sampleFrames(root, 350);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y }] });
  for (const distance of [25, 60, 115, 155]) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: startX - distance, y }] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const gestureFrames = await gesture;
  assertFrames(gestureFrames);
  assert.equal(gestureFrames.at(-1).tab, 'agent');
  await tab(frame, '我的').tap();

  const slot = primary.locator('[data-hero-cover]');
  const empty = await cover(slot);
  assert.deepEqual(empty.outline, empty.bounds);
  assert.equal(empty.outlineStyle, 'dashed');
  assert.ok(Math.abs(empty.bounds[3] - Math.min(248, Math.max(174, empty.bounds[2] / 2))) <= 1);
  assert.equal(empty.bounds[1], empty.statusTop);
  assert.ok(empty.nameGap >= 8);
  assert.deepEqual(empty.avatarSplit, [34, 34]);
  assert.equal(empty.avatarInFront, true);
  assert.deepEqual(empty.ring, ['solid', '2px', 'rgb(255, 255, 255)']);
  assert.equal(empty.image, false);
  const asset = resolve(repo, process.env.PROTOTYPE_COVER_FILE ?? 'packages/prototypes/mobile/chat/src/assets/logo.png');
  await slot.locator('input[type=file]').setInputFiles(asset);
  await primary.locator('[data-cover-image]').waitFor();
  const uploaded = await cover(slot);
  assert.equal(uploaded.image, true);
  assert.equal(uploaded.outline, null);
  assert.deepEqual(uploaded.bounds, empty.bounds);
  assert.deepEqual(uploaded.avatarSplit, empty.avatarSplit);
  assert.equal(uploaded.avatarInFront, true);
  assert.deepEqual(uploaded.ring, empty.ring);
  await page.getByRole('button', { name: '全屏预览', exact: true }).click();
  await shot(frame, '04-me-uploaded-sample');
  assert.deepEqual(errors, []);
  report.portal = { toolbar: chats, sampledFrames: frames.length, gestureFrames: gestureFrames.length, retainedScroll: position, empty, uploaded };
  await page.close();

  const coverUrl = new URL(portal);
  coverUrl.searchParams.set('scenario', 'me-cover');
  const pullPage = await browser.newPage({ viewport: { width: 554, height: 700 }, hasTouch: true });
  const pullErrors = [];
  pullPage.on('pageerror', error => pullErrors.push(error.message));
  await pullPage.goto(coverUrl.href, { waitUntil: 'networkidle' });
  await pullPage.getByRole('button', { name: '全屏预览', exact: true }).click();
  const phone = pullPage.getByRole('region', { name: 'Mobile device preview' });
  const scrollPage = phone.locator('.ma-me');
  const photo = phone.locator('[data-hero-cover][data-cover-image]');
  const home = await cover(photo);
  const touchInput = await pullPage.context().newCDPSession(pullPage);
  const start = { x: home.bounds[0] + home.bounds[2] / 2, y: home.bounds[1] + 96 };
  const gestureInput = (type, points) => touchInput.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await shot(phone, 'me-cover-rest');
  await gestureInput('touchStart', [start]);
  for (const distance of [20, 45, 90, 140]) {
    await gestureInput('touchMove', [{ ...start, y: start.y + distance }]);
  }
  await photo.evaluate(el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const pulled = await cover(photo);
  assert.ok(pulled.bounds[3] > home.bounds[3] + 45 && pulled.bounds[3] < home.bounds[3] + 112);
  assert.deepEqual(pulled.bounds.slice(0, 3), home.bounds.slice(0, 3), 'only the cover bottom moves');
  assert.deepEqual(pulled.avatarSplit, home.avatarSplit, 'avatar stays attached to the seam');
  assert.equal(pulled.nameGap, home.nameGap);
  assert.equal(pulled.avatarInFront, true);
  await shot(phone, 'me-cover-pulled');
  await gestureInput('touchEnd', []);
  await pullPage.waitForFunction(height => (
    document.querySelector('[data-hero-cover]').getBoundingClientRect().height === height
  ), home.bounds[3]);
  assert.deepEqual((await cover(photo)).bounds, home.bounds, 'release returns to the resting geometry');

  assert.ok(await scrollPage.evaluate(el => el.scrollHeight > el.clientHeight), 'ordinary-scroll probe must overflow');
  await scrollPage.evaluate(el => { el.scrollTop = 220; });
  await pullPage.waitForFunction(() => document.querySelector('.ma-me').hasAttribute('data-cover-scrolled'));
  const scrolled = await scrollPage.evaluate(el => el.scrollTop);
  await gestureInput('touchStart', [{ ...start, y: start.y + 66 }]);
  await gestureInput('touchMove', [{ ...start, y: start.y + 111 }]);
  assert.equal(await scrollPage.getAttribute('data-cover-pulling'), null, 'ordinary scroll does not stretch the cover');
  await gestureInput('touchEnd', []);
  assert.ok(await scrollPage.evaluate(el => el.scrollTop) < scrolled, 'ordinary touch scroll remains native');
  await scrollPage.evaluate(el => { el.scrollTop = 0; });
  await pullPage.emulateMedia({ reducedMotion: 'reduce' });
  await gestureInput('touchStart', [start]);
  await gestureInput('touchMove', [{ ...start, y: start.y + 80 }]);
  assert.equal(await scrollPage.getAttribute('data-cover-pulling'), null, 'reduced motion skips elasticity');
  await gestureInput('touchEnd', []);
  assert.deepEqual(pullErrors, []);
  report.meCoverPull = { restingHeight: home.bounds[3], pulledHeight: pulled.bounds[3], avatarSplit: pulled.avatarSplit };
  await pullPage.close();

  for (const [id, label] of [['chats', '消息'], ['moments', '动态']]) {
    const probe = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const device = probe.getByRole('region', { name: 'Mobile device preview' });
    const root = device.locator('.ma-root');
    await probe.goto(scenario.href);
    if (id === 'moments') await tab(device, label).tap();
    await active(device, id).locator('.ma-list-empty').waitFor();
    const pending = sampleFrames(root, 4500);
    const render = await pending;
    assertFrames(render);
    assert.ok(render[0].empty && render[0].count === 0);
    assert.deepEqual([...new Set(render.map(frame => `${frame.count}:${frame.empty}`))], ['0:true', '1:false']);
    assert.equal(render.filter(frame => frame.count === 1).length > 5, true);
    report[id] = { sampledFrames: render.length, confirmedEmptyThenOneItem: true };
    await shot(device, `05-${id}-settled`);
    await probe.close();
  }
  await writeFile(resolve(out, 'continuity.json'), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  await browser.close();
}
