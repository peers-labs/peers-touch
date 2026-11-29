#!/usr/bin/env node
/**
 * pt-token-reference-guard.mjs
 *
 * Fails if any `var(--pt-*)` reference in the desktop renderer points at a
 * custom property the token package never emits and that is not defined as a
 * local alias/extension point. A wrong token name (e.g. `--pt-font-mono`
 * instead of the emitted `--pt-mono`) silently degrades to the generic CSS
 * fallback and is otherwise invisible to type-checking.
 *
 * Read the real light/dark emitters, including imported surfaces and literal
 * geometry assignments. A source regex cannot reconstruct that public API.
 * Host CSS and inline style assignments define local extension points.
 * Test fixture strings cannot define production variables.
 *
 * Usage: node tooling/scripts/review/pt-token-reference-guard.mjs [root]
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
// Use the TypeScript bundler already owned by the repository's Vite dependency.
const { buildSync, transformSync } = createRequire(require.resolve('vite'))('esbuild');

const ROOT = process.argv[2] ?? process.cwd();
const TOKENS_DIR = `${ROOT}/packages/ui/tokens/src`;
const SCAN_DIR = `${ROOT}/apps/desktop/src`;

// Host-overridable extension points with an always-present explicit fallback.
const ALLOWED_EXTENSION_VARS = new Set([
  '--pt-auth-card-width',
  '--pt-z-overlay',
]);

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir)) {
    const path = `${dir}/${entry}`;
    const s = statSync(path);
    if (s.isDirectory()) walk(path, acc);
    else if (/\.(css|tsx|ts)$/.test(entry) && !/\.(test|spec)\.[^.]+$/.test(entry)) acc.push(path);
  }
  return acc;
}

const emitted = new Set();
const entry = `${TOKENS_DIR}/index.ts`;
const result = buildSync({
  entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', write: false,
});
const module = { exports: {} };
runInNewContext(result.outputFiles[0].text, { module, exports: module.exports }, {
  filename: entry, timeout: 5000,
});
for (const name of ['tokenVariables', 'northStarVariables']) {
  const emit = module.exports[name];
  if (name === 'tokenVariables' && typeof emit !== 'function') {
    throw new Error('Canonical tokenVariables export is missing');
  }
  if (typeof emit !== 'function') continue;
  for (const mode of ['light', 'dark']) {
    const variants = name === 'northStarVariables' ? [{ material: 'flat' }, { material: 'glass' }] : [{}];
    for (const options of variants) {
      for (const [key, value] of Object.entries(emit(mode, options))) {
        if (key.startsWith('--pt-') && typeof value === 'string' && value.trim()) emitted.add(key);
      }
    }
  }
}

// Definitions include host inline styles, not type-only property declarations.
const files = walk(SCAN_DIR);
const locallyDefined = new Set();
for (const path of files) {
  const source = readFileSync(path, 'utf8');
  const src = path.endsWith('.css') ? source : transformSync(source, {
    loader: path.endsWith('.tsx') ? 'tsx' : 'ts',
  }).code;
  const definitions = path.endsWith('.css')
    ? /(--pt-[a-zA-Z0-9-]+)\s*:/g
    : /['"](--pt-[a-zA-Z0-9-]+)['"]\s*:/g;
  for (const m of src.matchAll(definitions)) locallyDefined.add(m[1]);
}

let missing = 0;
for (const path of files) {
  const src = readFileSync(path, 'utf8');
  for (const m of src.matchAll(/var\((--pt-[a-zA-Z0-9-]+)([^)]*)\)/g)) {
    const [, name, rest] = m;
    if (emitted.has(name) || locallyDefined.has(name)) continue;
    const hasFallback = rest.split(',').slice(1).join(',').trim().length > 0;
    if (ALLOWED_EXTENSION_VARS.has(name) && hasFallback) continue;
    console.error(`undefined --pt token reference: ${name} in ${path.replace(ROOT + '/', '')}`);
    missing += 1;
  }
}

if (missing > 0) {
  console.error(`\n${missing} unresolved --pt-* reference(s). Use an emitted token or define a local alias.`);
  process.exit(1);
}
console.log(`pt-token-reference-guard: OK (${emitted.size} emitted tokens; all references resolve)`);
