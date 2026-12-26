/**
 * Browser evidence for the real MobileApp root, including touch navigation.
 * Run with `make run-prototype` (defaults to port 3200).
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
  return page.locator('[data-module-header]').evaluate(el => {
    const relative = node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      const { x: left, y: top } = el.closest('.ma-root').getBoundingClientRect();
      return [x - left, y - top, width, height];
    };
    return {
      rail: relative(el),
      scopeHeight: el.querySelector('.pt-segmented').getBoundingClientRect().height,
      actions: [...el.querySelectorAll('.pt-subbar-trailing > button')].map(button => [
        relative(button), button.dataset.emphasis, getComputedStyle(button).borderRadius,
      ]),
    };
  });
}

async function assertSearch(module, open, cancel) {
  const header = module.locator('[data-module-header]');
  const body = module.locator('[data-module-body]');
  assert.equal(await header.count(), 1);
  assert.equal(await body.count(), 1);
  const before = await header.boundingBox();
  const bodyBefore = await body.boundingBox();
  const trigger = header.locator(`[data-action-id="${open}"]`);
  const field = header.locator('[data-module-search] input');
  await trigger.tap();
  await field.fill('no-such-result');
  assert.equal(await header.locator('.pt-segmented').count(), 0);
  assert.deepEqual(await header.boundingBox(), before);
  assert.deepEqual(await body.boundingBox(), bodyBefore);
  await field.press('Escape');
  assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
  await trigger.tap();
  assert.equal(await field.inputValue(), '');
  await header.locator(`[data-action-id="${cancel}"]`).tap();
  assert.equal(await field.count(), 0);
  assert.deepEqual(await header.boundingBox(), before);
}

async function cover(el) {
  return el.evaluate(el => {
    const frame = el.querySelector('[data-empty-profile-cover]');
    const avatar = el.nextElementSibling.querySelector('[data-hero-avatar]');
    const bounds = node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height, getComputedStyle(node).borderRadius];
    };
    const ring = getComputedStyle(avatar.firstElementChild);
    const cr = el.getBoundingClientRect();
    const ar = avatar.getBoundingClientRect();
    const edge = cr.bottom;
    const status = el.closest('.ma-root').querySelector('.ma-statusbar').getBoundingClientRect();
    const name = el.closest('[data-me-profile]').querySelector('[data-hero-name]').getBoundingClientRect();
    return {
      bounds: bounds(el), outline: frame ? bounds(frame) : null,
      outlineStyle: frame ? getComputedStyle(frame).borderBottomStyle : null,
      image: Boolean(el.querySelector(':scope > img')),
      statusTop: status.top,
      statusHeight: status.height,
      nameGap: name.top - edge,
      nameAfterAvatar: name.left >= ar.right,
      avatarInset: ar.left - cr.left,
      avatarSplit: [edge - ar.top, ar.bottom - edge],
      avatarInFront: avatar.contains(document.elementFromPoint(ar.left + ar.width / 2, edge - 1)),
      ring: ring.boxShadow,
    };
  });
}

async function pickProfileImage(page, profile, field, file) {
  const target = field === 'header' ? 'cover' : 'avatar';
  await profile.locator(`[data-hero-${target}]`).press('Enter');
  const edit = profile.locator(`[data-action-id="settings.profile.change-${field}"]`);
  const { width, height } = await edit.boundingBox();
  assert.deepEqual([width, height], [44, 44]);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), edit.tap()]);
  assert.equal(await chooser.element().getAttribute('data-profile-image-input'), field);
  await chooser.setFiles(file);
}

async function assertProfileImages(profile, empty, { header, avatar }) {
  const slot = profile.locator('[data-hero-cover]');
  for (const [image, expected] of [
    [slot.locator(':scope > img'), header],
    [profile.locator('[data-hero-avatar] img'), avatar],
  ]) {
    if (expected === undefined) {
      assert.equal(await image.count(), 0, 'unselected slot stays empty');
      continue;
    }
    await image.waitFor();
    const source = await image.evaluate(async el => {
      await el.decode();
      return el.currentSrc;
    });
    assert.match(source, /^data:image\/[^;]+;base64,/);
    assert.equal(source.slice(source.indexOf(',') + 1), expected, 'slot retains the selected image bytes');
  }
  const actual = await cover(slot);
  assert.deepEqual(actual, {
    ...empty,
    image: header !== undefined,
    outline: header === undefined ? empty.outline : null,
    outlineStyle: header === undefined ? empty.outlineStyle : null,
  }, 'image selection preserves resting identity geometry');
  return actual;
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
  await assertSearch(active(frame, 'chats'), 'ma.rail-search', 'ma.rail-search-close');
  await tab(frame, '动态').tap();
  assert.deepEqual(await toolbar(active(frame, 'moments')), chats, 'rail dimensions and action presentation match');
  assert.equal(chats.rail[3], 52);
  assert.deepEqual(chats.actions.map(([box]) => box.slice(2)), [[44, 44], [44, 44]]);
  await shot(frame, '02-moments');
  await assertSearch(active(frame, 'moments'), 'ma.subbar-search', 'ma.subbar-search-close');
  await tab(frame, 'Agent').tap();
  assert.deepEqual(await toolbar(active(frame, 'agent')), chats, 'Agent uses the same fixed header');
  await shot(frame, '02b-agent');
  await assertSearch(active(frame, 'agent'), 'agent.search', 'agent.search.cancel');
  await tab(frame, '动态').tap();
  const feed = active(frame, 'moments').locator('.ma-moments-scroll');
  const feedHeader = active(frame, 'moments').locator('[data-module-header]');
  const headerPosition = await feedHeader.boundingBox();
  const position = await feed.evaluate(el => { el.scrollTop = 280; return el.scrollTop; });
  assert.ok(position > 0);
  assert.deepEqual(await feedHeader.boundingBox(), headerPosition, 'only the content scrolls');
  await tab(frame, '我的').tap();
  const primary = active(frame, 'settings');
  assert.equal(await primary.locator('[data-mobile-scoped-module]').count(), 0, 'Me does not use a scoped module layout');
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
  assert.ok(Math.abs(empty.bounds[3] - (196 + empty.statusHeight)) <= 1);
  assert.equal(empty.bounds[1], empty.statusTop);
  assert.ok(empty.nameGap >= 0);
  assert.equal(empty.nameAfterAvatar, true);
  assert.equal(empty.avatarInset, 20);
  assert.deepEqual(empty.avatarSplit, [34, 34]);
  assert.equal(empty.avatarInFront, true);
  assert.match(empty.ring, /0px 0px 0px 2px/);
  assert.equal(empty.image, false);
  assert.equal(await primary.locator('[data-action-id^="settings.profile.change-"]').count(), 0,
    'edit actions do not compete with resting identity');
  await assertProfileImages(primary, empty, {});

  const coverFile = resolve(repo, process.env.PROTOTYPE_COVER_FILE ?? 'packages/prototypes/mobile/chat/src/assets/logo.png');
  const avatarFile = {
    name: 'avatar.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#2f6a50"/></svg>'),
  };
  const header = (await readFile(coverFile)).toString('base64');
  const avatar = avatarFile.buffer.toString('base64');
  assert.notEqual(header, avatar, 'cover and avatar fixtures must be distinguishable');

  await pickProfileImage(page, primary, 'header', coverFile);
  const uploaded = await assertProfileImages(primary, empty, { header });
  await pickProfileImage(page, primary, 'avatar', avatarFile);
  await assertProfileImages(primary, empty, { header, avatar });
  await page.getByRole('button', { name: '全屏预览', exact: true }).click();
  await shot(frame, '04-me-uploaded-sample');
  assert.deepEqual(errors, []);
  await page.close();

  // A fresh Portal session exercises avatar-first without a test-only image reset.
  const avatarPage = await browser.newPage({ viewport: { width: 554, height: 1280 }, hasTouch: true, reducedMotion: 'reduce' });
  const avatarErrors = [];
  avatarPage.on('pageerror', error => avatarErrors.push(error.message));
  await avatarPage.goto(portal, { waitUntil: 'networkidle' });
  const avatarFrame = avatarPage.getByRole('region', { name: 'Mobile device preview' });
  await tab(avatarFrame, '我的').tap();
  const avatarPrimary = active(avatarFrame, 'settings');
  const avatarFirstEmpty = await cover(avatarPrimary.locator('[data-hero-cover]'));
  await assertProfileImages(avatarPrimary, avatarFirstEmpty, {});
  await pickProfileImage(avatarPage, avatarPrimary, 'avatar', avatarFile);
  await assertProfileImages(avatarPrimary, avatarFirstEmpty, { avatar });
  await pickProfileImage(avatarPage, avatarPrimary, 'header', coverFile);
  await assertProfileImages(avatarPrimary, avatarFirstEmpty, { header, avatar });
  assert.deepEqual(avatarErrors, []);
  await avatarPage.close();
  report.portal = {
    toolbar: chats, sampledFrames: frames.length, gestureFrames: gestureFrames.length,
    retainedScroll: position, empty, uploaded,
    profileImageStates: ['empty', 'cover-only', 'avatar-only', 'both'],
  };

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
  await scrollPage.evaluate(el => {
    el.scrollTop = el.querySelector('[data-hero-cover]').getBoundingClientRect().height + 40;
  });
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
