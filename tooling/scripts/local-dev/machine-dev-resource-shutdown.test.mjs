import assert from 'node:assert/strict';
import test from 'node:test';
import { IOSResourceProvider } from './machine-dev-ios-provider.mjs';
import { readResourceState, RESOURCE_ACTIONS } from './machine-dev-resource-contract.mjs';
import { resourceFixture } from './fixtures/resource-owner.mjs';

function runningShutdown(f) {
  const [device] = f.create();
  const install = f.owner.propose({
    resourceId: device.id, action: 'install',
    target: { bundleId: 'test.app', source: f.source() }, appPath: f.appPath,
  });
  f.owner.begin(install.id);
  f.provider.install(device.providerId, f.appPath);
  f.owner.finish(install.id);
  f.setProfile('beta');
  f.owner.assign({ count: 1, purpose: 'Retained review device' });
  f.setProfile('alpha');
  f.devices.get(device.providerId).state = 'Booted';
  const content = readResourceState({ home: f.home }).instances[0].content;
  const operation = f.owner.propose({ resourceId: device.id, action: 'use', activity: 'shutdown' });
  assert.equal(operation.action, 'use');
  assert.equal(operation.activity, 'shutdown');
  assert.equal(operation.status, 'ready');
  assert.equal(operation.target, null);
  assert.match(operation.impact.dataImpact, /Keychain are preserved/);
  f.owner.begin(operation.id);
  return { device, operation, content };
}

test('shutdown preserves installed source and shared Profile assignments', (t) => {
  const f = resourceFixture(t);
  const { device, operation, content } = runningShutdown(f);
  f.provider.shutdown(device.providerId);
  const after = f.owner.finish(operation.id);
  assert.equal(after.observation.state, 'Shutdown');
  assert.equal(after.observation.directoryExists, true);
  assert.deepEqual(after.content, content);
  assert.equal(after.progress, 'present');
  assert.deepEqual(after.sharedProfiles.map((reference) => reference.profile).sort(), ['alpha', 'beta']);
  assert.equal(f.owner.inspectAssignments().devices.length, 1);
});

test('failed shutdown retains installed content and records a retryable failure', (t) => {
  const f = resourceFixture(t);
  const { operation, content } = runningShutdown(f);
  const after = f.owner.finish(operation.id);
  assert.deepEqual(after.content, content);
  assert.equal(after.activeOperation, undefined);
  assert.equal(readResourceState({ home: f.home }).operations.at(-1).status, 'failed');
});

for (const stopped of [false, true]) {
  test(`interrupted shutdown preserves content with provider stopped=${stopped}`, (t) => {
    const f = resourceFixture(t);
    const { device, operation, content } = runningShutdown(f);
    if (stopped) f.provider.shutdown(device.providerId);
    const after = f.owner.recoverOperation(operation.id);
    assert.deepEqual(after.content, content);
    assert.equal(after.activeOperation, undefined);
    assert.equal(readResourceState({ home: f.home }).operations.at(-1).status,
      stopped ? 'succeeded' : 'failed');
  });
}

test('shutdown rejects changed source and missing physical lease before mutation', (t) => {
  const f = resourceFixture(t);
  const [device] = f.create();
  const operation = f.owner.propose({ resourceId: device.id, action: 'use', activity: 'shutdown' });
  f.setDigest('changed');
  assert.throws(() => f.owner.begin(operation.id), { code: 'RUNTIME_IDENTITY_MISMATCH' });
  f.owner.verifyLease = () => { throw new Error('physical lease held by another owner'); };
  assert.throws(() => f.owner.begin(operation.id), /physical lease held/);
  assert.equal(readResourceState({ home: f.home }).operations.at(-1).status, 'ready');
});

test('shutdown of active sessions requires its exact decision and checks session drift', (t) => {
  const f = resourceFixture(t);
  const [device] = f.create();
  f.devices.get(device.providerId).state = 'Booted';
  f.devices.get(device.providerId).sessions = [{ pid: 111, bundleId: 'test.app' }];
  const operation = f.owner.propose({ resourceId: device.id, action: 'use', activity: 'shutdown' });
  assert.equal(operation.status, 'pending');
  assert.throws(() => f.owner.begin(operation.id), { code: 'RESOURCE_DECISION_REQUIRED' });
  f.owner.decide(operation.id, 'force', operation.impactDigest);
  f.devices.get(device.providerId).sessions.push({ pid: 222, bundleId: 'test.app' });
  assert.throws(() => f.owner.begin(operation.id), { code: 'RESOURCE_DECISION_STALE' });
  assert.equal(readResourceState({ home: f.home }).operations.at(-1).status, 'pending');
  assert.equal(f.devices.get(device.providerId).state, 'Booted');
});

test('provider shutdown is idempotent and never erases, uninstalls or deletes', () => {
  const provider = new IOSResourceProvider();
  const id = '11111111-1111-1111-1111-111111111111';
  let state = 'Booted';
  const calls = [];
  provider.inspect = () => ({ exists: true, directoryExists: true, state });
  provider.run = (args) => { calls.push(args); state = 'Shutdown'; };
  assert.equal(provider.shutdown(id).state, 'Shutdown');
  provider.shutdown(id);
  assert.deepEqual(calls, [['shutdown', id]]);
  provider.inspect = () => ({ exists: true, directoryExists: true, state: 'Booted' });
  assert.throws(() => provider.shutdown(id), { code: 'RESOURCE_SHUTDOWN_UNVERIFIED' });
});

test('shutdown keeps the version-one action contract and refuses installation inputs', (t) => {
  const f = resourceFixture(t);
  const [device] = f.create();
  assert.deepEqual([...RESOURCE_ACTIONS], ['use', 'boot', 'install', 'reset', 'delete']);
  for (const request of [
    { action: 'shutdown' },
    { action: 'boot', activity: 'shutdown' },
    { action: 'use', activity: 'unknown' },
    { action: 'use', activity: 'shutdown', target: { bundleId: 'test.app' } },
    { action: 'use', activity: 'shutdown', appPath: f.appPath },
  ]) {
    assert.throws(() => f.owner.propose({ resourceId: device.id, ...request }), { code: 'INVALID_ARGUMENT' });
  }
  const operation = f.owner.propose({ resourceId: device.id, action: 'use', activity: 'shutdown' });
  f.owner.begin(operation.id);
  assert.throws(() => f.owner.installDuringUse(operation.id, f.appPath), { code: 'RESOURCE_OPERATION_MISMATCH' });
  assert.throws(() => f.owner.buildIdentity(operation.id), { code: 'RESOURCE_OPERATION_MISMATCH' });
  assert.equal(f.devices.get(device.providerId).installed, null);
});
