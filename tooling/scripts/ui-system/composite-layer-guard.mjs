#!/usr/bin/env node
/**
 * composite-layer-guard — enforce the @peers-touch/ui-composite boundary.
 *
 * Two invariants from the composite-promotion pilot
 * (docs/architecture/platform/client/ui-system/composite-promotion):
 *
 *   1. Dependency closure (CMP-D01 / hard boundary §4.1): the composite
 *      package may import only react/react-dom, @peers-touch/ui and relative
 *      modules. It MUST NOT reach antd, @lobehub, react-i18next, lucide-react,
 *      zustand, any apps/* code, or prototype seed/store/runtime.
 *
 *   2. Style ownership (CMP-D04): the `.ptc-*` class namespace is owned solely
 *      by packages/ui/composite. Application/prototype layers consume the
 *      component and inject their own legacy classes via SurfaceHooks; they
 *      must never define `.ptc-*` appearance rules themselves.
 *
 * Exit non-zero on the first violation class found. No baseline: both rules
 * are zero-tolerance from the pilot's first component.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifySurfaceStyles } from '../review/ui-surface-styles.mjs';
import {
  cssImports, filesUnder, parseSource, resolveImport, sourceImports,
} from '../review/ui-surface-source.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const COMPOSITE_SRC = 'packages/ui/composite/src';
const RUNTIME_PACKAGES = ['react', 'react-dom', '@peers-touch/ui'];
const TEST_PACKAGES = ['vitest', 'jsdom'];
const TEST_BUILTINS = new Set(['node:fs', 'node:path', 'node:url']);
const CODE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']);
const packageMatches = (specifier, name) => specifier === name || specifier.startsWith(`${name}/`);
const isTestSource = file => /\.(?:test|spec)\.[^.]+$/.test(file) || file.includes('/__tests__/');

/** All dependency forms use the same source parser as surface admission. */
export function checkDependencyClosure(root = repoRoot) {
  const failures = [];
  let files;
  let sourceRoot;
  try {
    sourceRoot = fs.realpathSync(path.join(root, COMPOSITE_SRC));
    if (sourceRoot !== path.join(fs.realpathSync(root), COMPOSITE_SRC)) {
      return [`${COMPOSITE_SRC}: redirected composite source anchor`];
    }
    files = filesUnder(root, COMPOSITE_SRC).filter(file =>
      CODE_EXT.has(path.extname(file)) || file.endsWith('.css'));
  } catch (error) {
    return [`${COMPOSITE_SRC}: ${error.message}`];
  }
  const visited = new Set();
  for (const file of files) {
    if (visited.has(file)) continue;
    visited.add(file);
    try {
      const css = file.endsWith('.css');
      const imports = css
        ? cssImports(fs.readFileSync(path.join(root, file), 'utf8'), file)
        : sourceImports(parseSource(root, file));
      const test = isTestSource(file);
      const allowed = test ? [...RUNTIME_PACKAGES, ...TEST_PACKAGES] : RUNTIME_PACKAGES;
      for (const imported of imports) {
        const specifier = css && !/^(?:[a-z]+:|\/|@)/i.test(imported)
          && !imported.startsWith('.') ? `./${imported}` : imported;
        if (specifier.startsWith('.')) {
          const dependency = resolveImport(root, file, specifier);
          const resolved = fs.realpathSync(path.join(root, dependency));
          if (!resolved.startsWith(`${sourceRoot}${path.sep}`)) {
            failures.push(`${file}: dependency leaves composite source '${imported}'`);
          } else if (!test && isTestSource(dependency)) {
            failures.push(`${file}: runtime dependency reaches test source '${imported}'`);
          } else if (CODE_EXT.has(path.extname(dependency)) || dependency.endsWith('.css')) {
            // Discovery exclusions never exempt a source reachable through an import.
            files.push(dependency);
          }
        } else if (!allowed.some(name => packageMatches(specifier, name))
          && !(test && TEST_BUILTINS.has(specifier))) {
          failures.push(`${file}: forbidden import '${imported}'`);
        }
      }
    } catch (error) {
      failures.push(`${file}: ${error.message}`);
    }
  }
  return failures;
}

function checkStyleOwnership() {
  try {
    verifySurfaceStyles(repoRoot, [{ protectedClasses: ['ptc-'] }]);
    return [];
  } catch (error) {
    if (!error.code?.startsWith('UI_SURFACE_')) throw error;
    return [error.message];
  }
}

function main() {
  const failures = [
    ...checkDependencyClosure().map(f => `[dependency] ${f}`),
    ...checkStyleOwnership().map(f => `[style-ownership] ${f}`),
  ];
  if (failures.length) {
    console.error('composite-layer-guard: FAIL');
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  process.stdout.write('composite-layer-guard: PASS (dependency closure + .ptc-* style ownership)\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
