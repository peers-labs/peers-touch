/**
 * MAT-T5 contract tests for journey projection in build-atlas-graph.
 *
 * The generator is a deterministic build script; these tests assert the
 * committed generated graph satisfies the material-id-gate projection contract
 * (every requirement-referenced journey is a real node with an edge and an
 * authoritative runner) plus node-id uniqueness. Run:
 *   node --test tooling/material-atlas/build-atlas-graph.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const graphPath = resolve(
  repoRoot,
  'apps/official-site/src/data/product-atlas-graph.zh.json',
);
const graph = JSON.parse(readFileSync(graphPath, 'utf8'));

const EXPECTED_JOURNEYS = [
  'computer_use_journey',
  'mobile_agent_journey',
  'mobile_turns_native',
];

test('every referenced journey is projected as a unique graph node', () => {
  const keys = new Set();
  for (const node of graph.nodes) {
    assert.ok(node.key, 'node has a composite key');
    assert.ok(node.id, 'node has an id');
    if (keys.has(node.key)) {
      assert.fail(`duplicate composite node key: ${node.key}`);
    }
    keys.add(node.key);
  }
  // Bare ids are only unique within a kind (composite key is kind:id).
  const journeyIds = new Set();
  for (const node of graph.nodes.filter((n) => n.kind === 'journey')) {
    assert.ok(!journeyIds.has(node.id), `duplicate journey id: ${node.id}`);
    journeyIds.add(node.id);
  }
  for (const id of EXPECTED_JOURNEYS) {
    assert.ok(journeyIds.has(id), `journey node missing: ${id}`);
    const node = graph.nodes.find((n) => n.kind === 'journey' && n.id === id);
    assert.equal(node.taxonomyClass, 'intent');
  }
});

test('projected journeys are authoritative with a verifiedBy edge', () => {
  const journeyKeys = new Set(
    graph.nodes.filter((n) => n.kind === 'journey').map((n) => n.key),
  );
  assert.ok(journeyKeys.size >= EXPECTED_JOURNEYS.length);
  for (const node of graph.nodes.filter((n) => n.kind === 'journey')) {
    assert.equal(
      node.implementationStatus,
      'authoritative',
      `${node.id} must bind a registered runner`,
    );
  }
  const incoming = graph.edges.filter(
    (e) => e.type === 'verifiedBy' && journeyKeys.has(e.to),
  );
  const targets = new Set(incoming.map((e) => e.to));
  for (const key of journeyKeys) {
    assert.ok(targets.has(key), `journey ${key} has a verifiedBy edge`);
  }
});

test('no unresolved journeys are silently projected', () => {
  assert.deepEqual(graph.unresolvedJourneys ?? [], []);
  assert.equal(graph.totals.unresolvedJourneys, 0);
});

test('the English projection carries the same journey ids', () => {
  const en = JSON.parse(
    readFileSync(
      resolve(repoRoot, 'apps/official-site/src/data/product-atlas-graph.en.json'),
      'utf8',
    ),
  );
  const enIds = new Set(en.nodes.filter((n) => n.kind === 'journey').map((n) => n.id));
  for (const id of EXPECTED_JOURNEYS) assert.ok(enIds.has(id), `en graph missing ${id}`);
});
