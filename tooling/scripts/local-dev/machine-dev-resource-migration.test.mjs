import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { machineResourcesPath } from '../lib/machine-dev-paths.mjs';
import { writeMachineDocumentAtomic } from './machine-dev-registry.mjs';
import { readResourceState, resourceDigest } from './machine-dev-resource-contract.mjs';
import { resourceFixture } from './fixtures/resource-owner.mjs';

function legacyState(f) {
  const [device] = f.create();
  const operation = f.owner.propose({ resourceId: device.id, action: 'use', activity: 'shutdown' });
  f.owner.begin(operation.id);
  f.owner.finish(operation.id);
  const state = readResourceState({ home: f.home });
  const legacy = state.operations.at(-1);
  legacy.action = 'shutdown';
  delete legacy.activity;
  legacy.impact.action = 'shutdown';
  delete legacy.impact.activity;
  legacy.impactDigest = resourceDigest(legacy.impact);
  return { state, legacy };
}

test('scoped migration backs up exact bytes and preserves foreign active records', (t) => {
  const f = resourceFixture(t);
  const { state, legacy } = legacyState(f);
  const foreign = {
    ...structuredClone(legacy), id: 'b'.repeat(32), action: 'use',
    profile: 'foreign', workspaceId: 'fedcba9876543210', status: 'running',
  };
  state.operations.push(foreign);
  state.instances[0].activeOperation = foreign.id;
  state.instances[0].content = { bundleId: 'test.app', source: f.source(), verified: true };
  const file = machineResourcesPath(f.home);
  writeMachineDocumentAtomic(file, state);
  const original = readFileSync(file);
  assert.throws(() => readResourceState({ home: f.home }), { code: 'RESOURCE_STORE_INVALID' });
  const migrated = f.owner.migrateTerminalShutdowns();
  assert.deepEqual(migrated.migrated, [legacy.id]);
  assert.deepEqual(readFileSync(migrated.backupPath), original);
  const after = readResourceState({ home: f.home });
  assert.deepEqual(after.instances, state.instances);
  assert.deepEqual(after.assignments, state.assignments);
  assert.deepEqual(after.operations.at(-1), foreign);
  const normalized = after.operations[0];
  assert.equal(normalized.action, 'use');
  assert.equal(normalized.activity, 'shutdown');
  assert.equal(normalized.target, null);
  assert.equal(normalized.id, legacy.id);
  assert.deepEqual(normalized.source, legacy.source);
  assert.equal(normalized.status, legacy.status);
  assert.deepEqual(normalized.originalEncoding.impact, legacy.impact);
  assert.equal(normalized.impactDigest, resourceDigest(normalized.impact));
  assert.deepEqual(f.owner.migrateTerminalShutdowns(), { migrated: [], backupPath: null });
});

for (const change of [
  (state, operation) => { operation.status = 'running'; },
  (state, operation) => { operation.workspaceId = 'fedcba9876543210'; },
  (state, operation) => { operation.profile = 'foreign'; },
  (state, operation) => { operation.impactDigest = 'corrupt'; },
  (state, operation) => { state.instances[0].activeOperation = operation.id; },
]) {
  test(`migration refuses unqualified legacy records (${change.toString()})`, (t) => {
    const f = resourceFixture(t);
    const { state, legacy } = legacyState(f);
    change(state, legacy);
    const file = machineResourcesPath(f.home);
    writeMachineDocumentAtomic(file, state);
    const before = readFileSync(file);
    assert.throws(() => f.owner.migrateTerminalShutdowns(), { code: 'RESOURCE_MIGRATION_BLOCKED' });
    assert.deepEqual(readFileSync(file), before);
  });
}
