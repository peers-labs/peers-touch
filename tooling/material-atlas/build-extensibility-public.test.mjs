/**
 * Contract tests for the public extensibility atlas projection (UEA C8).
 *
 * Asserts the committed bilingual site data is a faithful, allowlisted
 * projection of the authoritative generated fragment and that the generator
 * reports no drift. Run:
 *   node --test tooling/material-atlas/build-extensibility-public.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const readJson = (p) => JSON.parse(readFileSync(resolve(repoRoot, p), 'utf8'));

const fragment = readJson('tooling/material-atlas/extensibility-atlas.json');
const en = readJson('apps/official-site/src/data/extensibility-atlas.en.json');
const zh = readJson('apps/official-site/src/data/extensibility-atlas.zh.json');

test('both locales project the authoritative six plugin types', () => {
  assert.deepEqual(en.pluginTypes.map((t) => t.id), fragment.pluginTypes);
  assert.deepEqual(zh.pluginTypes.map((t) => t.id), fragment.pluginTypes);
  for (const item of en.pluginTypes) assert.ok(item.name && item.summary);
  for (const item of zh.pluginTypes) assert.ok(item.name && item.summary);
});

test('bindings and trust tiers keep B0-B3 / L0-L3 identities and proto numbers', () => {
  assert.deepEqual(en.bindings.map((b) => b.id), ['B0', 'B1', 'B2', 'B3']);
  assert.deepEqual(en.trustTiers.map((t) => t.id), ['L0', 'L1', 'L2', 'L3']);
  assert.equal(en.bindings[0].protoNumber, 1);
  assert.equal(en.trustTiers[0].protoNumber, 1);
  assert.deepEqual(zh.bindings.map((b) => b.id), ['B0', 'B1', 'B2', 'B3']);
});

test('extension points and error codes mirror the contract fragment', () => {
  assert.deepEqual(en.extensionPoints.map((e) => e.id), fragment.extensionPoints);
  assert.equal(en.errorCodes.count, fragment.errorCodes.length);
  assert.equal(en.errorCodes.range.min, 11001);
  assert.equal(en.errorCodes.range.max, 11016);
  assert.deepEqual(
    en.errorCodes.codes.map((c) => c.code),
    fragment.errorCodes.map((c) => c.code),
  );
});

test('gateway projection carries fail-closed principles in both locales', () => {
  assert.ok(en.gateway.principles.length >= 3);
  assert.ok(zh.gateway.principles.length >= 3);
  assert.match(en.gateway.summary, /short-lived/i);
});

test('committed projection is drift-free against the generator', () => {
  execFileSync(process.execPath, [resolve(here, 'build-extensibility-public.mjs'), '--check'], {
    cwd: repoRoot,
    stdio: 'pipe',
  });
});
