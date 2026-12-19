#!/usr/bin/env node
/**
 * ui-standards-guard — global ratchet for the machine-checkable parts of the
 * Peers Touch UI Identity standard (docs/client/common/ui-identity).
 *
 * The form-control rule lives in native-control-guard.mjs (reason-coded).
 * This guard covers the remaining objective rules across BOTH product apps
 * (apps/desktop, apps/mobile):
 *
 *   buttons      native <button> must become peers Button/IconButton (or a
 *                documented whole-row navigation exception).
 *   dangerColor  hand-painted semantic red hex must use Alert/tone/tokens.
 *   cjkLiteral   CJK inside JSX text / common UI props must go through i18n.
 *
 * Baseline discipline (same as primitive-layer-guard): the committed baseline
 * records today's debt per file. Growth or a new file fails; a decrease is
 * "stale" and must be recorded with `--update` in the same change, so the
 * baseline only shrinks. Design-judgement rules (spacing/radius/typography) are
 * not regex-enforced; they stay on the ui-identity review checklist.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const BASELINE_PATH = path.join(repoRoot, 'tooling/scripts/review/ui-standards.baseline.json');
const SCAN_ROOTS = ['apps/desktop/src', 'apps/mobile/src'];
const EXT = new Set(['.tsx', '.ts']);
const IGNORE_DIRS = new Set(['node_modules', 'dist', 'build', '.local', 'coverage', 'gen']);
// Generated contracts and locale sources own their text; never ratchet them.
const IGNORE_FILE_RE = /(?:^|[/\\])(?:gen|__generated__)[/\\]|\.gen\.|mobileI18n|\/locales?\/|i18n\.(?:ts|tsx)$/i;

// Canonical semantic danger reds used by the old hand-painted styling. The
// design token is var(--pt-danger) / #c0392f via the theme; literals other
// than the token source are debt.
const DANGER_HEX = [
  '#b42318', '#8a2b23', '#dc2626', '#e5484d', '#d92d20', '#c0392f', '#f04438',
];
const CJK = /[\u3400-\u9fff]/;

function walk(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXT.has(path.extname(entry.name))
      && !/\.test\./.test(entry.name)
      && !IGNORE_FILE_RE.test(full.split(path.sep).join('/'))) out.push(full);
  }
  return out;
}

function countMatches(source, re) {
  const flags = re.flags.includes('g') ? re : new RegExp(re.source, re.flags + 'g');
  return (source.match(flags) ?? []).length;
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    // Keep `https://` (the char before // is ':') intact.
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/** Count CJK that is user-facing: JSX text nodes and common UI string props.
 *  Comments are stripped so Chinese doc comments do not count; protocol
 *  marker strings like '[图片]' are not JSX text nor a labelled UI prop. */
function cjkLiteralCount(rawSource) {
  const source = stripComments(rawSource);
  let count = 0;
  // JSX text between tags, excluding expression containers.
  const jsxText = />([^<>{}]*[\u3400-\u9fff][^<>{}]*)</g;
  count += countMatches(source, jsxText);
  // label-ish props with a literal string (single/double quote)
  const prop = /\b(?:placeholder|title|aria-label|label|description|okText|cancelText|message)\s*=\s*(?:"[^"]*[\u3400-\u9fff][^"]*"|'[^']*[\u3400-\u9fff][^']*')/g;
  count += countMatches(source, prop);
  return count;
}

export { cjkLiteralCount };

// Count real native button tags, ignoring mentions inside comments (e.g. a
// migration note that quotes the old raw <button> tag). Comment text is not a
// control and must not keep an already-migrated file on the ratchet.
export function nativeButtonCount(source) {
  return countMatches(stripComments(source), /<button\b/g);
}

export function scan() {
  const buttons = {};
  const dangerColors = {};
  const cjkLiterals = {};
  for (const root of SCAN_ROOTS) {
    for (const file of walk(path.join(repoRoot, root))) {
      const rel = path.relative(repoRoot, file).split(path.sep).join('/');
      const source = fs.readFileSync(file, 'utf8');
      const buttonCount = nativeButtonCount(source);
      if (buttonCount) buttons[rel] = buttonCount;

      let danger = 0;
      for (const hex of DANGER_HEX) {
        danger += countMatches(source, new RegExp(hex.replace('#', '#'), 'gi'));
      }
      if (danger) dangerColors[rel] = danger;

      // CJK UI-literal detection is meaningful only in TSX JSX/props.
      if (file.endsWith('.tsx')) {
        const cjk = cjkLiteralCount(source);
        if (cjk) cjkLiterals[rel] = cjk;
      }
    }
  }
  return { buttons, dangerColors, cjkLiterals };
}

function loadBaseline() {
  try {
    return JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  } catch {
    return { buttons: {}, dangerColors: {}, cjkLiterals: {} };
  }
}

function compareRule(name, current, baseline) {
  const violations = [];
  for (const [file, count] of Object.entries(current)) {
    const allowed = baseline[file] ?? 0;
    if (count > allowed) violations.push({ file, current: count, baseline: allowed, kind: 'growth' });
  }
  for (const [file, allowed] of Object.entries(baseline)) {
    const count = current[file] ?? 0;
    if (count < allowed) violations.push({ file, current: count, baseline: allowed, kind: 'stale' });
  }
  return violations.map((v) => ({ rule: name, ...v }));
}

export function evaluate() {
  const current = scan();
  const baseline = loadBaseline();
  const violations = [
    ...compareRule('buttons', current.buttons, baseline.buttons ?? {}),
    ...compareRule('dangerColors', current.dangerColors, baseline.dangerColors ?? {}),
    ...compareRule('cjkLiterals', current.cjkLiterals, baseline.cjkLiterals ?? {}),
  ];
  return { ok: violations.length === 0, violations, current, baseline };
}

function main() {
  if (process.argv.includes('--update')) {
    const current = scan();
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 2) + '\n');
    console.log(`Wrote ${path.relative(repoRoot, BASELINE_PATH)}`);
    return;
  }
  const result = evaluate();
  const totals = {
    buttons: Object.values(result.current.buttons).reduce((a, b) => a + b, 0),
    dangerColors: Object.values(result.current.dangerColors).reduce((a, b) => a + b, 0),
    cjkLiterals: Object.values(result.current.cjkLiterals).reduce((a, b) => a + b, 0),
  };
  console.log(`UI standards inventory: ${totals.buttons} native buttons, ${totals.dangerColors} danger-color literals, ${totals.cjkLiterals} CJK UI literals.`);
  if (!result.ok) {
    for (const v of result.violations) {
      console.error(`[${v.kind}] ${v.rule} ${v.file}: ${v.current} vs baseline ${v.baseline}`);
    }
    console.error('\nNew growth is blocked. Migrate to peers-ui; for an intentional change run --update to shrink/record the baseline.');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
