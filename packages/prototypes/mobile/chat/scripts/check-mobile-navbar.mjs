/** Shared chrome proof through real routes and a real public-component fixture. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCraftBattery } from '../../../../../tooling/scripts/ui-system/craft-battery.mjs';

const repo = fileURLToPath(new URL('../../../../../', import.meta.url)).replace(/\/$/, '');
const realRepo = await fs.realpath(repo);
const { chromium, webkit } = createRequire(resolve(repo, 'apps/desktop/package.json'))('@playwright/test');
const base = process.env.PROTOTYPE_PORTAL_URL ?? 'http://127.0.0.1:3200/';
const out = resolve(process.env.PROTOTYPE_EVIDENCE_DIR ?? '/tmp/mobile-navbar-proof');
await fs.mkdir(out, { recursive: true });
const sourceFiles = [
  'packages/ui/web/src/mobile.tsx', 'packages/ui/web/src/styles.css',
  'packages/ui/composite/src/mobile-agent/mobile-agent.css',
  'packages/ui/composite/src/mobile-agent/MobileAgentPages.tsx',
  'packages/ui/composite/src/mobile-agent/MobileAgentSurface.tsx',
  'packages/prototypes/mobile/chat/src/app/screens.tsx',
  'packages/prototypes/mobile/chat/scripts/check-mobile-navbar.mjs',
  'tooling/scripts/ui-system/craft-battery.mjs',
];
const sourceBlobs = await Promise.all(sourceFiles.map(async path => ({
  path, digest: createHash('sha256').update(await fs.readFile(resolve(repo, path))).digest('hex'),
})));
const observations = [], errors = [];
const note = (sample, check, details = {}) => observations.push({ sample, check, ...details });
const selectedEngines = (process.env.PROTOTYPE_BROWSER_ENGINES ?? 'chromium,webkit').split(',');
let browser, page;
try {
  for (const [engineName, engine] of [['chromium', chromium], ['webkit', webkit]]) {
    if (!selectedEngines.includes(engineName)) continue;
    browser = await engine.launch({ headless: true });
    for (const sample of [
      { name: '390-light', width: 390, height: 844, theme: 'light' },
      { name: '390-dark', width: 390, height: 844, theme: 'dark' },
      { name: '320-short', width: 320, height: 568, theme: 'light' },
    ]) {
      const key = `${engineName}-${sample.name}`;
      page = await browser.newPage({ viewport: sample, hasTouch: true, reducedMotion: 'reduce' });
      page.setDefaultTimeout(8000);
      page.on('pageerror', error => errors.push({ sample: key, error: error.message }));
      const action = id => page.locator(`[data-action-id="${id}"]:visible`);
      const load = async scenario => {
        const url = new URL(base);
        for (const [name, value] of Object.entries({ site: 'mobile', scenario, preview: 'fullscreen', theme: sample.theme }))
          url.searchParams.set(name, value);
        await page.goto(url.href);
        await page.locator('.mp-device').waitFor();
        const serving = await page.locator('.prototype-portal-worktree [title]').getAttribute('title');
        assert.ok([repo, realRepo].includes(serving), `unexpected serving source ${serving}`);
      };
      const measure = async (name, selector = '.mp-device .pt-mobile-navbar:visible') => {
        const header = page.locator(selector);
        await header.evaluate(() =>
          new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const m = await header.evaluate(el => {
          const h = el.getBoundingClientRect(), phone = document.querySelector('.mp-device').getBoundingClientRect();
          const title = el.querySelector('.pt-mobile-navbar-title'), t = title.getBoundingClientRect();
          const back = el.querySelector('[data-action-id="mobile.nav.back"]')?.getBoundingClientRect();
          const range = document.createRange(); range.selectNodeContents(title);
          const ink = range.getBoundingClientRect();
          return { align: el.dataset.titleAlign, height: h.height, top: h.top - phone.top,
            backLeft: back ? back.left - h.left : null, backTop: back ? back.top - h.top : null,
            font: getComputedStyle(title).fontSize, titleCenterOffset: (t.left + t.right - h.left - h.right) / 2,
            inkCenterOffset: (ink.left + ink.right - h.left - h.right) / 2,
            overflow: title.scrollWidth > title.clientWidth,
            controls: [...el.querySelectorAll('.pt-mobile-navbar-side .pt-button')].map(button => {
              const b = button.getBoundingClientRect();
              return { id: button.dataset.actionId, width: b.width, height: b.height,
                left: b.left - h.left, right: b.right - h.left, top: b.top - h.top };
            }),
            titleLeft: t.left - h.left, titleRight: t.right - h.left };
        });
        assert.equal(m.height, 44, name);
        assert.equal(m.font, '14px', name);
        if (m.backLeft !== null) { assert.equal(m.backLeft, 4); assert.equal(m.backTop, 0); }
        for (const control of m.controls) { assert.equal(control.height, 44); assert.ok(control.width >= 44); }
        if (m.align === 'center') {
          assert.ok(Math.abs(m.titleCenterOffset) <= 1, `${name} center ${m.titleCenterOffset}`);
          if (!m.overflow) assert.ok(Math.abs(m.inkCenterOffset) <= 1, `${name} ink ${m.inkCenterOffset}`);
        }
        if (m.controls.length) {
          assert.ok(m.titleLeft >= m.controls[0].right);
          assert.ok(m.titleRight <= (m.controls[1]?.left ?? sample.width));
        }
        const battery = await runCraftBattery(page, selector.replace(':visible', ''));
        assert.deepEqual(battery.offenders, [], `${name}: ${JSON.stringify(battery.offenders)}`);
        note(key, name, m);
        return m;
      };
      const shot = name => page.locator('.mp-device').screenshot({ path: `${out}/${name}-${key}.png` });
      await load('agent-desktop-result');
      await measure('agent-conversation');
      const input = page.getByRole('textbox', { name: '给 Agent 的请求' });
      await input.fill('顶栏往返后保留的草稿');
      const disclosure = page.locator('.pt-turn-transcript__trigger').first();
      await disclosure.click();
      const expanded = await disclosure.getAttribute('aria-expanded');
      const scroller = page.locator('.ptc-mobile-agent-conversation');
      const settleReading = (requireMovement = false) => scroller.evaluate((el, requireMovement) =>
        new Promise((resolve, reject) => {
          const started = performance.now();
          let last = el.scrollTop, stableFrames = 0;
          const frame = () => {
            const current = el.scrollTop;
            stableFrames = current === last ? stableFrames + 1 : 0;
            last = current;
            if (stableFrames >= 6 && (!requireMovement || current > 0)) return resolve(current);
            if (performance.now() - started > 1500) return reject(new Error(`Reader did not settle at ${current}`));
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }), requireMovement);
      await scroller.hover();
      await page.mouse.wheel(0, 350);
      await settleReading(true);
      const reading = await scroller.evaluate(el => el.scrollTop);
      await action('agent.profile').click();
      await measure('agent-profile'); await shot('agent-profile');
      await action('mobile.nav.back').click();
      await settleReading();
      assert.equal(await input.inputValue(), '顶栏往返后保留的草稿');
      assert.equal(await disclosure.getAttribute('aria-expanded'), expanded);
      assert.ok(Math.abs(await scroller.evaluate(el => el.scrollTop) - reading) <= 1,
        `profile return ${await scroller.evaluate(el => el.scrollTop)} vs ${reading}`);
      for (const [id, name] of [['agent.menu.files', 'agent-files'], ['agent.menu.topics', 'agent-topics']]) {
        await action('agent.more').click(); await action(id).click();
        await measure(name); await action('mobile.nav.back').click(); await settleReading();
        assert.equal(await input.inputValue(), '顶栏往返后保留的草稿');
        assert.equal(await disclosure.getAttribute('aria-expanded'), expanded);
        assert.ok(Math.abs(await scroller.evaluate(el => el.scrollTop) - reading) <= 1);
      }
      note(key, 'profile/files/topics back retains original draft, reading position and disclosure');
      await shot('agent-conversation');
      await load('default');
      await page.getByText('小区生活群', { exact: true }).click();
      await measure('chat-conversation'); await shot('chat-conversation');
      await action('mobile.nav.back').click();
      await action('ma.new-menu').click(); await action('ma.new-person').click();
      await measure('find-people'); await shot('find-people');

      // Mount the actual source component under the existing UI provider. The
      // fixture controls change public props through React; no geometry mocks.
      const main = await (await page.request.get(new URL('/src/main.tsx', base).href)).text();
      const reactUrl = main.match(/from "([^"]*\/react\.js[^"]*)"/)?.[1];
      const clientUrl = main.match(/from "([^"]*\/react-dom_client\.js[^"]*)"/)?.[1];
      assert.ok(reactUrl && clientUrl, 'served React module URLs');
      await page.evaluate(async ({ root, reactUrl, clientUrl }) => {
        const React = (await import(reactUrl)).default;
        const { createRoot } = (await import(clientUrl)).default;
        const { MobileNavBar } = await import(`${root}/packages/ui/web/src/mobile.tsx`);
        const { Button, IconButton } = await import(`${root}/packages/ui/web/src/actions.tsx`);
        const h = React.createElement;
        const host = document.createElement('div');
        host.dataset.navbarFixture = '';
        Object.assign(host.style, { position: 'absolute', top: '100px', insetInline: '0',
          zIndex: '50', background: 'var(--pt-canvas)' });
        const provider = document.querySelector('.mp-device .pt-ui') ?? document.querySelector('.mp-device');
        provider.append(host);
        const app = createRoot(host);
        function Fixture() {
          const [count, setCount] = React.useState(0), [label, setLabel] = React.useState('完成');
          const [align, setAlign] = React.useState('center'), [mounted, setMounted] = React.useState(true);
          const controls = count ? Array.from({ length: count }, (_, i) =>
            i === 0 ? h(Button, { key: i, actionId: 'fixture.action', label, emphasis: 'quiet' })
              : h(IconButton, { key: i, actionId: 'fixture.more', label: '更多', iconId: 'more-horizontal', emphasis: 'quiet' })) : null;
          return h(React.Fragment, null,
            mounted && h(MobileNavBar, { title: '极长的助手资料标题与工作名称用于核对窄屏截断后的中线',
              onBack: () => {}, backLabel: '返回', actions: controls, titleAlign: align }),
            h(Button, { actionId: 'fixture.add', label: '增加动作', onActivate: () => setCount(count + 1) }),
            h(Button, { actionId: 'fixture.clear', label: '清空动作', onActivate: () => setCount(0) }),
            h(Button, { actionId: 'fixture.label', label: '扩展文案', onActivate: () => setLabel('完成并保存') }),
            h(Button, { actionId: 'fixture.align', label: '切换对齐', onActivate: () => setAlign(align === 'center' ? 'start' : 'center') }),
            h(Button, { actionId: 'fixture.unmount', label: '切换挂载', onActivate: () => setMounted(!mounted) }));
        }
        app.render(h(React.StrictMode, null, h(Fixture)));
        window.disposeNavbarFixture = () => { app.unmount(); host.remove(); };
      }, { root: `/@fs${realRepo}`, reactUrl, clientUrl });
      const fixtureHeader = '[data-navbar-fixture] .pt-mobile-navbar';
      await page.locator(fixtureHeader).waitFor();
      await measure('primitive no action, long title', fixtureHeader);
      await action('fixture.add').click(); await measure('primitive one action', fixtureHeader);
      await action('fixture.add').click(); await measure('primitive two actions', fixtureHeader);
      await action('fixture.label').click();
      await page.locator(fixtureHeader).evaluate(el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await measure('primitive expanded action label', fixtureHeader);
      await page.setViewportSize({ width: 430, height: 700 });
      await measure('primitive resize', fixtureHeader);
      await page.setViewportSize({ width: sample.width, height: sample.height });
      await action('fixture.align').click(); await measure('primitive start alignment', fixtureHeader);
      await action('fixture.align').click(); await measure('primitive return to center', fixtureHeader);
      await action('fixture.clear').click(); await measure('primitive remove actions', fixtureHeader);
      await action('fixture.unmount').click(); assert.equal(await page.locator(fixtureHeader).count(), 0);
      await action('fixture.unmount').click(); await measure('primitive remount', fixtureHeader);
      if (sample.name === '390-light') {
        for (const [rule, css] of [
          ['mobile-navbar-title-center', '.pt-mobile-navbar{display:flex}.pt-mobile-navbar-side{flex:0 0 44px}.pt-mobile-navbar-actions{flex:0 0 auto;min-width:0}.pt-mobile-navbar-title{flex:1}'],
          ['mobile-navbar-back-position', '.pt-mobile-navbar{padding-left:12px;padding-top:6px}'],
          ['mobile-navbar-touch-target', '.pt-mobile-navbar .pt-icon-button{width:36px;min-width:36px;height:36px;min-height:36px}'],
          ['mobile-navbar-title-type', '[data-navbar-fixture] h1{font-size:23px;font-weight:650}'],
          ['mobile-navbar-height', '.pt-mobile-navbar{height:58px;min-height:58px}'],
        ]) {
          const style = await page.addStyleTag({ content: css });
          const result = await runCraftBattery(page, '[data-navbar-fixture]');
          assert.ok(result.offenders.some(item => item.rule === rule), `negative ${rule}`);
          await style.evaluate(el => el.remove());
          note(key, `negative rejects ${rule}`);
        }
      }
      await page.evaluate(() => window.disposeNavbarFixture());
      await page.close(); page = null;
    }
    await browser.close(); browser = null;
    await fs.writeFile(`${out}/checks-${engineName}.json`, JSON.stringify({
      result: 'PASS', engine: engineName, base, sourceBlobs,
      observations: observations.filter(item => item.sample.startsWith(`${engineName}-`)), errors,
    }, null, 2));
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(`${out}/checks.json`, JSON.stringify({ result: 'PASS', base, sourceBlobs, observations, errors }, null, 2));
  process.stdout.write(`${JSON.stringify({ result: 'PASS', observations: observations.length, out })}\n`);
} catch (error) {
  await fs.writeFile(`${out}/failure.json`, JSON.stringify({ sourceBlobs, observations, errors, error: error.stack }, null, 2));
  if (page) await page.screenshot({ path: `${out}/failure.png` });
  throw error;
} finally { await browser?.close(); }
