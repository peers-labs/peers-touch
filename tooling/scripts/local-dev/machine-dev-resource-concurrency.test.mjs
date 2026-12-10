import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { machineResourcesPath } from '../lib/machine-dev-paths.mjs';
import { checkWorkspace, mutateMachineResources, registerWorkspace } from './machine-dev-registry.mjs';
import { readResourceState } from './machine-dev-resource-contract.mjs';
import { resourceFixture } from './fixtures/resource-owner.mjs';

const registry = new URL('./machine-dev-registry.mjs', import.meta.url).href;
const store = new URL('./machine-dev-resource-store.mjs', import.meta.url).href;
const contract = new URL('./machine-dev-resource-contract.mjs', import.meta.url).href;
const paths = new URL('../lib/machine-dev-paths.mjs', import.meta.url).href;

function productionFixture(t) {
  const f = resourceFixture(t);
  const workspaceRoot = path.join(f.home, 'workspace');
  mkdirSync(workspaceRoot);
  const git = (...args) => execFileSync('git', args, { cwd: workspaceRoot, stdio: 'pipe' });
  git('init', '-b', 'fixture');
  git('config', 'user.name', 'Resource Test');
  git('config', 'user.email', 'resource-test@example.invalid');
  git('config', 'core.hooksPath', '/dev/null');
  writeFileSync(path.join(workspaceRoot, '.gitignore'), '.local/\n');
  git('add', '.gitignore');
  git('commit', '-m', 'test: initialize resource fixture');
  const directory = path.join(workspaceRoot, '.local/dev/profiles');
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'alpha.env'), [
    'PT_DEV_PROFILE=alpha', 'PT_STATION_MODE=compose', 'PT_STATION_NAME=alpha',
    'PT_STATION_URL=http://127.0.0.1:18080', 'PT_STATION_PORT=18080',
    'PT_STATION_HEALTH_URL=http://127.0.0.1:18080/sub-oss/healthz',
    'PT_DESKTOP_APP_GATEWAY_PORT=3130', 'PT_DESKTOP_APP_WEB_PORT=3310',
    'PT_MOBILE_WEB_PORT=5273', 'PT_MOBILE_IOS_RUNTIME=ios.fixture',
    'PT_MOBILE_IOS_DEVICE_TYPE=iphone.fixture', 'PT_MOBILE_IOS_DATA=preserve', '',
  ].join('\n'), { mode: 0o600 });
  const options = {
    home: f.home, workspaceRoot, profile: 'alpha', slot: 7,
    capabilities: 'station.connect', purpose: 'resource concurrency fixture',
    owner: 'resource-test@example.invalid', lockTimeoutMs: 500,
  };
  registerWorkspace(options);
  f.owner.options = options;
  f.owner.admit = () => checkWorkspace(options);
  f.owner.transaction = (callback) => mutateMachineResources(options, callback);
  f.provider.nativeIdentity = () => ({
    sourceCommit: f.owner.admit().source.head,
    workspaceDigest: f.owner.source(f.owner.admit()).workspaceDigest,
    applicationId: 'test.app', platform: 'ios',
  });
  return { ...f, options };
}

function child(code, options, timeout = 4000) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', code, JSON.stringify(options)], {
    encoding: 'utf8', timeout,
  });
}

function independentPublication(f, id) {
  const result = child(`
    import {checkWorkspace,mutateMachineResources,writeMachineDocumentAtomic} from ${JSON.stringify(registry)};
    import {readResourceState} from ${JSON.stringify(contract)};
    import {machineResourcesPath} from ${JSON.stringify(paths)};
    const options=JSON.parse(process.argv[1]);
    checkWorkspace(options);
    mutateMachineResources(options,()=>{
      const state=readResourceState(options);
      state.instances.find(item=>item.id===${JSON.stringify(id)}).revision++;
      writeMachineDocumentAtomic(machineResourcesPath(options.home),state);
    });
  `, f.options);
  assert.equal(result.status, 0, `${result.error ?? ''}\n${result.stderr}`);
}

for (const boundary of ['propose', 'begin', 'install', 'native identity', 'finish', 'recovery']) {
  test(`${boundary} provider work permits real registry reads and another resource publication`, (t) => {
    const f = productionFixture(t);
    const [device, independent] = f.create(2);
    const revision = readResourceState(f.options).instances.find((item) => item.id === independent.id).revision;
    let operation;
    if (boundary !== 'propose') {
      operation = f.owner.propose({ resourceId: device.id, action: 'use', target: { bundleId: 'test.app' } });
      if (boundary !== 'begin') f.owner.begin(operation.id);
      if (boundary === 'finish') f.owner.installDuringUse(operation.id, f.appPath);
    }
    const method = boundary === 'install' ? 'install' : boundary === 'native identity' ? 'nativeIdentity' : 'inspect';
    const original = f.provider[method];
    let observed = 0;
    f.provider[method] = (...args) => {
      independentPublication(f, independent.id);
      observed++;
      return original.apply(f.provider, args);
    };
    if (boundary === 'propose') f.owner.propose({ resourceId: device.id, action: 'boot' });
    if (boundary === 'begin') f.owner.begin(operation.id);
    if (['install', 'native identity'].includes(boundary)) f.owner.installDuringUse(operation.id, f.appPath);
    if (boundary === 'finish') f.owner.finish(operation.id);
    if (boundary === 'recovery') f.owner.recoverOperation(operation.id);
    assert.ok(observed > 0);
    assert.equal(readResourceState(f.options).instances.find((item) => item.id === independent.id).revision,
      revision + observed, 'selected publication must not overwrite another resource update');
  });
}

test('creation excludes its own preparation but permits registry and independent device work', (t) => {
  const f = productionFixture(t);
  const [independent] = f.create();
  const create = f.provider.create;
  f.provider.create = (intent) => {
    independentPublication(f, independent.id);
    const preparation = readResourceState(f.options).instances.find((item) => item.preparation?.nonce === intent.nonce);
    const retry = child(`
      import {withMachineResourcePreparationLock} from ${JSON.stringify(registry)};
      try {
        withMachineResourcePreparationLock(JSON.parse(process.argv[1]),${JSON.stringify(preparation.id)},()=>process.exit(9));
      } catch(error) { process.stdout.write(JSON.stringify({code:error.code,detail:error.detail})); }
    `, { ...f.options, lockTimeoutMs: 150 });
    assert.equal(retry.status, 0, retry.stderr);
    const failure = JSON.parse(retry.stdout);
    assert.equal(failure.code, 'RESOURCE_PREPARATION_BUSY');
    assert.equal(failure.detail.resourceId, preparation.id);
    assert.equal(failure.detail.holder.pid, process.pid);
    return create(intent);
  };
  const devices = f.create(1, 'second');
  assert.equal(devices.length, 2);
  assert.equal(f.devices.size, 2);
});

test('installation freezes reference changes and rejects stale source before publication', (t) => {
  const f = resourceFixture(t);
  const [device] = f.create();
  const operation = f.owner.propose({ resourceId: device.id, action: 'use', target: { bundleId: 'test.app' } });
  f.owner.begin(operation.id);
  const install = f.provider.install;
  f.provider.install = (...args) => {
    f.setProfile('beta');
    assert.throws(() => f.owner.assign({ count: 1, purpose: 'New shared user' }), { code: 'RESOURCE_OPERATION_ACTIVE' });
    f.setProfile('alpha');
    install(...args);
    f.setDigest('source changed while installation was running');
  };
  assert.throws(() => f.owner.installDuringUse(operation.id, f.appPath), { code: 'RUNTIME_IDENTITY_MISMATCH' });
  const current = readResourceState({ home: f.home });
  assert.equal(current.operations[0].status, 'running');
  assert.equal(current.instances[0].content, null);
  assert.equal(current.assignments.length, 1);
});

test('selected instance changes during provider observation refuse stale publication', (t) => {
  const f = resourceFixture(t);
  const [device] = f.create();
  const inspect = f.provider.inspect;
  f.provider.inspect = (...args) => {
    const state = readResourceState({ home: f.home });
    state.instances[0].revision++;
    writeFileSync(machineResourcesPath(f.home), JSON.stringify(state));
    return inspect(...args);
  };
  assert.throws(() => f.owner.propose({ resourceId: device.id, action: 'boot' }), { code: 'RESOURCE_DECISION_STALE' });
  assert.deepEqual(readResourceState({ home: f.home }).operations, []);
});

for (const drift of ['source', 'assignment']) {
  test(`proposal refuses ${drift} drift during provider observation`, (t) => {
    const f = resourceFixture(t);
    const [device] = f.create();
    const inspect = f.provider.inspect;
    f.provider.inspect = (...args) => {
      if (drift === 'source') f.setDigest('source changed during observation');
      else f.owner.detach(device.id);
      return inspect(...args);
    };
    assert.throws(() => f.owner.propose({
      resourceId: device.id, action: 'use', target: { bundleId: 'test.app' },
    }), { code: drift === 'source' ? 'RUNTIME_IDENTITY_MISMATCH' : 'RESOURCE_NOT_ASSIGNED' });
    assert.deepEqual(readResourceState({ home: f.home }).operations, []);
  });
}

test('foreign recovery is refused before provider access', (t) => {
  const f = resourceFixture(t);
  const [device] = f.create();
  const operation = f.owner.propose({ resourceId: device.id, action: 'boot' });
  f.owner.begin(operation.id);
  f.setProfile('beta');
  f.provider.inspect = () => { assert.fail('foreign recovery must not reach the provider'); };
  assert.throws(() => f.owner.recoverOperation(operation.id), { code: 'RESOURCE_OPERATION_MISMATCH' });
});

test('a killed creator recovers the persisted provider identity without another allocation', async (t) => {
  const f = productionFixture(t);
  f.provider.create = () => { throw new Error('stop after durable preparation'); };
  assert.throws(() => f.create(), /durable preparation/);
  const preparation = readResourceState(f.options).instances[0];
  const providerFile = path.join(f.home, 'provider-created.json');
  const observation = {
    providerId: 'AAAAAAAA-AAAA-4AAA-AAAA-AAAAAAAAAAAA', name: preparation.preparation.providerName,
    model: 'Fixture Phone', runtimeName: 'Fixture iOS', runtime: 'ios.fixture',
    deviceType: 'iphone.fixture', available: true, state: 'Shutdown',
  };
  const holder = spawn(process.execPath, ['--input-type=module', '-e', `
    import {writeFileSync} from 'node:fs';
    import {MachineResourceOwner} from ${JSON.stringify(store)};
    const owner=new MachineResourceOwner(JSON.parse(process.argv[1]),{provider:{
      create(){writeFileSync(${JSON.stringify(providerFile)},${JSON.stringify(JSON.stringify(observation))});
        process.stdout.write('created\\n');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);}
    }});
    owner.recoverCreation(${JSON.stringify(preparation.id)});
  `, JSON.stringify(f.options)], { stdio: ['ignore', 'pipe', 'pipe'] });
  const exit = once(holder, 'exit');
  t.after(() => { if (holder.exitCode === null) holder.kill('SIGKILL'); });
  await once(holder.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  holder.kill('SIGKILL');
  await exit;
  f.provider.create = () => {
    const recovered = JSON.parse(readFileSync(providerFile, 'utf8'));
    f.devices.set(recovered.providerId, recovered);
    return recovered;
  };
  const recovered = f.owner.recoverCreation(preparation.id);
  assert.equal(recovered.providerId, observation.providerId);
  assert.equal(recovered.progress, 'present');
  assert.equal(readResourceState(f.options).instances.length, 1);
  assert.equal(f.devices.size, 1);
});

test('global lock timeout identifies the actual live transaction holder', async (t) => {
  const f = productionFixture(t);
  const holder = spawn(process.execPath, ['--input-type=module', '-e', `
    import {mutateMachineResources} from ${JSON.stringify(registry)};
    mutateMachineResources(JSON.parse(process.argv[1]),()=>{
      process.stdout.write('locked\\n');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);
    });
  `, JSON.stringify(f.options)], { stdio: ['ignore', 'pipe', 'pipe'] });
  const exit = once(holder, 'exit');
  t.after(() => { if (holder.exitCode === null) holder.kill('SIGKILL'); });
  await once(holder.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  assert.throws(() => checkWorkspace({ ...f.options, lockTimeoutMs: 150 }), (error) => {
    assert.equal(error.code, 'MACHINE_REGISTRY_LOCKED');
    assert.equal(error.detail.holder.pid, holder.pid);
    assert.ok(error.detail.holder.processStart);
    assert.ok(error.detail.holder.createdAt);
    assert.equal(error.detail.scope, 'machine-registry');
    return true;
  });
  holder.kill('SIGKILL');
  await exit;
  assert.equal(checkWorkspace(f.options).profile.profile, 'alpha');
});
