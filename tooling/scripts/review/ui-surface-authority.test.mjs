import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runCli } from '../local-dev/dev-work.mjs';
import {
  SURFACE_LEDGER, inspectSurfaceAuthority, readSurfaceLedger, surfaceIdsForHost,
  surfaceSourceDigest, surfaceContext, verifySurfaceAuthority,
} from './ui-surface-authority.mjs';
import { uiSurfaceAuthorityPlugin } from './ui-surface-vite.mjs';
import { verifyPackageReview } from '../../distribution/package.mjs';
import { scan } from './primitive-layer-guard.mjs';
import { DESIGN_PHILOSOPHY, philosophySourceDigest } from './ui-surface-philosophy.mjs';
import { cssImports, parseSource, resolveImport, sourceChecker, sourceImports, withCurrentSource } from './ui-surface-source.mjs';

const require = createRequire(new URL('../../../apps/desktop/package.json', import.meta.url));
const { build, createServer, resolveConfig } = await import(pathToFileURL(require.resolve('vite')));

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pt-ui-surface-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (relative, text) => {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), text);
  };
  const surface = {
    id: 'example-surface', prototypeId: 'example', contract: 'docs/example.md',
    component: 'Surface', package: '@example/ui', exportFile: 'packages/ui/example/index.ts',
    presentationRoots: ['packages/ui/example/surface/'],
    prototype: {
      adapter: 'packages/prototypes/example/Adapter.tsx', symbol: 'Adapter',
      entryChain: ['packages/prototypes/example/entry.ts', 'packages/prototypes/example/Adapter.tsx'],
      allowedSlotTags: [],
    },
    production: {
      adapter: 'apps/desktop/src/Adapter.tsx', symbol: 'Adapter',
      entryChain: ['apps/desktop/src/entry.ts', 'apps/desktop/src/Adapter.tsx'],
      allowedSlotTags: [],
    },
    protectedClasses: ['ptc-', 'legacy-example-'], status: 'confirmed', confirmation: null,
    feedback: {
      id: 'initial', revision: 1, request: 'Synthetic initial feedback',
      requestRef: 'fixture://initial', review: null,
    },
  };
  write('docs/example.md', '# Example');
  write(DESIGN_PHILOSOPHY, '# Synthetic philosophy\nUse shared presentation and concrete recovery feedback.');
  write('packages/ui/example/index.ts', "export { Surface } from './surface/Surface';");
  write('packages/ui/example/surface/Surface.tsx', "import './surface.css'; const React = { createElement: (...args) => args }; export function Surface() { return <span className=\"ptc-example\">approved</span>; }");
  write('packages/ui/example/surface/surface.css', '.ptc-example { border-radius: 18px; }');
  const adapter = "import { Surface } from '@example/ui'; const React = { createElement: (...args) => args }; export function Adapter() { return <Surface />; }";
  for (const host of [surface.prototype, surface.production]) {
    write(host.adapter, adapter);
    write(host.entryChain[0], "import { Adapter } from './Adapter'; console.log(Adapter());");
  }
  const save = () => write(SURFACE_LEDGER, `# Ledger\n\n\`\`\`json ui-surface-authority\n${JSON.stringify({ schemaVersion: 1, surfaces: [surface] })}\n\`\`\`\n`);
  const approveSynthetic = () => {
    surface.status = 'confirmed';
    surface.feedback.review = {
      sourceDigest: surfaceSourceDigest(root, surface),
      target: 'Synthetic test target', evidence: 'Synthetic review',
    };
    surface.confirmation = {
      by: 'user:synthetic', request: 'Synthetic test approval; never a real user confirmation.',
      evidence: 'Synthetic test fixture', sourceDigest: surfaceSourceDigest(root, surface),
      feedbackId: surface.feedback.id, prototypeId: surface.prototypeId,
    };
    save();
  };
  approveSynthetic();
  const vite = (production = true) => ({
    configFile: false, root, logLevel: 'silent',
    resolve: { alias: { '@example/ui': path.join(root, surface.exportFile) } },
    plugins: production ? [uiSurfaceAuthorityPlugin(root)] : [],
    server: { port: 0, host: '127.0.0.1', watch: { ignored: ['**/*'] } },
    build: { write: false, minify: false, rollupOptions: { input: path.join(root, surface.production.entryChain[0]) } },
  });
  return { root, surface, write, save, approveSynthetic, vite, adapter };
}

test('pre-edit maps production/shared/prototype paths and binds current confirmation', t => {
  const f = fixture(t);
  for (const [target, role] of [
    [f.surface.production.adapter, 'production-adapter'],
    [f.surface.prototype.adapter, 'prototype-adapter'],
    [f.surface.presentationRoots[0], 'shared-presentation'],
  ]) {
    const [context] = surfaceContext(f.root, [target]);
    assert.ok(context.roles.includes(role));
    assert.equal(context.productionAdmitted, true);
    assert.match(context.nextAction, /prototype.*user confirmation or Agent admission/);
  }
  f.write('packages/ui/example/surface/surface.css', '.ptc-example { border-radius: 30px; }');
  assert.equal(surfaceContext(f.root, [f.surface.production.adapter])[0].productionAdmitted, false);
});

test('initial document resources are mapped and invalidate admission on change', t => {
  const f = fixture(t);
  f.write('apps/desktop/index.html', '<!-- shared startup surface -->');
  f.surface.production.resources = ['apps/desktop/index.html'];
  f.approveSynthetic();
  const [context] = surfaceContext(f.root, ['apps/desktop/index.html']);
  assert.ok(context.roles.includes('production-resource'));
  assert.equal(context.productionAdmitted, true);
  f.write('apps/desktop/index.html', '<!-- different startup wiring -->');
  assert.equal(surfaceContext(f.root, ['apps/desktop/index.html'])[0].productionAdmitted, false);
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_STALE/);
});

test('real production Vite build accepts the confirmed shared surface', async t => {
  const f = fixture(t);
  assert.equal(verifySurfaceAuthority(f.root).length, 1);
  const result = await build(f.vite());
  assert.ok(result.output.some(item => item.type === 'chunk' && item.code.includes('approved')));
});

test('bundle admission compares equivalent path separators without accepting missing or unrendered entries', async t => {
  const f = fixture(t);
  const result = await build(f.vite(false));
  const bundle = Object.fromEntries(result.output.map(item => [item.fileName, item.type === 'chunk'
    ? { ...item, modules: Object.fromEntries(Object.entries(item.modules)
      .map(([id, value]) => [`${id.replaceAll('/', '\\')}?fixture=windows`, value])) }
    : item]));
  const plugin = uiSurfaceAuthorityPlugin(f.root);
  plugin.buildStart();
  assert.doesNotThrow(() => plugin.generateBundle({}, bundle));
  const entry = `${path.join(f.root, f.surface.production.entryChain[0]).replaceAll('/', '\\')}?fixture=windows`;
  const chunk = Object.values(bundle).find(item => item.type === 'chunk' && entry in item.modules);
  assert.ok(chunk);
  const original = chunk.modules[entry];
  chunk.modules[entry] = { ...original, renderedLength: 0 };
  assert.throws(() => plugin.generateBundle({}, bundle), /UI_SURFACE_ENTRY_NOT_BUNDLED/);
  delete chunk.modules[entry];
  chunk.modules[`${entry.split('?')[0]}.other?fixture=windows`] = original;
  assert.throws(() => plugin.generateBundle({}, bundle), /UI_SURFACE_ENTRY_NOT_BUNDLED/);
});

test('declared slot projections use the existing surface admission without becoming adapters', t => {
  const f = fixture(t);
  f.write('apps/desktop/src/reading.ts', 'export const reading = [];');
  f.surface.production.contextPaths = ['apps/desktop/src/reading.ts'];
  f.save();
  assert.equal(surfaceContext(f.root, ['apps/desktop/src/reading.ts'])[0].productionAdmitted, false);
  f.approveSynthetic();
  const [context] = surfaceContext(f.root, ['apps/desktop/src/reading.ts']);
  assert.deepEqual(context.roles, ['production-projection']);
  assert.equal(context.productionAdmitted, true);
  assert.equal(verifySurfaceAuthority(f.root).length, 1);
  f.surface.production.contextPaths.push('../outside');
  f.save();
  assert.throws(() => readSurfaceLedger(f.root), /UI_SURFACE_OWNER_INVALID/);
});

test('drafts render in prototype and Desktop preview while strict review still rejects them', async t => {
  const f = fixture(t);
  const production = await createServer(f.vite());
  t.after(() => production.close());
  await production.listen();
  const port = production.httpServer.address().port;
  f.surface.status = 'drafting';
  f.save();
  f.write('packages/ui/example/surface/surface.css', '.ptc-example { border-radius: 30px; }');
  const prototype = await createServer(f.vite(false));
  t.after(() => prototype.close());
  const preview = await prototype.transformRequest('/packages/ui/example/surface/surface.css');
  assert.match(preview.code, /30px/);
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_REQUIRED/);
  await build(f.vite());
  const response = await fetch(`http://127.0.0.1:${port}/apps/desktop/src/entry.ts`);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Adapter/);
  f.surface.status = 'pending-review';
  f.save();
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_REQUIRED/);
  await build(f.vite());
  f.approveSynthetic();
  await build(f.vite());
});

test('prebundled module requests recheck current source after an earlier successful request', async t => {
  const f = fixture(t);
  f.write('node_modules/.vite/deps/linked.js', 'export const linked = true;');
  const server = await createServer(f.vite());
  t.after(() => server.close());
  await server.listen();
  const port = server.httpServer.address().port;
  const url = `http://127.0.0.1:${port}/node_modules/.vite/deps/linked.js`;
  assert.equal((await fetch(url)).status, 200);
  f.write('packages/ui/example/surface/surface.css', '.ptc-example { border-radius: 30px; }');
  assert.equal((await fetch(url)).status, 200);
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_STALE/);
  f.write('apps/desktop/src/override.css', '.ptc-example { color: red; }');
  const refused = await fetch(url);
  assert.equal(refused.status, 409);
  assert.match(await refused.text(), /UI_SURFACE_LOCAL_STYLE/);
  fs.unlinkSync(path.join(f.root, 'apps/desktop/src/override.css'));
  f.approveSynthetic();
  assert.equal((await fetch(url)).status, 200);
});

test('changing confirmed presentation or prototype data invalidates old approval', async t => {
  const f = fixture(t);
  f.write('packages/ui/example/surface/surface.css', '.ptc-example { border-radius: 30px; }');
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_STALE/);
  await build(f.vite());
  f.approveSynthetic();
  f.write(f.surface.prototype.adapter, `${f.adapter}\n// new prototype sample\n`);
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_STALE/);
  f.approveSynthetic();
  f.write(f.surface.contract, '# Changed visible contract');
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_STALE/);
});

test('UI implementation feedback blocks implementation admission while preview stays available', async t => {
  const f = fixture(t);
  const approvedDigest = surfaceSourceDigest(f.root, f.surface);
  f.surface.status = 'drafting';
  f.save();
  const [context] = surfaceContext(f.root, [f.surface.production.adapter]);
  assert.equal(context.currentDigest, approvedDigest);
  assert.equal(context.productionAdmitted, false);
  assert.match(context.nextAction, /UI feedback.*prototype.*user confirmation/);
  assert.match(context.nextAction, /Explicitly required user review cannot be replaced/);
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_REQUIRED/);
  await build(f.vite());
  f.surface.status = 'pending-review';
  f.save();
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_REQUIRED/);
  await build(f.vite());
  f.approveSynthetic();
  assert.equal(surfaceSourceDigest(f.root, f.surface), approvedDigest);
  await build(f.vite());
});

test('direct production markup, fragments, local styles and DOM factories are rejected', t => {
  const f = fixture(t);
  for (const expression of [
    '<div>private UI</div>', '<><Surface /></>', '<Surface style={{color:"red"}} />',
    'React.createElement(Surface)', '<section><Surface /></section>',
  ]) {
    f.write(f.surface.production.adapter, f.adapter.replace('<Surface />', expression));
    assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_(?:ADAPTER_REIMPLEMENTED|LOCAL_STYLE)/);
  }
});

test('unused shared imports and disconnected public exports or real entries cannot pass', t => {
  const f = fixture(t);
  f.write(f.surface.production.adapter, f.adapter.replace('<Surface />', 'null'));
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_ADAPTER_REIMPLEMENTED/);
  f.write(f.surface.production.adapter, f.adapter);
  f.write(f.surface.production.entryChain[0], '// shared adapter is no longer reachable');
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_ENTRY_DISCONNECTED/);
  f.write(f.surface.production.entryChain[0], "import { Adapter } from './Adapter'; console.log(Adapter());");
  f.write(f.surface.exportFile, '// export removed');
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_EXPORT_DISCONNECTED/);
});

test('all app/prototype CSS rejects ptc and legacy-hook overrides', t => {
  const f = fixture(t);
  verifySurfaceAuthority(f.root);
  for (const [relative, selector] of [
    ['apps/desktop/src/override.css', '.ptc-example'],
    ['apps/mobile/src/override.css', '.ptc-example'],
    ['packages/prototypes/example/override.css', '.legacy-example-panel'],
    ['apps/desktop/src/override.css', '[class^="ptc-"]'],
  ]) {
    f.write(relative, `${selector} { color: red; }`);
    assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_LOCAL_STYLE/);
    fs.unlinkSync(path.join(f.root, relative));
  }
});

function rewritePreservingMetadata(f, relative, text) {
  const full = path.join(f.root, relative);
  const before = fs.statSync(full);
  assert.equal(Buffer.byteLength(text), before.size);
  f.write(relative, text);
  fs.utimesSync(full, before.atime, before.mtime);
}

test('the current multi-surface source working set stays warm without trusting metadata', t => {
  const f = fixture(t);
  const files = Array.from({ length: 160 }, (_, index) =>
    `apps/desktop/src/working-set/source-${index}.ts`);
  for (const relative of files) f.write(relative, 'export const value = 1;');
  const originals = files.map(relative => parseSource(f.root, relative));
  for (const [index, relative] of files.entries()) {
    assert.equal(parseSource(f.root, relative), originals[index]);
  }
  const originalChecker = sourceChecker(originals[0]);
  rewritePreservingMetadata(f, files[0], 'export const value = 2;');
  const changed = parseSource(f.root, files[0]);
  assert.notEqual(changed, originals[0]);
  assert.notEqual(sourceChecker(changed), originalChecker);
});

test('warm source parsing and binding reject same-size edits with unchanged timestamps', t => {
  const f = fixture(t);
  verifySurfaceAuthority(f.root);
  const before = parseSource(f.root, f.surface.production.adapter);
  const checker = sourceChecker(before);
  assert.equal(sourceChecker(parseSource(f.root, f.surface.production.adapter)), checker);
  rewritePreservingMetadata(f, f.surface.production.adapter,
    f.adapter.replace('<Surface />', '<SurfacE />'));
  const changed = parseSource(f.root, f.surface.production.adapter);
  assert.notEqual(changed, before);
  assert.notEqual(sourceChecker(changed), checker);
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_ADAPTER_REIMPLEMENTED/);
  f.write(f.surface.production.adapter, f.adapter);
  assert.equal(verifySurfaceAuthority(f.root).length, 1);
});

test('complete surface graphs retain warm ASTs without caching admission', t => {
  const f = fixture(t);
  for (let index = 0; index < 140; index++) {
    f.write(`packages/ui/example/surface/part-${index}.ts`, `export const part = ${index};`);
  }
  f.approveSynthetic();
  verifySurfaceAuthority(f.root);
  const before = parseSource(f.root, f.surface.production.adapter);
  verifySurfaceAuthority(f.root);
  assert.equal(parseSource(f.root, f.surface.production.adapter), before);
  rewritePreservingMetadata(f, f.surface.production.adapter,
    f.adapter.replace('<Surface />', '<SurfacE />'));
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_ADAPTER_REIMPLEMENTED/);
});

test('warm import discovery isolates modes and caller mutations; resolution uses current files', t => {
  const f = fixture(t);
  f.write(f.surface.production.entryChain[0],
    "import type { Value } from './types'; import { Adapter } from './Adapter'; console.log(Adapter());");
  const ast = parseSource(f.root, f.surface.production.entryChain[0]);
  const first = sourceImports(ast, { runtimeOnly: true });
  assert.deepEqual(first, ['./Adapter']);
  first.push('./private');
  assert.deepEqual(sourceImports(ast, { runtimeOnly: true }), ['./Adapter']);
  assert.deepEqual(sourceImports(ast), ['./types', './Adapter']);
  sourceImports(ast, { runtimeOnly: true }).push('./private');
  assert.deepEqual(sourceImports(ast, { runtimeOnly: true }), ['./Adapter']);
  verifySurfaceAuthority(f.root);
  f.write('apps/desktop/src/Adapter', '// a new higher-priority resolution target');
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_ENTRY_DISCONNECTED/);
  fs.unlinkSync(path.join(f.root, 'apps/desktop/src/Adapter'));
  f.write(f.surface.production.entryChain[0], '// original import removed');
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_ENTRY_DISCONNECTED/);
});

test('warm CSS import discovery reads changed content and isolates caller mutations', () => {
  const relative = 'surface.css';
  const before = '@import "./a.css"; .surface { color: red; }';
  cssImports(before, relative).push('./private.css');
  assert.deepEqual(cssImports(before, relative), ['./a.css']);
  assert.deepEqual(cssImports(before.replace('./a.css', './b.css'), relative), ['./b.css']);
  assert.throws(() => cssImports('.surface {', relative), /Unclosed block/);
  assert.deepEqual(cssImports(before, relative), ['./a.css']);
});

test('workspace CSS package imports remain external while local CSS is followed', t => {
  const f = fixture(t);
  f.write('packages/ui/example/surface/surface.css',
    '@import "@peers-touch/client-chat-core/src/attachmentPreview.css"; @import "local.css";');
  f.write('packages/ui/example/surface/local.css', '.local { color: red; }');
  f.approveSynthetic();
  verifySurfaceAuthority(f.root);
  fs.unlinkSync(path.join(f.root, 'packages/ui/example/surface/local.css'));
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_SOURCE_MISSING/);
});
test('one read-only admission shares equivalent import paths but the next reads current files', t => {
  const f = fixture(t);
  const target = 'apps/desktop/src/Adapter';
  const full = path.join(f.root, target);
  const originalExists = fs.existsSync;
  let lookups = 0;
  fs.existsSync = function countedExists(file) {
    if (file === full) lookups += 1;
    return originalExists(file);
  };
  try {
    withCurrentSource(f.root, () => {
      assert.equal(resolveImport(f.root, 'apps/desktop/src/first.ts', './Adapter'),
        f.surface.production.adapter);
      assert.equal(resolveImport(f.root, 'apps/desktop/src/second.ts', './Adapter?import'),
        f.surface.production.adapter);
    });
    assert.equal(lookups, 1, 'same normalized dependency should be resolved once per admission');
    f.write(target, '// new higher-priority source');
    assert.equal(withCurrentSource(f.root, () =>
      resolveImport(f.root, 'apps/desktop/src/first.ts', './Adapter')), target);
    assert.ok(lookups > 1, 'a new admission must resolve and check the current dependency');
  } finally {
    fs.existsSync = originalExists;
  }
});

test('warm CSS imports retain current declarations and resolve current dependency files', t => {
  const f = fixture(t);
  const relative = 'packages/ui/example/surface/surface.css';
  const original = "@import './theme-a.css';";
  f.write(relative, original);
  f.write('packages/ui/example/surface/theme-a.css', '.ptc-example { color: red; }');
  f.approveSynthetic();
  verifySurfaceAuthority(f.root);
  verifySurfaceAuthority(f.root);
  rewritePreservingMetadata(f, relative, "@import './theme-b.css';");
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_SOURCE_MISSING/);
  f.write(relative, original);
  assert.equal(verifySurfaceAuthority(f.root).length, 1);
  fs.unlinkSync(path.join(f.root, 'packages/ui/example/surface/theme-a.css'));
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_SOURCE_MISSING/);
});

test('warm style facts remain bound to current AST and dedicated host role', t => {
  const f = fixture(t);
  f.surface.production.entryChain[0] = 'apps/desktop/src/entry.tsx';
  const entry = f.surface.production.entryChain[0];
  f.write(entry, "import { Adapter } from './Adapter'; const shell = <div style={{color:'red'}} />; console.log(Adapter());");
  f.approveSynthetic();
  verifySurfaceAuthority(f.root); // General shell styles are allowed.
  f.surface.production.entryChain.unshift('apps/desktop/src/shell.ts');
  f.write('apps/desktop/src/shell.ts', "import './entry';");
  f.save();
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_LOCAL_STYLE/);
  f.surface.production.entryChain.shift();
  f.save();
  verifySurfaceAuthority(f.root);
  f.write(entry, "import { Adapter } from './Adapter'; const shell = <style />; console.log(Adapter());");
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_LOCAL_STYLE/);
});

test('warm CSS audits reject same-size edits with unchanged timestamps on every retry', t => {
  const f = fixture(t);
  const relative = 'apps/desktop/src/override.css';
  f.write(relative, '.app-example { color: red; }');
  verifySurfaceAuthority(f.root);
  rewritePreservingMetadata(f, relative, '.ptc-example { color: red; }');
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_LOCAL_STYLE/);
  }
  f.write(relative, '.app-example { color: red; }');
  assert.equal(verifySurfaceAuthority(f.root).length, 1);
});

test('warm CSS audits use the current protected prefixes', t => {
  const f = fixture(t);
  f.write('apps/mobile/src/override.css', '.app-example { color: red; }');
  verifySurfaceAuthority(f.root);
  f.surface.protectedClasses.push('app-');
  f.approveSynthetic();
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_LOCAL_STYLE/);
});

test('warm adapter facts use the current slot contract and recover after rejection', t => {
  const f = fixture(t);
  f.write(f.surface.production.adapter, `${f.adapter}\nconst slot = <span />;`);
  f.surface.production.allowedSlotTags = ['span'];
  f.approveSynthetic();
  verifySurfaceAuthority(f.root);
  f.surface.production.allowedSlotTags = [];
  f.approveSynthetic();
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_ADAPTER_REIMPLEMENTED/);
  }
  f.surface.production.allowedSlotTags = ['span'];
  f.approveSynthetic();
  assert.equal(verifySurfaceAuthority(f.root).length, 1);
});

test('warm parsing and CSS audits cannot bypass containment after a file is replaced by a symlink', t => {
  for (const relative of ['apps/desktop/src/Adapter.tsx', 'apps/mobile/src/safe.css',
    'apps/mobile/src/unrelated.ts']) {
    const f = fixture(t);
    if (relative.endsWith('.css')) f.write(relative, '.app-example { color: red; }');
    if (relative.endsWith('.ts')) f.write(relative, 'export const unrelated = true;');
    verifySurfaceAuthority(f.root);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-ui-outside-'));
    t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
    const original = path.join(f.root, relative);
    const target = path.join(outside, path.basename(relative));
    fs.copyFileSync(original, target);
    fs.unlinkSync(original);
    fs.symlinkSync(target, original);
    assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_PATH_INVALID/);
  }
});

test('CSS discovery checks new nested files and directory symlinks after a successful audit', t => {
  const f = fixture(t);
  verifySurfaceAuthority(f.root);
  const relative = 'apps/mobile/src/new/nested/override.css';
  f.write(relative, '.ptc-example { color: red; }');
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_LOCAL_STYLE/);
  fs.rmSync(path.join(f.root, 'apps/mobile/src/new'), { recursive: true });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-ui-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'safe.css'), '.app-example { color: red; }');
  fs.symlinkSync(outside, path.join(f.root, 'apps/mobile/src/new'));
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_PATH_INVALID/);
});

test('primitive guard recognizes ptc classes alongside pt classes', t => {
  const f = fixture(t);
  const relative = 'apps/desktop/src/probe.css';
  f.write(relative, '.ptc-search-panel, .pt-button { color: red; }');
  const result = scan([path.join(f.root, relative)]);
  assert.equal(result.totals.css, 2);
});

test('HMR reports pending review; bundle structure rejects source drift and missing real consumers', t => {
  const f = fixture(t);
  const plugin = uiSurfaceAuthorityPlugin(f.root);
  plugin.buildStart();
  f.write('packages/ui/example/surface/surface.css', '.ptc-example { border-radius: 30px; }');
  assert.doesNotThrow(() => plugin.handleHotUpdate());
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_STALE/);
  assert.throws(() => plugin.generateBundle({}, {}), /UI_SURFACE_SOURCE_CHANGED_DURING_BUILD/);
  plugin.buildStart();
  assert.throws(() => plugin.generateBundle({}, {}), /UI_SURFACE_ENTRY_NOT_BUNDLED/);
});

test('real Vite bundle admission selects the actual host and retains missing-consumer refusal', async t => {
  const f = fixture(t);
  const dashboard = structuredClone(f.surface);
  dashboard.id = 'dashboard-surface';
  dashboard.feedback.id = 'dashboard-initial';
  dashboard.production = {
    ...dashboard.production,
    adapter: 'apps/station/dashboard/Adapter.tsx',
    entryChain: ['apps/station/dashboard/entry.ts', 'apps/station/dashboard/Adapter.tsx'],
  };
  f.write(dashboard.production.adapter, f.adapter);
  f.write(dashboard.production.entryChain[0], "import { Adapter } from './Adapter'; console.log(Adapter());");
  dashboard.feedback.review.sourceDigest = surfaceSourceDigest(f.root, dashboard);
  dashboard.confirmation.sourceDigest = dashboard.feedback.review.sourceDigest;
  dashboard.confirmation.feedbackId = dashboard.feedback.id;
  const save = () => f.write(SURFACE_LEDGER, `\`\`\`json ui-surface-authority\n${JSON.stringify({
    schemaVersion: 1, surfaces: [f.surface, dashboard],
  })}\n\`\`\``);
  save();
  for (const surface of [f.surface, dashboard]) {
    await build({
      ...f.vite(), root: path.dirname(path.join(f.root, surface.production.entryChain[0])),
      build: {
        write: false, minify: false,
        rollupOptions: { input: path.join(f.root, surface.production.entryChain[0]) },
      },
    });
  }
  dashboard.status = 'drafting';
  dashboard.confirmation = null;
  save();
  await build({ ...f.vite(), root: path.join(f.root, 'apps/desktop/src') });
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_REQUIRED/);
  const desktopIds = surfaceIdsForHost(f.root, 'apps/desktop');
  assert.deepEqual(desktopIds, [f.surface.id]);
  assert.equal(verifyPackageReview({ manifest: { product: 'desktop', flavor: 'geek' } }, f.root).length, 1);
  const execute = promisify(execFile);
  const cli = new URL('./ui-surface-authority.mjs', import.meta.url).pathname;
  const verified = await execute(process.execPath, [cli, 'verify', '--repo-root', f.root, '--host', 'apps/desktop']);
  assert.deepEqual(JSON.parse(verified.stdout).result.map(surface => surface.id), desktopIds);
  await assert.rejects(execute(process.execPath, [cli, 'verify', '--repo-root', f.root, '--host', 'apps/station/dashboard']),
    error => /UI_SURFACE_CONFIRMATION_REQUIRED/.test(error.stderr));
  await assert.rejects(execute(process.execPath, [cli, 'verify', '--repo-root', f.root, '--host', 'packages/ui']),
    error => /UI_SURFACE_HOST_UNREGISTERED/.test(error.stderr));
  await assert.rejects(execute(process.execPath, [cli, 'verify', '--repo-root', f.root, '--host']),
    error => /UI_SURFACE_ARGUMENT_INVALID/.test(error.stderr));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-ui-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  await assert.rejects(execute(process.execPath, [cli, 'verify', '--repo-root', f.root, '--host', outside]),
    error => /UI_SURFACE_PATH_INVALID/.test(error.stderr));
  f.write(f.surface.production.entryChain[0],
    "import { Adapter } from './Adapter'; if (false) console.log(Adapter());");
  f.approveSynthetic();
  save();
  await assert.rejects(build({ ...f.vite(), root: path.join(f.root, 'apps/desktop/src') }),
    /UI_SURFACE_ENTRY_NOT_BUNDLED/);
});

test('ledger rejects duplicate authorities, unsafe paths and agent-generated confirmation', t => {
  const f = fixture(t);
  const original = fs.readFileSync(path.join(f.root, SURFACE_LEDGER), 'utf8');
  f.write(SURFACE_LEDGER, original + original);
  assert.throws(() => readSurfaceLedger(f.root), /UI_SURFACE_LEDGER_INVALID/);
  f.save();
  f.surface.confirmation.by = 'agent:synthetic';
  f.save();
  assert.throws(() => readSurfaceLedger(f.root), /UI_SURFACE_CONFIRMATION_INVALID/);
  f.surface.confirmation.by = 'user:synthetic';
  f.surface.status = 'superseded';
  f.save();
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_REQUIRED/);
  f.surface.presentationRoots = ['../outside'];
  f.save();
  assert.throws(() => readSurfaceLedger(f.root), /UI_SURFACE_OWNER_INVALID/);
});

test('P1 same-name function parameters cannot replace the imported shared component', async t => {
  const f = fixture(t);
  f.write(f.surface.production.adapter, f.adapter.replace('Adapter()', 'Adapter(Surface: any)'));
  await assert.rejects(build(f.vite()), /UI_SURFACE_ADAPTER_REIMPLEMENTED/);
});

test('P1 external dedicated presentation imports enter the digest and pre-edit mapping', async t => {
  const f = fixture(t);
  const dependency = 'packages/ui/example/dedicated.ts';
  f.write(dependency, "export const label = 'approved';");
  f.write('packages/ui/example/surface/Surface.tsx',
    "import { label } from '../dedicated'; const React = { createElement: (...args) => args }; export function Surface() { return <span>{label}</span>; }");
  f.approveSynthetic();
  await build(f.vite());
  assert.equal(surfaceContext(f.root, [dependency])[0].id, f.surface.id);
  f.write(dependency, "export const label = 'unreviewed';");
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_STALE/);
  await build(f.vite());
});

test('P1 intermediate host cannot inject a style tag while retaining a real import', async t => {
  const f = fixture(t);
  const host = 'apps/desktop/src/Host.tsx';
  f.surface.production.entryChain.splice(1, 0, host);
  f.write(f.surface.production.entryChain[0], "import { Host } from './Host'; console.log(Host());");
  f.write(host, "import { Adapter } from './Adapter'; const React = { createElement: (...args) => args }; export function Host() { return <><style>{'.ptc-example {color:red}'}</style><Adapter /></>; }");
  f.approveSynthetic();
  await assert.rejects(build(f.vite()), /UI_SURFACE_LOCAL_STYLE/);
});

test('P1 hook classes cannot create an unprotected production-only style namespace', async t => {
  const f = fixture(t);
  f.write(f.surface.production.adapter, f.adapter.replace('<Surface />',
    '<Surface hooks={{classNames:{panel:"private-panel"}}} />'));
  f.write('apps/desktop/src/override.css', '.private-panel { color: red; }');
  await assert.rejects(build(f.vite()), /UI_SURFACE_HOOKS_INVALID/);
});

test('P1 escaped classes and legacy class attribute selectors cannot override shared UI', async t => {
  const f = fixture(t);
  for (const selector of ['[class~="legacy-example-panel"]', '[class*="legacy-example-"]',
    '.legacy-example-\\70 anel', ':is(.ptc-example)', '[CLASS~="ptc-example" i]',
    ':is(.ptc-example, [title!="invalid-branch"])']) {
    f.write('apps/desktop/src/override.css', `${selector} { color: red; }`);
    await assert.rejects(build(f.vite()), /UI_SURFACE_LOCAL_STYLE/);
  }
});

test('hook props fail closed on spreads, dynamic classes and shadowed memo factories', t => {
  const f = fixture(t);
  for (const expression of ['<Surface {...props} />',
    '<Surface hooks={{classNames:{panel:namespace}}} />',
    '<Surface hooks={{...props}} />', '<Surface hooks={props} />']) {
    f.write(f.surface.production.adapter, f.adapter.replace('<Surface />', expression));
    assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_HOOKS_INVALID/);
  }
  f.write(f.surface.production.adapter, f.adapter.replace('<Surface />',
    '<Surface hooks={{classNames:{panel:"legacy-example-panel"}}} />'));
  assert.equal(verifySurfaceAuthority(f.root).length, 1);
});

test('protected hook objects cannot escape to mutation through aliases or helper calls', t => {
  const f = fixture(t);
  const source = "import { Surface } from '@example/ui'; const React = { createElement: (...args) => args }; export function Adapter() { const hooks = {classNames:{panel:'legacy-example-panel'}}; MUTATION return <Surface hooks={hooks} />; }";
  for (const mutation of [
    "hooks.classNames.panel = 'private-panel';",
    "const classes = hooks.classNames; classes.panel = 'private-panel';",
    "Object.assign(hooks, {classNames:{panel:'private-panel'}});",
  ]) {
    f.write(f.surface.production.adapter, source.replace('MUTATION', ''));
    verifySurfaceAuthority(f.root);
    verifySurfaceAuthority(f.root);
    f.write(f.surface.production.adapter, source.replace('MUTATION', mutation));
    assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_HOOKS_INVALID/);
  }
});

test('warm Hook facts retain the current protected class contract', t => {
  const f = fixture(t);
  f.write(f.surface.production.adapter, f.adapter.replace('<Surface />',
    '<Surface hooks={{classNames:{panel:"legacy-example-panel"}}} />'));
  verifySurfaceAuthority(f.root);
  verifySurfaceAuthority(f.root);
  f.surface.protectedClasses = ['ptc-'];
  f.save();
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_HOOKS_INVALID/);
});

test('dedicated CSS imports without dot prefixes are hashed and invalidate confirmation', async t => {
  const f = fixture(t);
  f.write('packages/ui/example/surface/surface.css', "@import 'external.css';");
  f.write('packages/ui/example/surface/external.css', '.ptc-example { color: green; }');
  f.approveSynthetic();
  await build(f.vite());
  f.write('packages/ui/example/surface/external.css', '.ptc-example { color: red; }');
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_STALE/);
  await build(f.vite());
});

test('unquoted CSS import URLs outside the declared directory invalidate confirmation', async t => {
  const f = fixture(t);
  f.write('packages/ui/example/surface/surface.css', '@import url(../dedicated.css) screen;');
  f.write('packages/ui/example/dedicated.css', '.ptc-example { color: green; }');
  f.approveSynthetic();
  await build(f.vite());
  assert.equal(surfaceContext(f.root, ['packages/ui/example/dedicated.css'])[0].id, f.surface.id);
  f.write('packages/ui/example/dedicated.css', '.ptc-example { color: red; }');
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_CONFIRMATION_STALE/);
  await build(f.vite());
});

test('an export cannot impersonate a declared presentation file using a filename prefix', t => {
  const f = fixture(t);
  f.surface.presentationRoots = ['packages/ui/example/surface/Surface.tsx'];
  f.write('packages/ui/example/surface/Surface.tsx-private.tsx',
    'export function Surface() { return null; }');
  f.write(f.surface.exportFile, "export { Surface } from './surface/Surface.tsx-private';");
  f.approveSynthetic();
  assert.throws(() => verifySurfaceAuthority(f.root), /UI_SURFACE_EXPORT_DISCONNECTED/);
});

function dev(f, action, options = {}) {
  return runCli([action, '--workspace-root', f.root, ...Object.entries(options).flatMap(([key, value]) =>
    [`--${key}`, String(value)])], { output() {} });
}

function intake(f, options = {}) {
  return dev(f, 'intake', {
    kind: 'ui-feedback', surface: f.surface.id, feedback: 'round-2',
    'expected-revision': 1, request: 'Panel needs review', 'request-ref': 'fixture://feedback/2',
    ...options,
  });
}

test('dev intake registers new UI feedback before edits, with no Plan or Task store', async t => {
  const f = fixture(t);
  const before = surfaceSourceDigest(f.root, f.surface);
  assert.deepEqual(dev(f, 'intake').uiSurfaces, []);
  const result = intake(f);
  assert.equal(result.status, 'drafting');
  assert.equal(result.confirmation, null);
  assert.equal(surfaceSourceDigest(f.root, result), before);
  assert.equal(fs.existsSync(path.join(f.root, '.dev-workflow')), false);
  assert.throws(() => dev(f, 'before-implement', { surface: f.surface.id }), /UI_SURFACE_CONFIRMATION_REQUIRED/);
  await build(f.vite());
});

test('dev feedback retries are idempotent; conflicting reuse and stale writers cannot overwrite', t => {
  const f = fixture(t);
  const first = intake(f);
  assert.deepEqual(intake(f), first);
  assert.throws(() => intake(f, { request: 'different request' }), /UI_SURFACE_FEEDBACK_CONFLICT/);
  assert.throws(() => intake(f, { feedback: 'round-3', 'request-ref': 'fixture://3' }), /UI_SURFACE_REVISION_CONFLICT/);
  assert.equal(readSurfaceLedger(f.root)[0].feedback.id, 'round-2');
});

test('dev unchanged prototype requires review and current-round user confirmation', async t => {
  const f = fixture(t);
  const draft = intake(f);
  const base = { surface: draft.id, feedback: draft.feedback.id };
  assert.throws(() => dev(f, 'ui-confirm', {
    ...base, 'expected-revision': 2,
  }), /UI_SURFACE_REVIEW_REQUIRED/);
  const reviewed = dev(f, 'ui-review', {
    ...base, 'expected-revision': 2, target: 'Use the existing prototype unchanged', evidence: 'fixture://rendered-target',
  });
  assert.throws(() => dev(f, 'before-implement', { surface: draft.id }), /UI_SURFACE_CONFIRMATION_REQUIRED/);
  const confirmed = dev(f, 'ui-confirm', {
    ...base, 'expected-revision': reviewed.feedback.revision,
    'source-digest': reviewed.feedback.review.sourceDigest,
    by: 'user:synthetic', request: 'Synthetic approval of this unchanged target', evidence: 'fixture://user/2',
  });
  assert.equal(confirmed.status, 'confirmed');
  assert.deepEqual(intake(f), confirmed); // A delivery retry cannot revoke this approval.
  assert.equal(dev(f, 'before-implement', { surface: draft.id }).length, 1);
  await build(f.vite());
});

test('dev refuses stale review, old feedback approval, invalid selection and agent confirmation', t => {
  const f = fixture(t);
  const draft = intake(f);
  const base = { surface: draft.id, feedback: draft.feedback.id };
  const reviewed = dev(f, 'ui-review', {
    ...base, 'expected-revision': 2, target: 'Review target', evidence: 'fixture://render',
  });
  const approval = {
    ...base, 'expected-revision': reviewed.feedback.revision, 'source-digest': reviewed.feedback.review.sourceDigest,
    by: 'user:synthetic', request: 'Synthetic approval', evidence: 'fixture://approval',
  };
  assert.throws(() => dev(f, 'ui-confirm', { ...approval, by: 'agent:synthetic' }), /UI_SURFACE_CONFIRMATION_INVALID/);
  assert.throws(() => dev(f, 'ui-confirm', { ...approval, feedback: 'initial' }), /UI_SURFACE_FEEDBACK_CONFLICT/);
  f.write('packages/ui/example/surface/surface.css', '.ptc-example { border-radius: 30px; }');
  assert.throws(() => dev(f, 'ui-confirm', approval), /UI_SURFACE_CONFIRMATION_STALE/);
  assert.throws(() => intake(f, { surface: 'unknown' }), error => error.code === 'UI_SURFACE_SELECTION_REQUIRED');
  assert.equal(fs.existsSync(path.join(f.root, `${SURFACE_LEDGER}.lock`)), false);
});

function agentAdmission(f, options = {}, intakeOptions = {}) {
  const draft = intake(f, intakeOptions);
  const reviewed = dev(f, 'ui-review', {
    surface: draft.id, feedback: draft.feedback.id, 'expected-revision': draft.feedback.revision,
    target: 'Keep the reviewed shared presentation', evidence: 'fixture://rendered-target',
  });
  const refs = [DESIGN_PHILOSOPHY, f.surface.contract];
  return dev(f, 'ui-admit', {
    surface: draft.id, feedback: draft.feedback.id, 'expected-revision': reviewed.feedback.revision,
    'source-digest': reviewed.feedback.review.sourceDigest,
    by: 'agent:synthetic', request: 'Proceed to production verification', evidence: 'fixture://agent-review',
    'philosophy-review': JSON.stringify({
      refs, sourceDigest: philosophySourceDigest(f.root, refs),
      judgment: 'Synthetic review: one shared presentation, compact layout, explicit recovery; native behavior still needs verification.',
    }),
    ...options,
  });
}

test('Agent philosophy admission uses the same ledger and permits real Vite build and module load', async t => {
  const f = fixture(t);
  const admitted = agentAdmission(f);
  assert.equal(admitted.confirmation.by, 'agent:synthetic');
  assert.equal(admitted.status, 'confirmed');
  assert.equal(surfaceContext(f.root, [f.surface.production.adapter])[0].productionAdmitted, true);
  const production = await createServer(f.vite());
  t.after(() => production.close());
  await production.listen();
  const response = await fetch(`http://127.0.0.1:${production.httpServer.address().port}/apps/desktop/src/entry.ts`);
  assert.equal(response.status, 200);
  await build(f.vite());
  assert.equal(fs.existsSync(path.join(f.root, '.dev-workflow')), false);
});

test('Agent admission rejects missing judgment, stale philosophy and impersonated user confirmation', t => {
  for (const overrides of [
    { 'philosophy-review': '{}' },
    { by: 'user:synthetic' },
  ]) {
    const f = fixture(t);
    assert.throws(() => agentAdmission(f, overrides), /UI_SURFACE_(?:PHILOSOPHY_INVALID|CONFIRMATION_INVALID)/);
  }
  const f = fixture(t);
  agentAdmission(f);
  f.write(DESIGN_PHILOSOPHY, '# Changed philosophy');
  assert.equal(surfaceContext(f.root, [f.surface.production.adapter])[0].productionAdmitted, false);
  assert.throws(() => dev(f, 'before-implement', { surface: f.surface.id }), /UI_SURFACE_PHILOSOPHY_STALE/);
  const warnings = t.mock.method(console, 'warn', () => {});
  assert.doesNotThrow(() => uiSurfaceAuthorityPlugin(f.root).handleHotUpdate());
  assert.match(String(warnings.mock.calls[0].arguments[0]), /UI_SURFACE_PHILOSOPHY_STALE/);
  fs.unlinkSync(path.join(f.root, DESIGN_PHILOSOPHY));
  assert.throws(() => inspectSurfaceAuthority(f.root), /UI_SURFACE_SOURCE_MISSING/);
});

test('user rejection revokes Agent admission; explicitly requested user review remains required', async t => {
  const f = fixture(t);
  const admitted = agentAdmission(f);
  const rejected = intake(f, {
    feedback: 'user-rejection', 'expected-revision': admitted.feedback.revision,
    request: 'Actual target fails the synthetic user expectation', 'request-ref': 'fixture://rejection',
  });
  assert.equal(rejected.confirmation, null);
  assert.throws(() => dev(f, 'before-implement', { surface: f.surface.id }), /UI_SURFACE_CONFIRMATION_REQUIRED/);
  await build(f.vite());
  const userOnly = fixture(t);
  assert.throws(() => agentAdmission(userOnly, {}, { 'require-user-confirmation': 'true' }),
    /UI_SURFACE_USER_CONFIRMATION_REQUIRED/);
  assert.equal(readSurfaceLedger(userOnly.root)[0].confirmation, null);
});

test('dev path-based intake resolves a surface and derives stable feedback identity from the request', t => {
  const f = fixture(t);
  const options = {
    kind: 'ui-feedback', 'scope-paths': f.surface.production.adapter, 'expected-revision': 1,
    request: 'Path-selected feedback', 'request-ref': 'fixture://path-request',
  };
  const first = dev(f, 'intake', options);
  assert.match(first.feedback.id, /^feedback-[a-f0-9]{24}$/);
  assert.deepEqual(dev(f, 'intake', options), first);
});

test('a drafting surface does not block another selected surface or ordinary dev intake', t => {
  const f = fixture(t);
  const other = structuredClone(f.surface);
  other.id = 'another-surface';
  other.feedback.id = 'another-initial';
  other.confirmation.feedbackId = other.feedback.id;
  other.feedback.review.sourceDigest = surfaceSourceDigest(f.root, other);
  other.confirmation.sourceDigest = other.feedback.review.sourceDigest;
  f.write(SURFACE_LEDGER, `\`\`\`json ui-surface-authority\n${JSON.stringify({ schemaVersion: 1, surfaces: [f.surface, other] })}\n\`\`\``);
  intake(f);
  assert.equal(dev(f, 'before-implement', { surface: other.id }).length, 1);
  assert.deepEqual(dev(f, 'intake', { 'scope-paths': 'apps/station' }).uiSurfaces, []);
});

test('concurrent dev intake writers preserve one winner and leave no lock or task store', async t => {
  const f = fixture(t);
  const execute = promisify(execFile);
  const cli = new URL('../local-dev/dev-work.mjs', import.meta.url);
  const results = await Promise.allSettled(['left', 'right'].map(feedback =>
    execute(process.execPath, [cli.pathname, 'intake', '--workspace-root', f.root,
      '--kind', 'ui-feedback', '--surface', f.surface.id, '--feedback', feedback,
      '--expected-revision', '1', '--request', 'Concurrent feedback', '--request-ref', `fixture://${feedback}`],
    { cwd: f.root })));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const loser = results.find(result => result.status === 'rejected');
  assert.match(loser.reason.stderr, /UI_SURFACE_(?:REVISION_CONFLICT|LEDGER_BUSY)/);
  assert.equal(readSurfaceLedger(f.root)[0].feedback.revision, 2);
  assert.equal(fs.existsSync(path.join(f.root, `${SURFACE_LEDGER}.lock`)), false);
  assert.equal(fs.existsSync(path.join(f.root, '.dev-workflow')), false);
});

test('inspection reports pending review; release packaging rejects it while dev can build', async t => {
  const f = fixture(t);
  Object.assign(f.surface, agentAdmission(f));
  f.write('packages/ui/example/surface/surface.css', '.ptc-example { border-radius: 30px; }');
  f.write(DESIGN_PHILOSOPHY, '# Changed philosophy');
  const inspection = inspectSurfaceAuthority(f.root);
  assert.deepEqual(inspection.surfaces, [{ id: f.surface.id, sourceDigest: surfaceSourceDigest(f.root, f.surface) }]);
  assert.deepEqual(inspection.reviewIssues.map(issue => issue.code),
    ['UI_SURFACE_CONFIRMATION_STALE', 'UI_SURFACE_PHILOSOPHY_STALE']);
  assert.throws(() => verifyPackageReview({ manifest: { product: 'desktop', flavor: 'geek' } }, f.root),
    /UI_SURFACE_CONFIRMATION_STALE/);
  assert.doesNotThrow(() => verifyPackageReview({ manifest: { product: 'desktop', flavor: 'dev' } }, f.root));
  const execute = promisify(execFile);
  const cli = fileURLToPath(new URL('./ui-surface-authority.mjs', import.meta.url));
  const inspected = await execute(process.execPath, [cli, 'inspect', '--repo-root', f.root, '--host', 'apps/desktop']);
  assert.deepEqual(JSON.parse(inspected.stdout), { ok: true, result: inspection });
  await assert.rejects(execute(process.execPath, [cli, 'verify', '--repo-root', f.root, '--host', 'apps/desktop']),
    error => /UI_SURFACE_CONFIRMATION_STALE/.test(error.stderr));
  const warnings = t.mock.method(console, 'warn', () => {});
  await build(f.vite());
  const output = warnings.mock.calls.map(call => String(call.arguments[0])).join('\n');
  assert.match(output, /pending review/);
  assert.match(output, /UI_SURFACE_CONFIRMATION_STALE/);
  assert.match(output, /UI_SURFACE_PHILOSOPHY_STALE/);
  assert.equal(warnings.mock.calls.length, 1);
  assert.throws(() => inspectSurfaceAuthority(f.root, { surfaceIds: ['unknown'] }), /UI_SURFACE_UNKNOWN/);
  f.surface.confirmation.philosophyReview.judgment = '';
  f.save();
  assert.throws(() => inspectSurfaceAuthority(f.root), /UI_SURFACE_PHILOSOPHY_INVALID/);
  await assert.rejects(execute(process.execPath, [cli, 'inspect', '--repo-root', f.root]),
    error => /UI_SURFACE_PHILOSOPHY_INVALID/.test(error.stderr));
});

test('review warnings are deduplicated and reset only when the surface review resolves', t => {
  const f = fixture(t);
  const plugin = uiSurfaceAuthorityPlugin(f.root);
  plugin.buildStart();
  f.write('packages/ui/example/surface/surface.css', '.ptc-example { border-radius: 30px; }');
  const warnings = t.mock.method(console, 'warn', () => {});
  plugin.handleHotUpdate();
  plugin.handleHotUpdate();
  plugin.buildStart();
  assert.throws(() => plugin.generateBundle({}, {}), /UI_SURFACE_ENTRY_NOT_BUNDLED/);
  plugin.handleHotUpdate();
  assert.equal(warnings.mock.calls.length, 1);
  assert.match(String(warnings.mock.calls[0].arguments[0]), /UI_SURFACE_CONFIRMATION_STALE/);
  f.approveSynthetic();
  plugin.handleHotUpdate();
  f.write('packages/ui/example/surface/surface.css', '.ptc-example { border-radius: 31px; }');
  plugin.handleHotUpdate();
  assert.equal(warnings.mock.calls.length, 2);
});

test('pending review cannot swallow real Vite path, adapter, or style failures', async t => {
  for (const failure of ['symlink', 'adapter', 'style']) {
    const f = fixture(t);
    f.surface.status = 'drafting';
    f.surface.confirmation = null;
    f.save();
    if (failure === 'symlink') {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-ui-outside-'));
      t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
      const original = path.join(f.root, f.surface.production.adapter);
      const target = path.join(outside, 'Adapter.tsx');
      fs.copyFileSync(original, target);
      fs.unlinkSync(original);
      fs.symlinkSync(target, original);
    } else if (failure === 'adapter') {
      f.write(f.surface.production.adapter, 'export function Adapter() { return <div />; }');
    } else {
      f.write('apps/desktop/src/override.css', '.ptc-example { color: red; }');
    }
    const code = failure === 'symlink' ? 'PATH_INVALID' : failure === 'adapter' ? 'ADAPTER_REIMPLEMENTED' : 'LOCAL_STYLE';
    await assert.rejects(build(f.vite()), new RegExp(`UI_SURFACE_${code}`));
  }
});

test('a real pending-review build still rejects missing shared output and changes during bundling', async t => {
  const f = fixture(t);
  f.surface.status = 'pending-review';
  f.surface.confirmation = null;
  f.save();
  const config = f.vite();
  config.plugins.push({
    name: 'fixture-source-drift',
    renderStart() { f.write(f.surface.prototype.adapter, `${f.adapter}\n// source changed during build`); },
  });
  await assert.rejects(build(config), /UI_SURFACE_SOURCE_CHANGED_DURING_BUILD/);
  f.write(f.surface.production.entryChain[0], "import { Adapter } from './Adapter'; if (false) console.log(Adapter());");
  await assert.rejects(build(f.vite()), /UI_SURFACE_ENTRY_NOT_BUNDLED/);
});

test('development frontend mode still produces an optimized production bundle', async t => {
  const f = fixture(t);
  f.surface.status = 'drafting';
  f.surface.confirmation = null;
  f.save();
  f.write(f.surface.production.entryChain[0],
    "import { Adapter } from './Adapter'; console.log(Adapter()); console.log(import.meta.env.MODE, import.meta.env.PROD);");
  const result = await build({ ...f.vite(false), mode: 'development', build: { ...f.vite(false).build, minify: true } });
  assert.ok(result.output.some(item => item.type === 'chunk' && item.code.includes('"development",!0')));
});

test('actual Desktop config skips UI authority for serving and local builds, and retains it for releases', async () => {
  const root = fileURLToPath(new URL('../../../apps/desktop/', import.meta.url));
  const configFile = path.join(root, 'vite.config.ts');
  for (const [command, mode, expected] of [
    ['serve', 'development', false],
    ['serve', 'production', false],
    ['build', 'development', false],
    ['build', 'production', true],
  ]) {
    const config = await resolveConfig({ root, configFile, mode }, command);
    assert.equal(config.plugins.some(plugin => plugin.name === 'peers-ui-surface-authority'),
      expected, `${command} / ${mode}`);
  }
});

test('submission inspects UI structure; formal release retains strict review verification', () => {
  const run = fs.readFileSync(new URL('./run.sh', import.meta.url), 'utf8');
  assert.match(run, /node tooling\/scripts\/review\/ui-surface-authority\.mjs inspect/);
  assert.doesNotMatch(run, /node tooling\/scripts\/review\/ui-surface-authority\.mjs verify/);
});
