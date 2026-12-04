import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import postcss from 'postcss';

const require = createRequire(new URL('../../../apps/desktop/package.json', import.meta.url));
export const ts = require('typescript');
export const unparen = node => ts.isParenthesizedExpression(node) ? unparen(node.expression) : node;
const sources = new Map();
const checkers = new WeakMap();
const sourceDependencies = new WeakMap();
const sourceLimit = 256;
const cssDependencies = new Map();
let readScope;

/** One synchronous audit reads each input once. The next audit reads fresh bytes. */
export function withSourceReadScope(action) {
  const previous = readScope;
  readScope = { files: new Map(), directories: new Map(), paths: new Map() };
  try { return action(); }
  finally { readScope = previous; }
}

export function readSourceFile(root, relative, encoding) {
  const full = containedFile(root, relative);
  if (!readScope?.files.has(full)) {
    const bytes = fs.readFileSync(full);
    if (!readScope) return encoding ? bytes.toString(encoding) : bytes;
    readScope.files.set(full, bytes);
  }
  const bytes = readScope.files.get(full);
  return encoding ? bytes.toString(encoding) : bytes;
}

export function visit(node, action) {
  action(node);
  ts.forEachChild(node, child => visit(child, action));
}

export function parseSource(root, relative) {
  const full = containedFile(root, relative);
  const extension = path.extname(relative);
  const kind = extension === '.tsx' ? ts.ScriptKind.TSX
    : extension === '.jsx' ? ts.ScriptKind.JSX
      : ['.js', '.mjs', '.cjs'].includes(extension) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  // Always check containment and read current contents; timestamps are not authority.
  const text = readSourceFile(root, relative, 'utf8');
  const previous = sources.get(full);
  if (previous?.text === text && previous.kind === kind) {
    sources.delete(full);
    sources.set(full, previous);
    return previous.ast;
  }
  const ast = ts.createSourceFile(full, text, ts.ScriptTarget.Latest, true, kind);
  if (ast.parseDiagnostics.length) reject('UI_SURFACE_ADAPTER_INVALID', `${relative}: invalid syntax`);
  sources.delete(full);
  sources.set(full, { text, kind, ast });
  if (sources.size > sourceLimit) sources.delete(sources.keys().next().value);
  return ast;
}

/** Binding uses TS symbols, so a same-name parameter cannot impersonate an import. */
export function sourceChecker(ast) {
  if (checkers.has(ast)) return checkers.get(ast);
  const options = { noLib: true, noResolve: true, jsx: ts.JsxEmit.Preserve };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = file => file === ast.fileName ? ast : undefined;
  const program = ts.createProgram([ast.fileName], options, host);
  const checker = program.getTypeChecker();
  checkers.set(ast, checker);
  return checker;
}

export function resolveImport(root, from, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier.split('?')[0]));
  const candidates = [base, `${base}.tsx`, `${base}.ts`, `${base}.mjs`, `${base}.js`,
    `${base}/index.tsx`, `${base}/index.ts`, `${base}/index.js`];
  const relative = candidates.find(value => fs.existsSync(path.join(root, value))
    && fs.statSync(path.join(root, value)).isFile());
  if (!relative) reject('UI_SURFACE_SOURCE_MISSING', `${from}: ${specifier}`);
  containedFile(root, relative);
  return relative;
}

export function sourceImports(ast, { runtimeOnly = false } = {}) {
  const previous = sourceDependencies.get(ast)?.get(runtimeOnly);
  if (previous) return [...previous];
  const imports = [];
  visit(ast, node => {
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      if (!runtimeOnly || !node.isTypeOnly) {
        const value = node.moduleReference.expression;
        if (!value || !ts.isStringLiteral(value)) reject('UI_SURFACE_DYNAMIC_DEPENDENCY', ast.fileName);
        imports.push(value.text);
      }
    }
    if (!runtimeOnly && ts.isImportTypeNode(node)) {
      const value = ts.isLiteralTypeNode(node.argument) ? node.argument.literal : null;
      if (!value || !ts.isStringLiteral(value)) reject('UI_SURFACE_DYNAMIC_DEPENDENCY', ast.fileName);
      imports.push(value.text);
    }
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      const typeOnly = node.isTypeOnly || node.importClause?.isTypeOnly
        || node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)
          && node.importClause.namedBindings.elements.every(item => item.isTypeOnly);
      if (!runtimeOnly || !typeOnly) imports.push(node.moduleSpecifier.text);
    }
    const callee = ts.isCallExpression(node) ? unparen(node.expression) : null;
    const requires = callee && (
      ts.isIdentifier(callee) && callee.text === 'require'
      || ts.isPropertyAccessExpression(callee) && callee.name.text === 'require'
      || ts.isElementAccessExpression(callee) && ts.isStringLiteral(callee.argumentExpression)
        && callee.argumentExpression.text === 'require'
    );
    if (callee && (callee.kind === ts.SyntaxKind.ImportKeyword || requires)) {
      if (!node.arguments[0] || !ts.isStringLiteral(node.arguments[0])) {
        reject('UI_SURFACE_DYNAMIC_DEPENDENCY', ast.fileName);
      }
      imports.push(node.arguments[0].text);
    }
  });
  const dependencies = sourceDependencies.get(ast) ?? new Map();
  dependencies.set(runtimeOnly, [...imports]);
  sourceDependencies.set(ast, dependencies);
  return imports;
}

export function cssImports(text, relative) {
  const previous = cssDependencies.get(relative);
  if (previous?.text === text) {
    cssDependencies.delete(relative);
    cssDependencies.set(relative, previous);
    return [...previous.imports];
  }
  const imports = [];
  postcss.parse(text, { from: relative }).walkAtRules(/^import$/i, rule => {
    const match = rule.params.match(/^\s*(?:url\(\s*(?:(["'])(.*?)\1|([^)\s]+))\s*\)|(["'])(.*?)\4)/i);
    if (!match) reject('UI_SURFACE_DYNAMIC_DEPENDENCY', `${relative}: ${rule.params}`);
    imports.push(match[2] ?? match[3] ?? match[5]);
  });
  cssDependencies.delete(relative);
  cssDependencies.set(relative, { text, imports });
  if (cssDependencies.size > sourceLimit) cssDependencies.delete(cssDependencies.keys().next().value);
  return [...imports];
}

/** Follow dedicated local dependencies; package primitives retain their own contract. */
export function surfaceSourceFiles(root, surface) {
  const seeds = surface.presentationRoots.flatMap(relative => filesUnder(root, relative))
    .filter(relative => !/\.(test|spec)\.[^.]+$/.test(relative))
    .concat(surface.prototype.adapter, surface.prototype.resources ?? [], surface.production.resources ?? []);
  const found = new Set();
  function add(relative) {
    if (found.has(relative)) return;
    found.add(relative);
    const imports = /\.[cm]?[jt]sx?$/.test(relative) ? sourceImports(parseSource(root, relative), { runtimeOnly: true })
      : relative.endsWith('.css') ? cssImports(readSourceFile(root, relative, 'utf8'), relative)
        : [];
    if (!/\.[cm]?[jt]sx?$/.test(relative) && !relative.endsWith('.css')) containedFile(root, relative);
    for (const specifier of imports) {
      const local = relative.endsWith('.css') && !/^(?:[a-z]+:|\/|@)/i.test(specifier)
        && !specifier.startsWith('.') ? `./${specifier}` : specifier;
      const dependency = resolveImport(root, relative, local);
      if (dependency) add(dependency);
    }
  }
  seeds.forEach(add);
  found.add(surface.exportFile);
  found.add(surface.contract);
  return [...found].sort();
}

const ignored = new Set(['node_modules', 'dist', 'build', '.local', 'coverage']);

export function reject(code, message) {
  throw Object.assign(new Error(`${code}: ${message}`), { code });
}

export function containedFile(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)
    || relative.split('/').some(part => part === '..' || part === '.')) {
    reject('UI_SURFACE_PATH_INVALID', String(relative));
  }
  const full = path.resolve(root, relative);
  if (readScope?.paths.has(full)) return readScope.paths.get(full);
  if (!full.startsWith(`${root}${path.sep}`)) reject('UI_SURFACE_PATH_INVALID', relative);
  if (!fs.existsSync(full)) reject('UI_SURFACE_SOURCE_MISSING', relative);
  if (!fs.realpathSync(full).startsWith(`${fs.realpathSync(root)}${path.sep}`)) {
    reject('UI_SURFACE_PATH_INVALID', relative);
  }
  readScope?.paths.set(full, full);
  return full;
}

export function filesUnder(root, relative, { extension } = {}) {
  const full = containedFile(root, relative);
  const key = JSON.stringify([full, extension]);
  if (readScope?.directories.has(key)) return [...readScope.directories.get(key)];
  if (fs.statSync(full).isFile()) return !extension || relative.endsWith(extension) ? [relative] : [];
  function collect(directory, current) {
    if (current !== relative && fs.lstatSync(directory).isSymbolicLink()) {
      reject('UI_SURFACE_PATH_INVALID', `${current}: source symlink`);
    }
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      if (ignored.has(entry.name)) return [];
      const child = `${current.replace(/\/$/, '')}/${entry.name}`;
      if (entry.isSymbolicLink()) reject('UI_SURFACE_PATH_INVALID', `${child}: source symlink`);
      // The root is contained; fresh directory entries reject links at every level.
      // Consumers still check containment again before reading each source.
      if (entry.isDirectory()) return collect(path.join(directory, entry.name), child);
      if (entry.isFile()) return !extension || entry.name.endsWith(extension) ? [child] : [];
      // Preserve validation for unusual filesystem entries.
      return filesUnder(root, child, { extension });
    });
  }
  const files = collect(full, relative).sort();
  readScope?.directories.set(key, files);
  return [...files];
}
