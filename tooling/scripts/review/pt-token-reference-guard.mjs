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
 * Emission contract (packages/ui/tokens/src/index.ts tokenVariables):
 *   - color keys          -> --pt-<key>            (hex or rgb/rgba)
 *   - nested geometry     -> --pt-<group>-<key>    (radius/space/control/motion)
 *   - specials            -> --pt-font / --pt-mono / --pt-shadow-{rest,soft,float}
 *
 * A `var(--pt-x, <fallback>)` used purely as a host-overridable extension
 * point is allowed when it always carries an explicit non-empty fallback;
 * those names are listed in ALLOWED_EXTENSION_VARS.
 *
 * Usage: node tooling/scripts/review/pt-token-reference-guard.mjs [root]
 */
import { readFileSync, readdirSync, statSync, existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ts } from './ui-surface-source.mjs';

const ROOT = process.argv[2] ?? process.cwd();
const TOKENS_DIR = `${ROOT}/packages/ui/tokens/src`;
const SCAN_DIR = `${ROOT}/apps/desktop/src`;

// Host-overridable extension points with an always-present explicit fallback.
const ALLOWED_EXTENSION_VARS = new Set([
  '--pt-auth-card-width',
  '--pt-z-overlay',
  // Injected at runtime by SocialChatPage from the manual ChatRailResizer
  // drag; every chat.css reference keeps the 300px default fallback.
  '--pt-chat-rail-width',
]);

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir)) {
    const path = `${dir}/${entry}`;
    const s = statSync(path);
    if (s.isDirectory()) walk(path, acc);
    else if (/\.(css|tsx|ts)$/.test(entry)) acc.push(path);
  }
  return acc;
}

// Read the actual emission owner, including imported palette spreads and
// explicit geometry outputs. Formatting heuristics cannot determine exports.
// Token modules are repository-owned pure data; imports stay inside this package.
const tokenModules = new Map();
const tokenRoot = realpathSync(TOKENS_DIR);
function loadTokenModule(file) {
  file = realpathSync(file);
  const relative = path.relative(tokenRoot, file);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`token import escapes package: ${file}`);
  if (tokenModules.has(file)) return tokenModules.get(file).exports;
  const module = { exports: {} };
  tokenModules.set(file, module);
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: file,
  }).outputText;
  const requireToken = specifier => {
    if (!specifier.startsWith('.')) throw new Error(`unsupported token import: ${specifier}`);
    return loadTokenModule(path.resolve(path.dirname(file), `${specifier}.ts`));
  };
  vm.runInNewContext(compiled, { exports: module.exports, module, require: requireToken }, { filename: file, timeout: 1000 });
  return module.exports;
}
const tokens = loadTokenModule(`${TOKENS_DIR}/index.ts`);
const modeEmissions = ['light', 'dark'].map(mode => new Set(Object.keys(tokens.tokenVariables(mode))));
const emitted = new Set([...modeEmissions[0]].filter(name => modeEmissions.every(mode => mode.has(name))));

// Custom properties defined in desktop CSS or inline style objects.
const locallyDefined = new Set();
for (const file of walk(SCAN_DIR).filter(p => !/\.(test|spec)\.[jt]sx?$/.test(p))) {
  const src = readFileSync(file, 'utf8');
  if (file.endsWith('.css')) {
    for (const m of src.matchAll(/(--pt-[a-zA-Z0-9-]+)\s*:/g)) locallyDefined.add(m[1]);
  } else {
    const source = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
    const visit = node => {
      if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) && /^--pt-/.test(node.name.text)) {
        let expression = node.parent;
        while (expression.parent && (ts.isAsExpression(expression.parent)
          || ts.isTypeAssertionExpression(expression.parent) || ts.isParenthesizedExpression(expression.parent)
          || ts.isSatisfiesExpression(expression.parent))) expression = expression.parent;
        const container = expression.parent;
        if (ts.isJsxExpression(container) && container.expression === expression
          && ts.isJsxAttribute(container.parent) && container.parent.name.getText(source) === 'style') {
          locallyDefined.add(node.name.text);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

let missing = 0;
for (const path of walk(SCAN_DIR)) {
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
