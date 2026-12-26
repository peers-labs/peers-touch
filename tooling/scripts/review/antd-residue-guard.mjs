#!/usr/bin/env node
/**
 * antd-residue-guard — global ratchet for the peers-ui-only migration.
 *
 * The client UI identity contract makes @peers-touch/ui + ui-composite the only
 * component implementation. antd, @ant-design/icons, @lobehub/ui,
 * @lobehub/icons and antd-style are forbidden in runtime, prototype, applet and
 * x-config surfaces. The baseline JSON is an exact, shrink-only inventory:
 *   - any residue key not in the baseline fails (no new drift);
 *   - a baseline key whose count dropped to zero must be removed;
 *   - counts may only decrease.
 *
 * Regenerate after a migration slice with:
 *   node tooling/scripts/review/antd-residue-guard.mjs --write
 * Run: node tooling/scripts/review/antd-residue-guard.mjs [--json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const baselinePath = path.join(repoRoot, 'tooling/scripts/review/antd-residue.baseline.json');

const SCAN_ROOTS = [
  'apps/desktop',
  'apps/mobile',
  'packages/prototypes',
  'packages/applets',
  'apps/x-config/console',
];
const CODE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const STYLE_EXT = new Set(['.css', '.less', '.scss']);
const IGNORE_DIRS = new Set(['node_modules', 'dist', 'build', '.local', '.vite', 'coverage', 'target']);

const PACKAGE_FORBIDDEN = [
  'antd',
  '@ant-design/icons',
  '@ant-design/cssinjs',
  '@ant-design/cssinjs-utils',
  '@ant-design/react-slick',
  '@lobehub/ui',
  '@lobehub/icons',
  '@lobehub/fluent-emoji',
  'antd-style',
  'react-layout-kit',
];

// Only real import statements / dynamic imports count; guard tests that embed
// `/from 'antd'/` regex literals are not imports.
const FORBIDDEN_MODULE = String.raw`(?:antd(?:\/[^'"]*)?|@ant-design\/[^'"]+|@lobehub\/ui|antd-style)`;
// One import statement cannot cross a semicolon, so a preceding `from 'react';`
// stops the span before a later regex literal mentions 'antd'.
const IMPORT_RE = new RegExp(
  String.raw`^\s*import\s+(?:type\s+)?[^;]*?from\s*['"]${FORBIDDEN_MODULE}['"]|import\(\s*['"]${FORBIDDEN_MODULE}['"]\s*\)`,
  'gm',
);
const MOCK_RE = /vi\.mock\(\s*['"](?:antd|@ant-design\/[^'"]+|@lobehub\/ui)['"]/g;
const DOM_SELECTOR_RE = /\.(?:ant|antd)-[a-z0-9_-]+/g;

function walk(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function rel(file) {
  return path.relative(repoRoot, file).split(path.sep).join('/');
}

function countMatches(text, re) {
  re.lastIndex = 0;
  return (text.match(re) ?? []).length;
}

export function scanInventory() {
  /** @type {Map<string, number>} */
  const actual = new Map();
  const add = (key, count) => {
    if (count > 0) actual.set(key, (actual.get(key) ?? 0) + count);
  };

  for (const root of SCAN_ROOTS) {
    for (const file of walk(path.join(repoRoot, root))) {
      const ext = path.extname(file);
      const name = path.basename(file);
      const r = rel(file);
      const text = fs.readFileSync(file, 'utf8');

      if (CODE_EXT.has(ext)) {
        add(`${r}#import`, countMatches(text, IMPORT_RE));
        add(`${r}#mock`, countMatches(text, MOCK_RE));
        // Production/harness code and e2e specs query old DOM; unit *.test.*
        // files may embed negative-assertion regexes and are excluded.
        if (!/\.test\.[^.]+$/.test(name)) {
          add(`${r}#ant-selector`, countMatches(text, DOM_SELECTOR_RE));
        }
      } else if (STYLE_EXT.has(ext)) {
        add(`${r}#ant-selector`, countMatches(text, DOM_SELECTOR_RE));
      }

      if (name === 'package.json') {
        const pkg = JSON.parse(text);
        const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
        const hits = PACKAGE_FORBIDDEN.filter(name => Object.prototype.hasOwnProperty.call(deps, name));
        if (hits.length) add(`${r}#dependency:${hits.sort().join(',')}`, 1);
      }
    }
  }
  return actual;
}

export function evaluate() {
  const actual = scanInventory();
  let baseline = {};
  if (fs.existsSync(baselinePath)) baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));

  const newKeys = [];
  const grew = [];
  const stale = [];
  for (const [key, count] of actual) {
    const allowed = baseline[key];
    if (allowed === undefined) newKeys.push({ key, count });
    else if (count > allowed) grew.push({ key, baseline: allowed, actual: count });
  }
  for (const [key, count] of Object.entries(baseline)) {
    if (!actual.has(key)) stale.push({ key, count });
  }
  return { actual, baseline, newKeys, grew, stale };
}

function writeBaseline(actual) {
  const sorted = Object.fromEntries([...actual.entries()].sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(baselinePath, `${JSON.stringify(sorted, null, 2)}\n`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--write')) {
    writeBaseline(scanInventory());
    console.log(`antd-residue: baseline written (${scanInventory().size} keys)`);
    return;
  }
  const { actual, newKeys, grew, stale } = evaluate();
  if (args.includes('--json')) {
    console.log(JSON.stringify({ counts: Object.fromEntries(actual), newKeys, grew, stale }, null, 2));
  }
  const problems = [];
  if (newKeys.length) problems.push(`new residue (${newKeys.length}):\n  - ${newKeys.map(x => `${x.key} x${x.count}`).join('\n  - ')}`);
  if (grew.length) problems.push(`residue grew (${grew.length}):\n  - ${grew.map(x => `${x.key} ${x.baseline} -> ${x.actual}`).join('\n  - ')}`);
  if (stale.length) problems.push(`baseline stale, remove migrated entries (${stale.length}):\n  - ${stale.map(x => `${x.key} x${x.count}`).join('\n  - ')}`);

  if (problems.length) {
    console.error('antd-residue-guard: FAIL');
    for (const p of problems) console.error(p);
    console.error('\nAfter migrating, regenerate the shrink-only baseline:');
    console.error('  node tooling/scripts/review/antd-residue-guard.mjs --write');
    process.exit(1);
  }
  const total = [...actual.values()].reduce((a, b) => a + b, 0);
  console.log(`antd-residue-guard: PASS (${actual.size} files/keys, ${total} references remaining; baseline may only shrink)`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
