import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import test from 'node:test';
import path from 'node:path';

import {
  machineLeasePath,
  machineLeaseRoot,
  machineDevRoot,
  machineRegistryLockPath,
  machineRegistryPath,
  machineResourcesPath,
  machineWorkspacesPath,
  workspaceIdForRoot,
  workspaceStatePath,
  worktreeObservationFilePath,
  worktreeObservationLockFilePath,
  workspaceRuntimeRef,
  workspaceRuntimePath,
  worktreeObservationsRootPath,
  worktreeSkillEventLogPath,
} from './machine-dev-paths.mjs';

test('resolves runtime state under the machine Dev Control Plane', () => {
  const root = realpathSync(process.cwd());
  const expectedWorkspaceId = createHash('sha256')
    .update(root)
    .digest('hex')
    .slice(0, 16);

  assert.equal(workspaceIdForRoot(root), expectedWorkspaceId);
  assert.equal(machineDevRoot('/home/tester'), '/home/tester/.peers-touch/dev');
  assert.equal(
    workspaceRuntimePath('atelier-controlled-gate', {
      home: '/home/tester',
      repoRoot: root,
    }),
    path.join(
      '/home/tester/.peers-touch/dev/workspaces',
      expectedWorkspaceId,
      'runtime',
      'atelier-controlled-gate',
    ),
  );
  assert.equal(
    workspaceRuntimeRef('atelier-controlled-gate', root),
    `~/.peers-touch/dev/workspaces/${expectedWorkspaceId}/runtime/atelier-controlled-gate`,
  );
  assert.equal(
    workspaceStatePath({ home: '/home/tester', repoRoot: root }),
    path.join('/home/tester/.peers-touch/dev/workspaces', expectedWorkspaceId),
  );
});

test('resolves the canonical registry and OS lease paths', () => {
  assert.equal(machineResourcesPath('/home/tester'), '/home/tester/.peers-touch/dev/resources.json');
  assert.equal(
    machineRegistryPath('/home/tester'),
    '/home/tester/.peers-touch/dev/registry.json',
  );
  assert.equal(
    machineRegistryLockPath('/home/tester'),
    '/home/tester/.peers-touch/dev/registry.lock',
  );
  assert.equal(
    machineWorkspacesPath('/home/tester'),
    '/home/tester/.peers-touch/dev/workspaces',
  );
  assert.equal(
    machineLeaseRoot('/home/tester'),
    '/home/tester/.peers-touch/dev/leases',
  );
  assert.equal(
    machineLeasePath('station.deploy', 'station-four', '/home/tester'),
    '/home/tester/.peers-touch/dev/leases/station-deploy-station-four.lock',
  );
});

test('supports an explicit isolated machine Dev root', () => {
  const previous = process.env.PT_MACHINE_DEV_ROOT;
  process.env.PT_MACHINE_DEV_ROOT = '/tmp/peers-touch-machine-dev-test';
  try {
    assert.equal(
      machineDevRoot(),
      '/tmp/peers-touch-machine-dev-test',
    );
    assert.equal(
      machineRegistryPath(),
      '/tmp/peers-touch-machine-dev-test/registry.json',
    );
    assert.equal(machineLeasePath('simulator.ios', '9D95D6FD-F0A3-45F3-B6EE-D96D92F97519'),
      '/tmp/peers-touch-machine-dev-test/leases/simulator-ios-9D95D6FD-F0A3-45F3-B6EE-D96D92F97519.lock');
  } finally {
    if (previous === undefined) {
      delete process.env.PT_MACHINE_DEV_ROOT;
    } else {
      process.env.PT_MACHINE_DEV_ROOT = previous;
    }
  }
});

test('Station reset paths require a normalized target origin and exact fixture scope', () => {
  const reset = (url, scope = 'fixture') =>
    machineLeasePath('station.reset', scope, '/home/tester', url);
  assert.equal(reset('HTTP://EXAMPLE.COM:80/'), reset('http://example.com'));
  assert.notEqual(reset('http://example.com:18080'), reset('http://example.com:18081'));
  assert.notEqual(reset('http://example.com'), reset('https://example.com'));
  assert.notEqual(reset('http://example.com'), reset('http://other.example.com'));
  assert.notEqual(reset('http://example.com'), reset('http://example.com', 'other'));
  assert.throws(() => reset(undefined));
  assert.throws(() => reset('file:///tmp/station'));
  assert.throws(() => reset('http://user:password@example.com'));
});

test('rejects runtime names that can escape the workspace root', () => {
  assert.throws(() => workspaceRuntimePath('../outside'), /Invalid workspace runtime name/);
  assert.throws(() => workspaceRuntimePath('/absolute'), /Invalid workspace runtime name/);
  assert.throws(
    () => machineLeasePath('station.deploy', '../outside', '/home/tester'),
    /Invalid lease resource id/,
  );
});

test('observation files stay inside the worktree local state directory', () => {
  const workspaceRoot = '/home/tester/worktrees/feature-one';
  assert.equal(
    worktreeObservationsRootPath(workspaceRoot),
    path.join(workspaceRoot, '.dev-workflow', 'observations'),
  );
  assert.equal(
    worktreeObservationFilePath(workspaceRoot),
    path.join(workspaceRoot, '.dev-workflow', 'observations', 'worktree.json'),
  );
  assert.equal(
    worktreeObservationLockFilePath(workspaceRoot),
    path.join(workspaceRoot, '.dev-workflow', 'observations', 'worktree.lock'),
  );
  assert.equal(
    worktreeSkillEventLogPath(workspaceRoot),
    path.join(workspaceRoot, '.dev-workflow', 'observations', 'skill-events.jsonl'),
  );
});
