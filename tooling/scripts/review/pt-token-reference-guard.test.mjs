import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const guard = path.join(here, 'pt-token-reference-guard.mjs');

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-token-guard-'));
  fs.mkdirSync(path.join(root, 'packages/ui/tokens/src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'apps/desktop/src'), { recursive: true });
  // Minimal actual emission owner, independent of source formatting.
  fs.writeFileSync(
    path.join(root, 'packages/ui/tokens/src/index.ts'),
    [
      "const geometry = { radius: {}, space: { sm: 8 }, control: {}, motion: {} };",
      "const color = {",
      "  primary: '#1a1d20',",
      "};",
      "export function tokenVariables(mode) {",
      "  const t = { color, shadow: { rest: 'x', soft: 'y', float: 'z' } };",
      "  const out = {};",
      "  for (const [key, value] of Object.entries(t.color)) out[`--pt-${key}`] = value;",
      "  for (const [key, value] of Object.entries(geometry.space)) out[`--pt-space-${key}`] = `${value}px`;",
      "  out['--pt-mono'] = 'mono';",
      "  return out;",
      "}",
    ].join('\n'),
  );
  return root;
}

function run(root) {
  return spawnSync(process.execPath, [guard, root], { encoding: 'utf8' });
}

test('passes when every referenced token is emitted', () => {
  const root = makeRoot();
  fs.writeFileSync(
    path.join(root, 'apps/desktop/src/ok.css'),
    '.a { color: var(--pt-primary); margin: var(--pt-space-sm); font: var(--pt-mono); }',
  );
  const res = run(root);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  fs.rmSync(root, { recursive: true, force: true });
});

test('fails on an undefined token with no fallback', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'apps/desktop/src/bad.css'), '.a { color: var(--pt-doesNotExist); }');
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /undefined --pt token reference: --pt-doesNotExist/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('reads imported palettes and explicit geometry emissions from the owner', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'packages/ui/tokens/src/palette.ts'), "export const palette = { reading: '#fff' };");
  fs.writeFileSync(path.join(root, 'packages/ui/tokens/src/index.ts'), [
    "import { palette } from './palette';",
    "export function tokenVariables(mode) {",
    "  return { ...Object.fromEntries(Object.entries(palette).map(([key, value]) => [`--pt-${key}`, value])), '--pt-frame-inset': '1px' };",
    "}",
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'apps/desktop/src/ok.css'), '.a { color: var(--pt-reading); padding: var(--pt-frame-inset); }');
  const res = run(root);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  fs.rmSync(root, { recursive: true, force: true });
});

test('does not treat an unexported palette field as an emitted token', () => {
  const root = makeRoot();
  fs.appendFileSync(path.join(root, 'packages/ui/tokens/src/index.ts'), "\nconst unused = { phantom: '#fff' };");
  fs.writeFileSync(path.join(root, 'apps/desktop/src/bad.css'), '.a { color: var(--pt-phantom); }');
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /undefined --pt token reference: --pt-phantom/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('recognizes a renderer inline style definition but not a test-only definition', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'apps/desktop/src/host.tsx'), "export const Host = () => <main style={{ '--pt-live-width': '300px' }} />;");
  fs.writeFileSync(path.join(root, 'apps/desktop/src/ok.css'), '.a { width: var(--pt-live-width); }');
  assert.equal(run(root).status, 0);
  fs.renameSync(path.join(root, 'apps/desktop/src/host.tsx'), path.join(root, 'apps/desktop/src/host.test.tsx'));
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /undefined --pt token reference: --pt-live-width/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('does not count an ordinary data object as a renderer style definition', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'apps/desktop/src/data.ts'), "export const data = { '--pt-phantom': '300px' };");
  fs.writeFileSync(path.join(root, 'apps/desktop/src/bad.css'), '.a { width: var(--pt-phantom); }');
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /undefined --pt token reference: --pt-phantom/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('does not count nested data inside a style value as a variable definition', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'apps/desktop/src/host.tsx'),
    "export const Host = () => <main style={{ color: getColor({ '--pt-phantom': '300px' }) }} />;");
  fs.writeFileSync(path.join(root, 'apps/desktop/src/bad.css'), '.a { width: var(--pt-phantom); }');
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /undefined --pt token reference: --pt-phantom/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('requires referenced tokens in both light and dark emissions', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'packages/ui/tokens/src/index.ts'),
    "export function tokenVariables(mode) { return mode === 'light' ? { '--pt-light-only': '#fff' } : {}; }");
  fs.writeFileSync(path.join(root, 'apps/desktop/src/bad.css'), '.a { color: var(--pt-light-only); }');
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /undefined --pt token reference: --pt-light-only/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('rejects a symlink import outside the canonical token package', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'outside.ts'), "export const palette = { '--pt-escaped': '#fff' };");
  fs.symlinkSync(path.join(root, 'outside.ts'), path.join(root, 'packages/ui/tokens/src/palette.ts'));
  fs.writeFileSync(path.join(root, 'packages/ui/tokens/src/index.ts'),
    "import { palette } from './palette'; export function tokenVariables(mode) { return palette; }");
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /token import escapes package/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('treats an allowlisted extension var with an explicit fallback as valid', () => {
  const root = makeRoot();
  fs.writeFileSync(
    path.join(root, 'apps/desktop/src/ext.css'),
    '.a { width: var(--pt-auth-card-width, 352px); z-index: var(--pt-z-overlay, 1000); }',
  );
  const res = run(root);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  fs.rmSync(root, { recursive: true, force: true });
});

test('still rejects an allowlisted extension var used without a fallback', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'apps/desktop/src/ext.css'), '.a { width: var(--pt-z-overlay); }');
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /--pt-z-overlay/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('reads imported surface tokens and explicit geometry assignments from the emitter', () => {
  const root = makeRoot();
  const tokens = path.join(root, 'packages/ui/tokens/src');
  fs.writeFileSync(path.join(tokens, 'surfaces.ts'), "export const surfaces = { frame: '#fff' };");
  fs.writeFileSync(
    path.join(tokens, 'index.ts'),
    [
      "import { surfaces } from './surfaces';",
      "export function tokenVariables() {",
      "  const out = Object.fromEntries(Object.entries(surfaces).map(([k, v]) => [`--pt-${k}`, v]));",
      "  out['--pt-frame-inset'] = '4px';",
      "  return out;",
      "}",
    ].join('\n'),
  );
  fs.writeFileSync(path.join(root, 'apps/desktop/src/frame.css'),
    '.frame { background: var(--pt-frame); padding: var(--pt-frame-inset); }');
  const res = run(root);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  fs.rmSync(root, { recursive: true, force: true });
});

test('does not treat a private un-emitted palette key as a public token', () => {
  const root = makeRoot();
  fs.appendFileSync(path.join(root, 'packages/ui/tokens/src/index.ts'),
    "\nconst unusedPalette = {\n  unused: '#fff',\n};");
  fs.writeFileSync(path.join(root, 'apps/desktop/src/frame.css'),
    '.frame { background: var(--pt-unused); }');
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /--pt-unused/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('recognizes a host inline style assignment without requiring a fallback', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'apps/desktop/src/host.tsx'),
    "export const style = { '--pt-settings-column-width': '480px' }; export const Host = () => <main style={style} />;");
  fs.writeFileSync(path.join(root, 'apps/desktop/src/frame.css'),
    '.frame { max-width: var(--pt-settings-column-width); }');
  const res = run(root);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a type-only host declaration cannot satisfy a consumer', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'apps/desktop/src/host.tsx'),
    "export type HostStyle = { '--pt-settings-column-width': string };");
  fs.writeFileSync(path.join(root, 'apps/desktop/src/frame.css'),
    '.frame { max-width: var(--pt-settings-column-width); }');
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /--pt-settings-column-width/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('test fixture strings cannot satisfy production references', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'apps/desktop/src/example.test.ts'),
    "const fixture = '.frame { --pt-test-only: red; }';");
  fs.writeFileSync(path.join(root, 'apps/desktop/src/frame.css'),
    '.frame { background: var(--pt-test-only); }');
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /--pt-test-only/);
  fs.rmSync(root, { recursive: true, force: true });
});
