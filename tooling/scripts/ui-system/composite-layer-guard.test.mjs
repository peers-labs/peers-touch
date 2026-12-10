import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkDependencyClosure } from './composite-layer-guard.mjs';

function fixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'composite-dependency-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'packages/ui/composite/src'), { recursive: true });
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return root;
}

const src = 'packages/ui/composite/src/';

test('allowed React, UI, local source and test-only dependencies remain usable', t => {
  const root = fixture(t, {
    [`${src}View.tsx`]: "import { useState } from 'react'; import { Button } from '@peers-touch/ui'; import './view.css'; export { model } from './model';",
    [`${src}model.ts`]: 'export const model = {};',
    [`${src}view.css`]: '@import "theme.css";',
    [`${src}theme.css`]: '.ptc-test { color: var(--pt-primary); }',
    [`${src}View.test.tsx`]: "import { test } from 'vitest'; import { createRoot } from 'react-dom/client'; import { JSDOM } from 'jsdom';",
  });
  assert.deepEqual(checkDependencyClosure(root), []);
});

test('recognized test sources may read local source through the explicit Node builtins', t => {
  for (const file of ['View.test.tsx', 'View.spec.ts', '__tests__/source-helper.mjs']) {
    const root = fixture(t, {
      [`${src}${file}`]: "import { readFileSync } from 'node:fs'; const path = import('node:path'); const url = require('node:url');",
    });
    assert.deepEqual(checkDependencyClosure(root), [], file);
  }
});

test('production source still rejects the same Node builtins', t => {
  const root = fixture(t, {
    [`${src}View.tsx`]: "import { readFileSync } from 'node:fs'; const path = import('node:path'); const url = require('node:url');",
  });
  const failures = checkDependencyClosure(root);
  assert.equal(failures.length, 3);
  for (const builtin of ['node:fs', 'node:path', 'node:url']) {
    assert.ok(failures.some(value => value.includes(`forbidden import '${builtin}'`)));
  }
});

test('test builtin permissions require exact module names', t => {
  const root = fixture(t, {
    [`${src}View.test.tsx`]: "import fs from 'fs'; import promises from 'node:fs/promises'; import process from 'node:child_process';",
  });
  const failures = checkDependencyClosure(root);
  assert.equal(failures.length, 3);
  for (const builtin of ['fs', 'node:fs/promises', 'node:child_process']) {
    assert.ok(failures.some(value => value.includes(`forbidden import '${builtin}'`)));
  }
});

test('production source cannot acquire Node permissions through a test helper', t => {
  const root = fixture(t, {
    [`${src}entry.mjs`]: "import './__tests__/source-helper.mjs';",
    [`${src}__tests__/source-helper.mjs`]: "import { readFileSync } from 'node:fs';",
  });
  assert.deepEqual(checkDependencyClosure(root), [
    `${src}entry.mjs: runtime dependency reaches test source './__tests__/source-helper.mjs'`,
  ]);
});

test('ordinary local helpers do not inherit their test importers Node permissions', t => {
  const root = fixture(t, {
    [`${src}View.test.tsx`]: "import './source-helper.mjs';",
    [`${src}source-helper.mjs`]: "import { readFileSync } from 'node:fs';",
  });
  assert.deepEqual(checkDependencyClosure(root), [
    `${src}source-helper.mjs: forbidden import 'node:fs'`,
  ]);
});

for (const [name, text] of [
  ['unlisted runtime package', "import api from 'unapproved-network-sdk';"],
  ['dynamic forbidden package', "const store = import('zustand');"],
  ['re-exported forbidden package', "export { create } from 'zustand';"],
  ['CommonJS forbidden package', "const api = require('unapproved-network-sdk');"],
  ['parenthesized CommonJS loader', "const api = (require)('zustand');"],
  ['CommonJS member loader', "const api = module.require('zustand');"],
  ['computed CommonJS member loader', "const api = module['require']('zustand');"],
  ['parenthesized computed dependency', 'const api = (require)(moduleName);'],
  ['TypeScript require import', "import Alias = require('zustand');"],
  ['TypeScript import type', "export type Store = import('zustand').Store;"],
  ['nonliteral dynamic dependency', 'const api = import(moduleName);'],
  ['package name prefix impersonation', "import api from 'react-network-sdk';"],
  ['test tooling in production', "import { test } from 'vitest';"],
  ['absolute source import', "import api from '/apps/desktop/src/store/search';"],
]) {
  test(`rejects ${name}`, t => {
    const root = fixture(t, { [`${src}View.tsx`]: text });
    assert.notDeepEqual(checkDependencyClosure(root), []);
  });
}

test('relative imports and CSS imports cannot reach a host source', t => {
  const root = fixture(t, {
    [`${src}View.tsx`]: "import '../../../../apps/desktop/src/store/search'; import './view.css';",
    [`${src}view.css`]: '@import "../../../../apps/desktop/src/host.css";',
    'apps/desktop/src/store/search.ts': 'export const store = {};',
    'apps/desktop/src/host.css': '.host {}',
  });
  const failures = checkDependencyClosure(root);
  assert.equal(failures.filter(value => value.includes('leaves composite source')).length, 2);
});

test('a local dependency symlink cannot hide an external source', t => {
  const root = fixture(t, {
    [`${src}View.tsx`]: "import './host';",
    'apps/desktop/src/store/search.ts': 'export const store = {};',
  });
  fs.symlinkSync(path.join(root, 'apps/desktop/src/store/search.ts'), path.join(root, src, 'host.ts'));
  assert.notDeepEqual(checkDependencyClosure(root), []);
});

test('missing local sources and external CSS URLs fail admission', t => {
  const root = fixture(t, {
    [`${src}View.tsx`]: "import './missing';",
    [`${src}view.css`]: '@import url(https://example.invalid/style.css);',
  });
  assert.equal(checkDependencyClosure(root).length, 2);
});

test('a redirected source directory cannot become its own permission anchor', t => {
  const root = fixture(t, {
    'apps/desktop/src/store/entry.mjs': "import './search.mjs';",
    'apps/desktop/src/store/search.mjs': "export default 'HOST_SENTINEL';",
  });
  fs.rmdirSync(path.join(root, src));
  fs.symlinkSync(path.join(root, 'apps/desktop/src/store'), path.join(root, src.slice(0, -1)), 'dir');
  assert.notDeepEqual(checkDependencyClosure(root), []);
});

test('reachable code and CSS are checked even inside excluded discovery directories', t => {
  const root = fixture(t, {
    [`${src}entry.mjs`]: "import './build/bridge.mjs';",
    [`${src}build/bridge.mjs`]: "export { default } from '../../../../../apps/desktop/src/store/search.mjs';",
    [`${src}style.css`]: '@import "./coverage/bridge.css";',
    [`${src}coverage/bridge.css`]: '@import "../../../../../apps/desktop/src/host.css";',
    'apps/desktop/src/store/search.mjs': "export default 'HOST_SENTINEL';",
    'apps/desktop/src/host.css': '.host {}',
  });
  assert.equal(checkDependencyClosure(root).filter(value => value.includes('leaves composite source')).length, 2);
});

test('valid non-JSX generics and allowed CommonJS imports remain supported', t => {
  const root = fixture(t, {
    [`${src}entry.ts`]: 'export const identity = <T>(value: T): T => value;',
    [`${src}entry.cts`]: "import React = require('react');",
    [`${src}entry.cjs`]: "const React = (require)('react'); const UI = module.require('@peers-touch/ui');",
  });
  assert.deepEqual(checkDependencyClosure(root), []);
});

test('runtime source cannot acquire development permissions by importing a test helper', t => {
  const root = fixture(t, {
    [`${src}entry.mjs`]: "import './bridge.test.mjs';",
    [`${src}bridge.test.mjs`]: "import { JSDOM } from 'jsdom';",
  });
  assert.notDeepEqual(checkDependencyClosure(root), []);
});
